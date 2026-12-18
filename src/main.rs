// SPDX-License-Identifier: GPL-3.0-only
mod assets;
mod catalog;
mod chart;
mod format;
mod img;
mod jls;
mod marine_text;
mod media;
mod overview;
mod raster;
mod search;
mod terrain;
#[cfg(test)]
mod tests;
use crate::{
    catalog::Catalog,
    chart::{Chart, GeometryCache},
    format::*,
};
use anyhow::{ensure, Context, Result};
use axum::{
    body::Body,
    extract::{RawQuery, State},
    http::{HeaderMap, Method, StatusCode, Uri},
    response::Response,
    Router,
};
use clap::{Parser, Subcommand};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{Read, Write},
    num::NonZeroUsize,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};
#[derive(Parser)]
#[command(version)]
struct Args {
    #[command(subcommand)]
    command: Option<Command>,
    #[arg(long, global = true)]
    chart: Option<PathBuf>,
    #[arg(long, global = true)]
    charts_dir: Vec<PathBuf>,
    #[arg(long, default_value = "cache", global = true)]
    cache_dir: PathBuf,
    #[arg(long, global = true)]
    overview: Option<PathBuf>,
    #[arg(long, global = true)]
    chart_config: Option<PathBuf>,
    #[arg(long, default_value = "127.0.0.1", global = true)]
    bind: String,
    #[arg(long, default_value_t = 8765, global = true)]
    port: u16,
    #[arg(long, global = true)]
    allowed_host: Vec<String>,
    #[arg(long, global = true)]
    bbox: Option<String>,
    #[arg(long, default_value_t = 22, global = true)]
    bits: u8,
    #[arg(long, global = true)]
    dump_features: bool,
    #[arg(long, global = true)]
    output: Option<PathBuf>,
}
#[derive(Subcommand)]
enum Command {
    Serve,
    Inspect,
    BuildOverview,
    BuildSearch,
    Healthcheck,
}
#[derive(Clone)]
struct App {
    catalog: Arc<Catalog>,
    search_root: PathBuf,
    search_building: Arc<AtomicBool>,
    overview_building: Arc<AtomicBool>,
    search_slots: Arc<tokio::sync::Semaphore>,
    hosts: Arc<Vec<String>>,
    slots: Arc<tokio::sync::Semaphore>,
    latest: Arc<Mutex<lru::LruCache<String, Arc<AtomicU64>>>>,
}
#[derive(Deserialize, Default)]
struct Query {
    chart: Option<String>,
    q: Option<String>,
    bbox: Option<String>,
    bits: Option<String>,
    fishing: Option<String>,
    compact: Option<String>,
    prefetch: Option<String>,
    client: Option<String>,
    generation: Option<String>,
    overlays: Option<String>,
    tile: Option<String>,
    image: Option<String>,
    thumbnail: Option<String>,
    size: Option<String>,
}
fn parse_bbox(s: &str) -> Result<Bounds> {
    let v = s
        .split(',')
        .map(str::parse::<f64>)
        .collect::<std::result::Result<Vec<_>, _>>()?;
    ensure!(
        v.len() == 4
            && v.iter().all(|v| v.is_finite())
            && v[0] >= -180.0
            && v[0] < v[2]
            && v[2] <= 180.0
            && v[1] >= -85.0
            && v[1] < v[3]
            && v[3] <= 85.0,
        "Invalid bbox"
    );
    Ok([v[0], v[1], v[2], v[3]])
}
fn flag(v: Option<&str>, default: bool) -> Result<bool> {
    match v {
        None => Ok(default),
        Some("1") => Ok(true),
        Some("0") => Ok(false),
        _ => anyhow::bail!("Invalid boolean parameter"),
    }
}
fn gzip_allowed(headers: &HeaderMap) -> bool {
    headers
        .get("accept-encoding")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.split(',').any(|s| {
                let mut parts = s.trim().split(';');
                let name = parts.next().unwrap_or("").trim();
                let q = parts
                    .find_map(|p| {
                        p.trim()
                            .strip_prefix("q=")
                            .and_then(|v| v.parse::<f32>().ok())
                    })
                    .unwrap_or(1.0);
                name == "gzip" && q > 0.0
            })
        })
}
fn response(status: StatusCode, mut bytes: Vec<u8>, content: &str, gzip: bool) -> Response {
    let compressed = gzip && bytes.len() > 4096;
    if compressed {
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        if encoder.write_all(&bytes).is_ok() {
            if let Ok(b) = encoder.finish() {
                bytes = b;
            }
        }
    }
    let len = bytes.len();
    let mut r=Response::builder().status(status).header("Content-Type",content).header("Content-Length",len).header("Cache-Control","no-store").header("Vary","Accept-Encoding").header("X-Content-Type-Options","nosniff").header("Content-Security-Policy","default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'");
    if compressed {
        r = r.header("Content-Encoding", "gzip");
    }
    r.body(Body::from(bytes)).unwrap()
}
fn error(status: StatusCode, msg: &str) -> Response {
    response(
        status,
        json!({"error":msg}).to_string().into_bytes(),
        "application/json; charset=utf-8",
        false,
    )
}
fn grid_size(value: Option<&str>) -> Result<usize> {
    match value {
        None | Some("49") => Ok(49),
        Some("65") => Ok(65),
        Some("129") => Ok(129),
        _ => anyhow::bail!("Invalid terrain grid size"),
    }
}

async fn handle(
    State(app): State<App>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    RawQuery(raw): RawQuery,
) -> Response {
    let host = headers
        .get("host")
        .and_then(|s| s.to_str().ok())
        .unwrap_or("");
    if !app.hosts.iter().any(|s| s == host) {
        return error(StatusCode::FORBIDDEN, "Host not allowed");
    }
    if method != Method::GET {
        return error(StatusCode::METHOD_NOT_ALLOWED, "Only GET is supported");
    }
    let gzip = gzip_allowed(&headers);
    if let Some(asset) = assets::serve(uri.path(), gzip) {
        return asset;
    }
    match uri.path() {
        "/" => {
            return response(
                StatusCode::OK,
                assets::index().as_bytes().to_vec(),
                "text/html; charset=utf-8",
                gzip,
            )
        }
        "/api/build-status" => {
            return response(StatusCode::OK, json!({"search": app.search_building.load(Ordering::Relaxed), "overview": app.overview_building.load(Ordering::Relaxed)}).to_string().into_bytes(), "application/json; charset=utf-8", false)
        }
        "/api/charts" => {
            return response(
                StatusCode::OK,
                app.catalog.list().to_string().into_bytes(),
                "application/json; charset=utf-8",
                gzip,
            )
        }
        "/api/metadata" | "/api/features" | "/api/search" | "/api/photos" | "/api/photo" | "/api/terrain" | "/api/rasters" | "/api/raster" => {}
        _ => return error(StatusCode::NOT_FOUND, "Not found"),
    }
    // Decode query values without accepting arbitrary paths or URLs.
    let query = parse_query(raw.as_deref().unwrap_or(""));
    let q: Query = match query.and_then(|v| Ok(serde_json::from_value(v)?)) {
        Ok(q) => q,
        Err(_) => return error(StatusCode::BAD_REQUEST, "Invalid query"),
    };
    if uri.path() == "/api/search" {
        let validated = search::validate(q.q.as_deref())
            .and_then(|text| Ok((text, search::scope(&app.catalog, q.chart.as_deref())?)));
        let (text, indices) = match validated {
            Ok(v) => v,
            Err(e) => return error(StatusCode::BAD_REQUEST, &e.to_string()),
        };
        let permit = match app.search_slots.clone().try_acquire_owned() {
            Ok(p) => p,
            Err(_) => return error(StatusCode::SERVICE_UNAVAILABLE, "Search busy; try again"),
        };
        return match tokio::task::spawn_blocking(move || {
            let _permit = permit;
            search::search(&app.catalog, &app.search_root, &indices, &text)
        })
        .await
        {
            Ok(payload) => response(
                StatusCode::OK,
                payload.to_string().into_bytes(),
                "application/json; charset=utf-8",
                gzip,
            ),
            Err(_) => error(StatusCode::INTERNAL_SERVER_ERROR, "Search worker failed"),
        };
    }
    if uri.path() == "/api/metadata" {
        return match app.catalog.metadata(q.chart.as_deref()) {
            Ok(m) => response(
                StatusCode::OK,
                m.to_string().into_bytes(),
                "application/json; charset=utf-8",
                gzip,
            ),
            Err(e) => error(StatusCode::BAD_REQUEST, &e.to_string()),
        };
    }
    if matches!(
        uri.path(),
        "/api/photos" | "/api/photo" | "/api/terrain" | "/api/rasters" | "/api/raster"
    ) {
        let terrain = uri.path() == "/api/terrain";
        let raster = matches!(uri.path(), "/api/rasters" | "/api/raster");
        let listing = !matches!(uri.path(), "/api/photo" | "/api/raster");
        let size = match grid_size(if terrain { q.size.as_deref() } else { None }) {
            Ok(size) => size,
            Err(e) => return error(StatusCode::BAD_REQUEST, &e.to_string()),
        };
        let validated = (|| -> Result<_> {
            let bbox = if listing {
                Some(parse_bbox(q.bbox.as_deref().context("Missing bbox")?)?)
            } else {
                None
            };
            if raster {
                ensure!(
                    q.thumbnail.is_none(),
                    "Thumbnail flag is not accepted for imagery"
                );
            }
            if !listing || raster {
                ensure!(
                    q.chart
                        .as_deref()
                        .is_some_and(|c| !c.is_empty() && c != "auto"),
                    "An explicit chart is required"
                );
            }
            let index = app.catalog.select(q.chart.as_deref(), bbox)?;
            ensure!(
                app.catalog.entries[index].policy.role == "base",
                "This layer requires a base chart"
            );
            let image = if listing {
                0
            } else {
                q.image
                    .as_deref()
                    .context("Missing image")?
                    .parse::<usize>()?
            };
            let tile = q.tile.unwrap_or_default();
            ensure!(tile.len() <= 8 && tile.is_ascii(), "Invalid image source");
            let bits = if raster && listing {
                let bits = q.bits.as_deref().unwrap_or("24").parse::<u8>()?;
                ensure!((11..=24).contains(&bits), "Invalid detail level");
                bits
            } else {
                0
            };
            if raster && !listing {
                ensure!(
                    !tile.is_empty() && tile.bytes().all(|c| c.is_ascii_alphanumeric()),
                    "Invalid raster tile"
                );
            }
            Ok((
                index,
                bbox,
                image,
                tile,
                flag(q.thumbnail.as_deref(), false)?,
                bits,
            ))
        })();
        let (index, bbox, image, tile, thumbnail, bits) = match validated {
            Ok(v) => v,
            Err(e) => return error(StatusCode::BAD_REQUEST, &e.to_string()),
        };
        let permit = match app.slots.clone().acquire_owned().await {
            Ok(p) => p,
            Err(_) => return error(StatusCode::SERVICE_UNAVAILABLE, "Server shutting down"),
        };
        let catalog = app.catalog.clone();
        let result = tokio::task::spawn_blocking(move || -> Result<Vec<u8>> {
            let _permit = permit;
            let chart = catalog.entries[index].chart.as_ref().context("Chart unavailable")?;
            if terrain {
                let terrain = terrain::Terrain::get(chart)?;
                let bounds = bbox.context("Missing terrain bounds")?;
                let data = if size == 49 { terrain.grid(chart, bounds)? }
                    else { terrain.grid_sized(chart, bounds, size)? };
                return Ok(serde_json::to_vec(&data)?);
            }
            if raster {
                let rasters = raster::Rasters::get(chart)?;
                if let Some(bounds) = bbox {
                    let mut view = serde_json::to_value(rasters.view(bounds, bits))?;
                    view["chart_id"] = json!(chart.id);
                    return Ok(serde_json::to_vec(&view)?);
                }
                return rasters.image(chart, &tile, image);
            }
            let media = media::Media::get(chart)?;
            if let Some(b) = bbox {
                let found: Vec<_> = media.photos.iter().filter(|p| contains(b, [p.coordinates[0], p.coordinates[1], p.coordinates[0], p.coordinates[1]])).collect();
                let total = found.len();
                Ok(serde_json::to_vec(&json!({"chart_id":chart.id,"photos":found.into_iter().take(250).collect::<Vec<_>>(),"in_view":total,"total":media.photos.len(),"truncated":total>250}))?)
            } else { media.image(chart, &tile, image, thumbnail) }
        }).await;
        return match result {
            Ok(Ok(bytes)) => response(
                StatusCode::OK,
                bytes,
                if listing {
                    "application/json; charset=utf-8"
                } else {
                    "image/jpeg"
                },
                listing && gzip,
            ),
            Ok(Err(e)) => error(StatusCode::BAD_REQUEST, &e.to_string()),
            Err(_) => error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Chart layer worker failed",
            ),
        };
    }
    let validated = (|| -> Result<_> {
        let bbox = parse_bbox(q.bbox.as_deref().context("Missing bbox")?)?;
        let bits = q.bits.as_deref().unwrap_or("24").parse::<u8>()?;
        ensure!((11..=24).contains(&bits), "Invalid detail level");
        let fishing = flag(q.fishing.as_deref(), true)?;
        let compact = flag(q.compact.as_deref(), false)?;
        let client = q.client.clone().unwrap_or_default();
        ensure!(client.len() <= 64, "Invalid client id");
        let generation = q.generation.as_deref().unwrap_or("0").parse::<u64>()?;
        ensure!(generation < u64::MAX, "Invalid generation");
        let index = app.catalog.select(q.chart.as_deref(), Some(bbox))?;
        let mut overlays = Vec::new();
        if let Some(ids) = &q.overlays {
            for id in ids.split(',').filter(|s| !s.is_empty()) {
                let i = app.catalog.select(Some(id), None)?;
                let e = &app.catalog.entries[i];
                ensure!(
                    e.policy.role == "overlay"
                        && e.policy.companion_of.as_deref()
                            == Some(app.catalog.entries[index].name.as_str()),
                    "Overlay does not belong to the selected base chart"
                );
                if !overlays.contains(&i) {
                    overlays.push(i);
                }
            }
        }
        Ok((
            bbox, bits, fishing, compact, client, generation, index, overlays,
        ))
    })();
    let (bbox, bits, fishing, compact, client, generation, index, overlays) = match validated {
        Ok(v) => v,
        Err(e) => return error(StatusCode::BAD_REQUEST, &e.to_string()),
    };
    let preview = q.prefetch.as_deref() == Some("1");
    let speculative = preview || q.prefetch.as_deref() == Some("warm");
    let skip = || {
        response(
            StatusCode::NO_CONTENT,
            Vec::new(),
            "application/json",
            false,
        )
    };
    let token = if speculative {
        // Never queue a speculative read behind normal map work. Only an
        // already completed viewport may use its generation for lookahead.
        let latest = app.latest.lock().unwrap();
        let token = latest
            .peek(&client)
            .filter(|v| v.load(Ordering::SeqCst) == generation);
        if bits < 18 || !overlays.is_empty() {
            return skip();
        }
        let Some(token) = token else { return skip() };
        token.clone()
    } else if client.is_empty() {
        Arc::new(AtomicU64::new(generation))
    } else {
        let mut latest = app.latest.lock().unwrap();
        if let Some(t) = latest.get(&client) {
            t.fetch_max(generation, Ordering::SeqCst);
            t.clone()
        } else {
            let t = Arc::new(AtomicU64::new(generation));
            if let Some((_, old)) = latest.push(client, t.clone()) {
                old.store(u64::MAX, Ordering::SeqCst);
            }
            t
        }
    };
    let cancelled = || token.load(Ordering::SeqCst) != generation;
    // A stale queued request must never start a decoder.
    let permit = if speculative {
        match app.slots.clone().try_acquire_owned() {
            Ok(permit) if app.slots.available_permits() > 0 => permit,
            _ => return skip(),
        }
    } else {
        let acquire = app.slots.clone().acquire_owned();
        tokio::pin!(acquire);
        loop {
            if cancelled() {
                return error(StatusCode::CONFLICT, "Superseded map request");
            }
            tokio::select! {p=&mut acquire=>match p{Ok(p)=>break p,Err(_)=>return error(StatusCode::SERVICE_UNAVAILABLE,"Server shutting down")},_=tokio::time::sleep(std::time::Duration::from_millis(25))=>{}}
        }
    };
    let catalog = app.catalog.clone();
    let task = tokio::task::spawn_blocking(move || -> Result<Vec<u8>> {
        let _permit = permit;
        let cancel = || token.load(Ordering::SeqCst) != generation;
        ensure!(!cancel(), "Superseded map request");
        let started = std::time::Instant::now();
        let chart = catalog.entries[index].chart.as_ref().unwrap();
        if speculative {
            if contains(chart.coverage, bbox) {
                if let Some(data) = chart.prefetch(bbox, bits, fishing, preview, &cancel)? {
                    return Ok(serde_json::to_vec(&data)?);
                }
            }
            return Ok(Vec::new());
        }
        let (mut payload, prepared) = if intersects(bbox, chart.coverage) {
            let c = chart.coverage;
            let clipped = [bbox[0].max(c[0]), bbox[1].max(c[1]), bbox[2].min(c[2]), bbox[3].min(c[3])];
            chart.map_features(clipped, bits, fishing, &cancel, 180, compact)?
        } else {
            (json!({"features": [], "warnings": ["Outside chart coverage."], "stats": {}, "chart_id": chart.id, "chart_title": chart.img.title}), None)
        };
        // An ordinary map can straddle the chart boundary. Routing needs to
        // know when some of its search area was never checked for obstacles.
        payload["coverage_clipped"] = json!(!contains(chart.coverage, bbox));
        for i in overlays {
            // Companion contours are useful at detail scales, not in an overview.
            if payload["stats"]["effective_bits"].as_u64().is_some_and(|b| b <= 17) { break; }
            ensure!(!cancel(), "Superseded map request");
            let overlay = catalog.entries[i].chart.as_ref().unwrap();
            if !intersects(bbox, overlay.coverage) { continue; }
            let remaining = 180usize.saturating_sub(payload["stats"]["subdivisions"].as_u64().unwrap_or(0) as usize);
            if remaining == 0 {
                payload["warnings"].as_array_mut().unwrap().push(json!("Supplementary contours omitted: subdivision limit reached."));
                break;
            }
            let other = match overlay.features_limited(bbox, bits, fishing, &cancel, remaining) {
                Ok(p) => p,
                Err(e) => {
                    ensure!(!cancel(), "Superseded map request");
                    payload["warnings"].as_array_mut().unwrap().push(json!(format!("Supplementary contours: {e}")));
                    continue;
                }
            };
            payload["features"].as_array_mut().unwrap().extend(other["features"].as_array().unwrap().clone());
            payload["warnings"].as_array_mut().unwrap().extend(other["warnings"].as_array().unwrap().clone());
            for field in ["subdivisions", "bytes_read"] {
                let sum = payload["stats"][field].as_u64().unwrap_or(0) + other["stats"][field].as_u64().unwrap_or(0);
                payload["stats"][field] = json!(sum);
            }
            payload["stats"]["features"] = json!(payload["features"].as_array().unwrap().len());
        }
        if compact && prepared.is_none() {
            for feature in payload["features"].as_array_mut().unwrap() {
                chart::compact_feature(feature);
            }
        }
        ensure!(!cancel(), "Superseded map request");
        if payload["stats"]["features"].is_number() { payload["stats"]["seconds"] = json!(started.elapsed().as_secs_f64()); }
        if let Some(rows) = prepared { return rows.finish(&payload); }
        Ok(serde_json::to_vec(&payload)?)
    }).await;
    match task {
        Ok(Ok(bytes)) if speculative && bytes.is_empty() => skip(),
        Ok(Ok(bytes)) => response(
            StatusCode::OK,
            bytes,
            "application/json; charset=utf-8",
            gzip,
        ),
        Ok(Err(e)) => {
            let msg = e.to_string();
            error(
                if msg == "Superseded map request" {
                    StatusCode::CONFLICT
                } else {
                    StatusCode::BAD_REQUEST
                },
                &msg,
            )
        }
        Err(e) => {
            eprintln!("Worker error: {e}");
            error(StatusCode::INTERNAL_SERVER_ERROR, "Map worker failed")
        }
    }
}
fn parse_query(raw: &str) -> Result<Value> {
    let mut map = serde_json::Map::new();
    for pair in raw.split('&').filter(|p| !p.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let decode = |s: &str| -> Result<String> {
            let bytes = s.as_bytes();
            let mut out = Vec::new();
            let mut i = 0;
            while i < bytes.len() {
                if bytes[i] == b'%' {
                    ensure!(i + 2 < bytes.len(), "Invalid percent encoding");
                    let hex = std::str::from_utf8(&bytes[i + 1..i + 3])?;
                    out.push(u8::from_str_radix(hex, 16)?);
                    i += 3;
                } else {
                    out.push(if bytes[i] == b'+' { b' ' } else { bytes[i] });
                    i += 1;
                }
            }
            Ok(String::from_utf8(out)?)
        };
        let key = decode(k)?;
        map.entry(key).or_insert(Value::String(decode(v)?));
    }
    Ok(Value::Object(map))
}
#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() -> Result<()> {
    let args = Args::parse();
    if matches!(args.command, Some(Command::Healthcheck)) {
        let mut stream = std::net::TcpStream::connect_timeout(
            &format!("127.0.0.1:{}", args.port).parse()?,
            std::time::Duration::from_secs(5),
        )?;
        stream.set_read_timeout(Some(std::time::Duration::from_secs(5)))?;
        write!(
            stream,
            "GET /api/metadata HTTP/1.0\r\nHost: 127.0.0.1:{}\r\n\r\n",
            args.port
        )?;
        let mut result = String::new();
        stream.read_to_string(&mut result)?;
        ensure!(
            result.starts_with("HTTP/1.0 200") || result.starts_with("HTTP/1.1 200"),
            "Healthcheck failed"
        );
        return Ok(());
    }
    let cache = Arc::new(Mutex::new(GeometryCache::new()));
    if matches!(args.command, Some(Command::BuildOverview)) {
        let path = args.chart.context("--chart is required")?;
        let c = Chart::open(&path, "builder".into(), None, cache)?;
        return overview::build(&c, &args.output.context("--output is required")?);
    }
    let fallback = PathBuf::from("charts/chart.img");
    let single = args.chart.as_deref().or_else(|| {
        if args.charts_dir.is_empty() {
            Some(fallback.as_path())
        } else {
            None
        }
    });
    let catalog = Catalog::discover(
        single,
        &args.charts_dir,
        &args.cache_dir,
        args.overview.as_deref(),
        args.chart_config.as_deref(),
        cache,
    )?;
    if matches!(args.command, Some(Command::BuildSearch)) {
        for entry in &catalog.entries {
            if entry.policy.role == "base" {
                if let Some(chart) = &entry.chart {
                    search::build(chart, &search::path(&args.cache_dir, &entry.id))?;
                }
            }
        }
        return Ok(());
    }
    if matches!(args.command, Some(Command::Inspect)) {
        if let Some(b) = args.bbox {
            let c = catalog.entries[catalog.default].chart.as_ref().unwrap();
            let p = c.features(parse_bbox(&b)?, args.bits, true, &|| false)?;
            if args.dump_features {
                println!("{}", p);
            } else {
                let mut types = HashMap::<String, usize>::new();
                let features = p["features"].as_array().unwrap();
                for f in features {
                    *types
                        .entry(format!(
                            "{}:0x{:x}",
                            f["kind"].as_str().unwrap(),
                            f["type"].as_u64().unwrap()
                        ))
                        .or_default() += 1;
                }
                println!(
                    "{}",
                    json!({"metadata":c.metadata(),"stats":p["stats"],"warnings":p["warnings"],"types":types,"soundings":features.iter().filter(|f|f.get("depth_m").is_some()).count()})
                );
            }
        } else {
            println!("{}", catalog.list());
        }
        return Ok(());
    }
    let listener = tokio::net::TcpListener::bind((args.bind.as_str(), args.port)).await?;
    let port = listener.local_addr()?.port();
    let mut hosts = args.allowed_host;
    hosts.extend([format!("127.0.0.1:{port}"), format!("localhost:{port}")]);
    let app = App {
        catalog: Arc::new(catalog),
        search_root: args.cache_dir,
        search_building: Arc::new(AtomicBool::new(false)),
        overview_building: Arc::new(AtomicBool::new(false)),
        search_slots: Arc::new(tokio::sync::Semaphore::new(2)),
        hosts: Arc::new(hosts),
        slots: Arc::new(tokio::sync::Semaphore::new(2)),
        latest: Arc::new(Mutex::new(lru::LruCache::new(
            NonZeroUsize::new(256).unwrap(),
        ))),
    };
    // Keep HTTP/health checks and available indexes responsive during a large scan.
    let search_catalog = app.catalog.clone();
    let search_root = app.search_root.clone();
    let search_cancel = Arc::new(AtomicBool::new(false));
    let worker_cancel = search_cancel.clone();
    let search_building = app.search_building.clone();
    tokio::task::spawn_blocking(move || {
        search::ensure_indexes_with_status(
            &search_catalog,
            &search_root,
            &|| worker_cancel.load(Ordering::Relaxed),
            &|active| search_building.store(active, Ordering::Relaxed),
        )
    });
    let overview_catalog = app.catalog.clone();
    let overview_cancel = search_cancel.clone();
    let overview_building = app.overview_building.clone();
    tokio::task::spawn_blocking(move || {
        overview::ensure_overviews(
            &overview_catalog,
            &|| overview_cancel.load(Ordering::Relaxed),
            &|active| overview_building.store(active, Ordering::Relaxed),
        )
    });
    eprintln!("BlueChart Rust listening on {}:{port}", args.bind);
    axum::serve(listener, Router::new().fallback(handle).with_state(app))
        .with_graceful_shutdown(async move {
            #[cfg(unix)]
            {
                let mut term =
                    tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                        .expect("Install SIGTERM handler");
                tokio::select! {
                    _ = tokio::signal::ctrl_c() => {},
                    _ = term.recv() => {},
                }
            }
            #[cfg(not(unix))]
            let _ = tokio::signal::ctrl_c().await;
            search_cancel.store(true, Ordering::Relaxed);
        })
        .await?;
    Ok(())
}
