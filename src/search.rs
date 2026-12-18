// SPDX-License-Identifier: GPL-3.0-only
use crate::{
    catalog::Catalog,
    chart::Chart,
    format::Feature,
    img::ReadCache,
    media::{Media, Photo},
};
use anyhow::{ensure, Context, Result};
use rusqlite::{params, Connection, OpenFlags};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::BinaryHeap,
    path::{Path, PathBuf},
};
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

const VERSION: i64 = 3;
const LIMIT: usize = 20;
// Group before enforcing the public result count. Bound both the SQLite
// and photo shortlists independently so neither can crowd out the other.
const CANDIDATES: usize = LIMIT * 8;
const MAX_ALTERNATIVES: usize = 12;
const MAX_PHOTOS: usize = 24;
const GROUP_METRES: f64 = 150.0;

pub fn normalize(text: &str) -> String {
    text.trim()
        .nfkd()
        .filter(|c| !is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .collect()
}

pub fn path(root: &Path, id: &str) -> PathBuf {
    root.join(format!("{id}.search.sqlite3"))
}

fn schema(db: &Connection, revision: &str) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE metadata(version INTEGER, revision TEXT);
        CREATE TABLE places(label TEXT NOT NULL, normalized TEXT NOT NULL, kind TEXT NOT NULL,
            type INTEGER NOT NULL, lon REAL NOT NULL, lat REAL NOT NULL, bounds TEXT NOT NULL,
            x INTEGER NOT NULL, y INTEGER NOT NULL, UNIQUE(normalized,x,y));
        CREATE VIRTUAL TABLE places_fts USING fts5(normalized, content='places', content_rowid='rowid', tokenize='trigram');
        CREATE TRIGGER places_ai AFTER INSERT ON places BEGIN
            INSERT INTO places_fts(rowid, normalized) VALUES (new.rowid, new.normalized);
        END;",
    )?;
    db.execute(
        "INSERT INTO metadata VALUES (?,?)",
        params![VERSION, revision],
    )?;
    Ok(())
}

fn insert(db: &Connection, f: &Feature) -> Result<()> {
    let name = f.label.trim();
    if name.is_empty() || f.coords.is_empty() || f.depth_m.is_some() {
        return Ok(());
    }
    let b = f.bbox;
    let p = if f.kind == "point" {
        f.coords[0]
    } else {
        [(b[0] + b[2]) / 2., (b[1] + b[3]) / 2.]
    };
    if !p.iter().chain(b.iter()).all(|v| v.is_finite()) || p[0].abs() > 180. || p[1].abs() > 85. {
        return Ok(());
    }
    // About a metre at the equator; collapse duplicated labels at the same location.
    db.prepare_cached("INSERT OR IGNORE INTO places VALUES (?,?,?,?,?,?,?,?,?)")?
        .execute(params![
            name,
            normalize(name),
            f.kind,
            f.typ,
            p[0],
            p[1],
            serde_json::to_string(&b)?,
            (p[0] * 100000.).round() as i64,
            (p[1] * 100000.).round() as i64
        ])?;
    Ok(())
}

// Validate before deciding to reuse an index; a corrupt or incompatible cache is rebuilt.
fn current(file: &Path, revision: &str) -> Result<()> {
    let db = Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let (version, stored): (i64, String) =
        db.query_row("SELECT version,revision FROM metadata", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    ensure!(
        version == VERSION && stored == revision,
        "Stale search index"
    );
    let integrity: String = db.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
    ensure!(integrity == "ok", "Invalid search index");
    db.prepare("SELECT label,normalized,kind,type,lon,lat,bounds FROM places LIMIT 0")?;
    db.prepare("SELECT rowid FROM places_fts WHERE places_fts MATCH ? LIMIT 0")?;
    Ok(())
}

pub fn ensure_indexes(catalog: &Catalog, root: &Path, cancel: &dyn Fn() -> bool) {
    ensure_indexes_with_status(catalog, root, cancel, &|_| {});
}

pub fn ensure_indexes_with_status(
    catalog: &Catalog,
    root: &Path,
    cancel: &dyn Fn() -> bool,
    status: &dyn Fn(bool),
) {
    for entry in &catalog.entries {
        if cancel() {
            break;
        }
        if entry.policy.role != "base" {
            continue;
        }
        let Some(chart) = &entry.chart else { continue };
        let destination = path(root, &entry.id);
        if current(&destination, &chart.revision).is_ok() {
            eprintln!("Search {}: existing index is current", entry.name);
            continue;
        }
        eprintln!(
            "Search {}: building missing, stale or invalid index",
            entry.name
        );
        status(true);
        if let Err(error) = build_with_cancel(chart, &destination, cancel) {
            eprintln!("Search {}: index build failed: {error:#}", entry.name);
        }
        status(false);
    }
}

pub fn build(chart: &Chart, destination: &Path) -> Result<()> {
    build_with_cancel(chart, destination, &|| false)
}

fn build_with_cancel(chart: &Chart, destination: &Path, cancel: &dyn Fn() -> bool) -> Result<()> {
    ensure!(!cancel(), "Search indexing stopped during shutdown");
    std::fs::create_dir_all(destination.parent().context("Missing cache directory")?)?;
    // create_new reserves the temporary path and prevents two builders sharing it.
    let temp = destination.with_extension("sqlite3.tmp");
    let reservation = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .context(
            "Search build temporary file exists or cannot be created; inspect before retrying",
        )?;
    drop(reservation);
    let built = (|| -> Result<()> {
        let mut db = Connection::open(&temp)?;
        schema(&db, &chart.revision)?;
        let tx = db.transaction()?;
        let mut labels = ReadCache::default();
        let mut tiles: Vec<_> = chart
            .tiles
            .iter()
            .filter(|t| !t.id.starts_with('F') && (t.id.starts_with('M') || t.id.starts_with('B')))
            .collect();
        tiles.sort_by(|a, b| a.id.cmp(&b.id));
        let mut subdivisions = 0;
        for tile in tiles {
            ensure!(!cancel(), "Search indexing stopped during shutdown");
            let bits: std::collections::HashSet<_> = tile
                .levels
                .iter()
                .filter(|l| !l.inherited)
                .map(|l| l.bits)
                .collect();
            let subs = chart.subs(tile)?;
            // Prefer detailed geometry when duplicate records exist at several levels.
            let mut selected: Vec<_> = subs.iter().filter(|s| bits.contains(&s.bits)).collect();
            selected.sort_by_key(|s| (std::cmp::Reverse(s.bits), s.index));
            for sub in selected {
                ensure!(!cancel(), "Search indexing stopped during shutdown");
                let decoded = chart.decode_sub(tile, sub, &mut labels, cancel)?;
                ensure!(
                    decoded.warnings.is_empty(),
                    "Search index not published: {}",
                    decoded.warnings.join("; ")
                );
                for f in &decoded.features {
                    insert(&tx, f)?;
                }
                subdivisions += 1;
            }
            eprintln!("Search {}: {subdivisions} subdivisions", tile.id);
        }
        ensure!(!cancel(), "Search indexing stopped during shutdown");
        tx.commit()?;
        let integrity: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        ensure!(integrity == "ok", "Search index integrity check failed");
        let count: i64 = db.query_row("SELECT count(*) FROM places", [], |r| r.get(0))?;
        drop(db);
        // Same-directory rename publishes a complete index without exposing a partial file.
        std::fs::rename(&temp, destination)?;
        println!(
            "{}",
            json!({"chart_id":chart.id,"places":count,"subdivisions":subdivisions})
        );
        Ok(())
    })();
    if built.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    built
}

#[derive(Serialize)]
struct Place {
    chart_id: String,
    chart_title: String,
    label: String,
    kind: String,
    #[serde(rename = "type")]
    typ: u32,
    coordinates: [f64; 2],
    bounds: [f64; 4],
    #[serde(skip_serializing_if = "Vec::is_empty")]
    photos: Vec<Photo>,
    #[serde(skip)]
    normalized: String,
    #[serde(skip)]
    rank: u8,
}

#[derive(Serialize)]
struct PlaceGroup {
    #[serde(flatten)]
    primary: Place,
    #[serde(skip_serializing_if = "PlaceGroup::single")]
    match_count: usize,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    alternatives: Vec<Place>,
}

impl PlaceGroup {
    fn single(count: &usize) -> bool {
        *count == 1
    }
}

fn query_index(
    file: &Path,
    revision: &str,
    id: &str,
    title: &str,
    query: &str,
) -> Result<Vec<Place>> {
    let preferred_lower = query.to_lowercase();
    let preferred_upper = query.to_uppercase();
    let normalized_query = normalize(query);
    let query = normalized_query.as_str();
    let db = Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA query_only=ON; PRAGMA cache_size=-2048;")?;
    let (version, stored): (i64, String) =
        db.query_row("SELECT version,revision FROM metadata", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    ensure!(
        (version == VERSION || version == 2) && stored == revision,
        "Stale search index"
    );
    // Keep the previous index searchable while the background worker rebuilds it.
    // MATCH narrows candidates; instr preserves literal substring semantics even
    // for punctuation and SQLite tokenizer case-folding. Short names use the
    // existing B-tree equality index instead.
    let short = query.chars().count() < 3;
    let filter = if short {
        "normalized=?1"
    } else if version == 2 {
        "instr(normalized,?1)>0"
    } else {
        "rowid IN (SELECT rowid FROM places_fts WHERE places_fts MATCH ?2) AND instr(normalized,?1)>0"
    };
    let rank = if short {
        "CASE WHEN label=?2 COLLATE NOCASE OR label=?3 COLLATE NOCASE THEN 0 ELSE 1 END"
    } else {
        "CASE WHEN normalized=?1 THEN 0 WHEN substr(normalized,1,length(?1))=?1 THEN 1 ELSE 2 END"
    };
    let sql = format!(
        "SELECT label,normalized,kind,type,lon,lat,bounds,
        {rank} AS rank
        FROM places WHERE {filter}
        ORDER BY rank,normalized,label,lon,lat,kind,type LIMIT {CANDIDATES}"
    );
    let mut stmt = db.prepare(&sql)?;
    let phrase = format!("\"{}\"", query.replace('"', "\"\""));
    let values: Vec<&dyn rusqlite::ToSql> = if short {
        vec![&query, &preferred_lower, &preferred_upper]
    } else if version == 2 {
        vec![&query]
    } else {
        vec![&query, &phrase]
    };
    let rows = stmt.query_map(values.as_slice(), |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, u32>(3)?,
            r.get::<_, f64>(4)?,
            r.get::<_, f64>(5)?,
            r.get::<_, String>(6)?,
            r.get::<_, u8>(7)?,
        ))
    })?;
    let mut found = Vec::new();
    for row in rows {
        let (label, normalized, kind, typ, lon, lat, bounds, rank) = row?;
        found.push(Place {
            chart_id: id.into(),
            chart_title: title.into(),
            label,
            normalized,
            kind,
            typ,
            coordinates: [lon, lat],
            bounds: serde_json::from_str(&bounds)?,
            photos: Vec::new(),
            rank,
        });
    }
    Ok(found)
}

pub fn validate(query: Option<&str>) -> Result<String> {
    let query = query.context("Missing q")?.trim();
    ensure!(
        (1..=100).contains(&query.chars().count()) && !query.chars().any(char::is_control),
        "Search requires 1–100 characters"
    );
    let normalized = normalize(query);
    ensure!(
        !normalized.is_empty(),
        "Search requires at least one searchable character"
    );
    Ok(query.to_owned())
}

pub fn scope(catalog: &Catalog, requested: Option<&str>) -> Result<Vec<usize>> {
    if requested == Some("auto") {
        Ok(catalog
            .entries
            .iter()
            .enumerate()
            .filter(|(_, e)| {
                e.chart.is_some() && e.policy.role == "base" && e.policy.status == "supported"
            })
            .map(|(i, _)| i)
            .collect())
    } else {
        let i = catalog.select(requested, None)?;
        ensure!(
            catalog.entries[i].policy.role == "base",
            "Search requires a base chart"
        );
        Ok(vec![i])
    }
}

// Compare against the actual representative, not a moving centroid or a
// chain of neighbours. Keep short names (e.g. O and Ö) distinct even though
// they match the same accent-insensitive search.
fn closest<'a>(
    places: impl Iterator<Item = &'a Place>,
    label: &str,
    normalized: &str,
    [lon, lat]: [f64; 2],
) -> Option<usize> {
    let short = normalized.chars().count() < 3;
    places
        .enumerate()
        .filter_map(|(i, p)| {
            if p.normalized != normalized
                || (short
                    && !p
                        .label
                        .trim()
                        .nfc()
                        .flat_map(char::to_lowercase)
                        .eq(label.trim().nfc().flat_map(char::to_lowercase)))
            {
                return None;
            }
            let [x, y] = p.coordinates;
            let a = ((lat - y).to_radians() / 2.0).sin().powi(2)
                + y.to_radians().cos()
                    * lat.to_radians().cos()
                    * ((lon - x).to_radians() / 2.0).sin().powi(2);
            let distance = 2.0 * 6_371_008.8 * a.sqrt().asin();
            (distance <= GROUP_METRES).then_some((i, distance))
        })
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(i, _)| i)
}

// Photo points are in separate chart tiles, outside the place-index geometry.
// Merge their names lazily so existing indexes remain usable and photo-only places
// are searchable too. Match both name and location to avoid unrelated namesakes.
fn merge_photos(places: &mut Vec<Place>, photos: &[Photo], id: &str, title: &str, query: &str) {
    let original = query.to_lowercase();
    let normalized_query = normalize(query);
    let query = normalized_query.as_str();
    let short = query.chars().count() < 3;
    let mut candidates = BinaryHeap::new();
    for (i, photo) in photos.iter().enumerate() {
        let normalized = normalize(&photo.label);
        if (short && normalized != query) || !normalized.contains(query) {
            continue;
        }
        let rank = if short {
            u8::from(photo.label.to_lowercase() != original)
        } else if normalized == query {
            0
        } else if normalized.starts_with(query) {
            1
        } else {
            2
        };
        candidates.push((rank, normalized, i));
        if candidates.len() > CANDIDATES {
            candidates.pop();
        }
    }
    for (rank, normalized, i) in candidates.into_sorted_vec() {
        let photo = &photos[i];
        let matching = closest(places.iter(), &photo.label, &normalized, photo.coordinates);
        let index = matching.unwrap_or_else(|| {
            let [lon, lat] = photo.coordinates;
            places.push(Place {
                chart_id: id.into(),
                chart_title: title.into(),
                label: photo.label.clone(),
                kind: "point".into(),
                typ: 0x1070d,
                coordinates: photo.coordinates,
                bounds: [lon, lat, lon, lat],
                photos: Vec::new(),
                rank,
                normalized,
            });
            places.len() - 1
        });
        if places[index].photos.len() < MAX_PHOTOS {
            places[index].photos.push(photo.clone());
        }
    }
}

fn group_places(mut candidates: Vec<(i32, Place)>) -> Vec<PlaceGroup> {
    candidates.sort_by(|(priority_a, a), (priority_b, b)| {
        a.rank
            .cmp(&b.rank)
            .then(a.normalized.cmp(&b.normalized))
            .then(a.photos.is_empty().cmp(&b.photos.is_empty()))
            .then(priority_b.cmp(priority_a))
            .then(a.label.cmp(&b.label))
            .then(a.chart_id.cmp(&b.chart_id))
            .then(a.coordinates[0].total_cmp(&b.coordinates[0]))
            .then(a.coordinates[1].total_cmp(&b.coordinates[1]))
    });
    let mut groups: Vec<PlaceGroup> = Vec::new();
    for (_, place) in candidates {
        if let Some(i) = closest(
            groups.iter().map(|g| &g.primary),
            &place.label,
            &place.normalized,
            place.coordinates,
        ) {
            let group = &mut groups[i];
            group.match_count += 1;
            // Photo tile IDs are chart-local. Keep the entire alternative so
            // a gallery always opens with its own source chart and location.
            if group.alternatives.len() < MAX_ALTERNATIVES {
                group.alternatives.push(place);
            }
        } else if groups.len() < LIMIT {
            groups.push(PlaceGroup {
                primary: place,
                match_count: 1,
                alternatives: Vec::new(),
            });
        }
    }
    groups
}

pub fn search(catalog: &Catalog, root: &Path, indices: &[usize], query: &str) -> Value {
    let mut results = Vec::new();
    let mut warnings = Vec::new();
    for &i in indices {
        let c = catalog.entries[i].chart.as_ref().unwrap();
        let mut places = match query_index(
            &path(root, &c.id),
            &c.revision,
            &c.id,
            &c.img.title,
            query,
        ) {
            Ok(places) => places,
            Err(_) => {
                warnings.push(format!("Search index unavailable or stale for {}. Indexes build automatically at startup; if still unavailable, check the server logs.", c.img.title));
                Vec::new()
            }
        };
        match Media::get(c) {
            Ok(media) => merge_photos(&mut places, &media.photos, &c.id, &c.img.title, query),
            Err(_) => warnings.push(format!(
                "Photograph search unavailable for {}.",
                c.img.title
            )),
        }
        let priority = catalog.entries[i].policy.priority;
        results.extend(places.into_iter().map(|p| (priority, p)));
    }
    json!({"results":group_places(results),"warnings":warnings})
}

#[cfg(test)]
mod tests {
    use super::*;
    fn grouped(places: Vec<Place>) -> Vec<PlaceGroup> {
        group_places(places.into_iter().map(|p| (0, p)).collect())
    }

    #[test]
    fn photo_places_merge_by_name_and_location() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("index.sqlite3");
        let db = Connection::open(&file).unwrap();
        schema(&db, "rev").unwrap();
        insert(&db, &feature("Östergård", 18.)).unwrap();
        let mut places = query_index(&file, "rev", "id", "chart", "ost").unwrap();
        let photo = |label: &str, lon, image, perspective| Photo {
            tile: "V0000001".into(),
            image,
            label: label.into(),
            coordinates: [lon, 59.],
            perspective,
        };
        merge_photos(
            &mut places,
            &[
                photo("Östergård", 18.001, 1, false),
                photo("Östergård", 18.002, 2, true),
                photo("Östergård", 20., 3, false),
                photo("Österhamn", 19., 4, false),
                photo("Other harbour", 18., 5, false),
            ],
            "id",
            "chart",
            "ost",
        );
        assert_eq!(places.len(), 3);
        assert_eq!(places[0].photos.len(), 2);
        assert_eq!(places[0].typ, 0x10500);
        assert!(places[0].photos[1].perspective);
        assert_eq!(places[1].coordinates, [20., 59.]);
        assert_eq!(places[2].label, "Österhamn");
        assert_eq!(places[2].typ, 0x1070d);
        let mut without_index = Vec::new();
        merge_photos(
            &mut without_index,
            &[photo("100%_harbour", 18., 6, false)],
            "id",
            "chart",
            "100%_",
        );
        assert_eq!(without_index.len(), 1);
        assert_eq!(
            serde_json::to_value(&without_index).unwrap()[0]["photos"][0]["image"],
            6
        );
    }
    fn feature(label: &str, lon: f64) -> Feature {
        Feature {
            kind: "point".into(),
            typ: 0x10500,
            coords: vec![[lon, 59.]],
            label: label.into(),
            bbox: [lon, 59., lon, 59.],
            tile: "M0000001".into(),
            label_ref: 0,
            label_mode: String::new(),
            depth_m: None,
            symbol_detail: None,
        }
    }
    #[test]
    fn matching_ranking_dedup_and_revision() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("index.sqlite3");
        let db = Connection::open(&file).unwrap();
        schema(&db, "rev").unwrap();
        for (name, lon) in [
            ("Östergård", 18.),
            ("OSTERGARD", 18.),
            ("Östergård", 19.),
            ("Östergården", 18.),
            ("Norra Östergård", 18.),
        ] {
            insert(&db, &feature(name, lon)).unwrap();
        }
        let rows = query_index(&file, "rev", "id", "chart", &normalize(" ÖSTERGÅRD ")).unwrap();
        assert_eq!(rows.len(), 4);
        assert_eq!(
            rows.iter().map(|r| r.rank).collect::<Vec<_>>(),
            vec![0, 0, 1, 2]
        );
        assert_eq!(rows[0].coordinates, [18., 59.]);
        assert_eq!(rows[1].coordinates, [19., 59.]);
        assert!(query_index(&file, "other", "id", "chart", "ostergard").is_err());
        assert!(query_index(
            &dir.path().join("missing"),
            "rev",
            "id",
            "chart",
            "ostergard"
        )
        .is_err());
        assert!(!dir.path().join("missing").exists());
        db.execute("UPDATE metadata SET version=2", []).unwrap();
        assert_eq!(
            query_index(&file, "rev", "id", "chart", "gard")
                .unwrap()
                .len(),
            4
        );
        assert!(query_index(&file, "rev", "id", "chart", "os")
            .unwrap()
            .is_empty());
        db.execute("UPDATE metadata SET version=999", []).unwrap();
        assert!(query_index(&file, "rev", "id", "chart", "ostergard").is_err());
    }
    #[test]
    fn literal_queries_limits_and_unicode() {
        assert_eq!(normalize("ÅÄÖ åäö é A\u{030a}"), "aao aao e a");
        for q in [None, Some(" \t "), Some("a\nxx"), Some("\u{0301}\u{0308}")] {
            assert!(validate(q).is_err());
        }
        assert!(validate(Some(&"a".repeat(101))).is_err());
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("index.sqlite3");
        let db = Connection::open(&file).unwrap();
        schema(&db, "rev").unwrap();
        for i in 0..30 {
            insert(&db, &feature(&format!("Island {i:02}"), i as f64)).unwrap();
        }
        insert(&db, &feature("100%_harbour", 18.)).unwrap();
        let rows = grouped(query_index(&file, "rev", "id", "chart", "island").unwrap());
        assert_eq!(rows.len(), 20);
        assert_eq!(rows[0].primary.label, "Island 00");
        assert_eq!(rows[19].primary.label, "Island 19");
        assert_eq!(
            query_index(&file, "rev", "id", "chart", "100%_")
                .unwrap()
                .len(),
            1
        );
        assert!(query_index(&file, "rev", "id", "chart", "' OR 1=1 --")
            .unwrap()
            .is_empty());
        for (name, lon) in [("Ö", 1.), ("Ön", 2.), ("Öland", 3.), ("A\"bc", 4.)] {
            insert(&db, &feature(name, lon)).unwrap();
        }
        assert_eq!(
            query_index(&file, "rev", "id", "chart", "o").unwrap()[0].label,
            "Ö"
        );
        assert_eq!(
            query_index(&file, "rev", "id", "chart", "on").unwrap()[0].label,
            "Ön"
        );
        assert_eq!(
            query_index(&file, "rev", "id", "chart", "o").unwrap().len(),
            1
        );
        assert!(query_index(&file, "rev", "id", "chart", "%_")
            .unwrap()
            .is_empty());
        assert_eq!(
            query_index(&file, "rev", "id", "chart", "a\"b").unwrap()[0].label,
            "A\"bc"
        );
    }

    #[test]
    fn short_names_prefer_the_written_accent_before_the_result_limit() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("index.sqlite3");
        let db = Connection::open(&file).unwrap();
        schema(&db, "rev").unwrap();
        for i in 0..30 {
            insert(&db, &feature("O", i as f64)).unwrap();
        }
        insert(&db, &feature("Ö", 40.)).unwrap();
        for query in ["Ö", "ö"] {
            let results = grouped(query_index(&file, "rev", "id", "chart", query).unwrap());
            assert_eq!(results[0].primary.label, "Ö");
            assert_eq!(results.len(), 20);
        }
        assert_eq!(
            query_index(&file, "rev", "id", "chart", "O").unwrap()[0].label,
            "O"
        );
    }

    #[test]
    fn grouping_precedes_limit_and_keeps_each_gallery_with_its_source() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("base.sqlite3");
        let db = Connection::open(&file).unwrap();
        schema(&db, "rev").unwrap();
        for i in 0..35 {
            insert(&db, &feature("Vaxholm", 18.0 + i as f64 * 0.00004)).unwrap();
        }
        insert(&db, &feature("Vaxholm", 19.0)).unwrap();
        for i in 0..CANDIDATES {
            insert(&db, &feature(&format!("Vaxholm hamn {i:03}"), 18.0)).unwrap();
        }
        let mut base = query_index(&file, "rev", "base", "Base", "vaxholm").unwrap();
        assert_eq!(base.len(), CANDIDATES);
        let file = dir.path().join("detail.sqlite3");
        let db = Connection::open(&file).unwrap();
        schema(&db, "rev").unwrap();
        insert(&db, &feature("VAXHOLM", 18.0004)).unwrap();
        let mut detail = query_index(&file, "rev", "detail", "Detail", "vaxholm").unwrap();
        let image = |image| Photo {
            tile: "V".into(),
            image,
            label: "Vaxholm".into(),
            coordinates: [18.0004, 59.0],
            perspective: false,
        };
        merge_photos(&mut base, &[image(7)], "base", "Base", "vaxholm");
        merge_photos(&mut detail, &[image(8)], "detail", "Detail", "vaxholm");
        let mut hits: Vec<_> = base.into_iter().map(|p| (0, p)).collect();
        hits.extend(detail.into_iter().map(|p| (100, p)));
        let result = serde_json::to_value(group_places(hits)).unwrap();
        assert_eq!(result.as_array().unwrap().len(), LIMIT);
        let top = &result[0];
        assert_eq!(top["chart_id"], "detail");
        assert_eq!(top["photos"][0]["image"], 8);
        assert_eq!(top["match_count"], 36);
        let alternatives = top["alternatives"].as_array().unwrap();
        assert_eq!(alternatives.len(), MAX_ALTERNATIVES);
        assert_eq!(alternatives[0]["chart_id"], "base");
        assert_eq!(alternatives[0]["photos"][0]["image"], 7);
        assert_eq!(alternatives[0]["coordinates"][0], 18.0004);
        assert!(alternatives[0].get("alternatives").is_none());
        assert_eq!(result[1]["coordinates"][0], 19.0);
        assert!(result[1].get("match_count").is_none());
        assert!(result[1].get("alternatives").is_none());
        assert_eq!(result[2]["label"], "Vaxholm hamn 000");
    }

    #[test]
    fn groups_do_not_chain_across_a_bay_or_merge_short_names() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("index.sqlite3");
        let db = Connection::open(&file).unwrap();
        schema(&db, "rev").unwrap();
        // About 115 metres between successive points at 59 degrees north.
        for lon in [18.0, 18.002, 18.004] {
            insert(&db, &feature("Sundet", lon)).unwrap();
        }
        insert(&db, &feature("Sundets brygga", 18.0)).unwrap();
        insert(&db, &feature("Norra Sundet", 18.0)).unwrap();
        insert(&db, &feature("O", 18.0)).unwrap();
        insert(&db, &feature("Ö", 18.0001)).unwrap();
        let results = grouped(query_index(&file, "rev", "a", "A", "sundet").unwrap());
        assert_eq!(results.len(), 4);
        assert_eq!(results[0].match_count, 2);
        assert_eq!(results[1].primary.coordinates[0], 18.004);
        assert_eq!(results[2].primary.rank, 1);
        assert_eq!(results[3].primary.rank, 2);
        let results = grouped(query_index(&file, "rev", "a", "A", "Ö").unwrap());
        assert_eq!(results.len(), 2);
        assert_eq!(results[0].primary.label, "Ö");
    }

    #[test]
    fn photo_shortlist_retains_late_exact_match_and_bounds_galleries() {
        let mut places = Vec::new();
        let mut photos: Vec<_> = (0..CANDIDATES + 2)
            .map(|i| Photo {
                tile: "V".into(),
                image: i as u32,
                label: "Sundet hamn".into(),
                coordinates: [18.0, 59.0],
                perspective: false,
            })
            .collect();
        photos.last_mut().unwrap().label = "Sundet".into();
        merge_photos(&mut places, &photos, "a", "A", "sundet");
        let results = grouped(places);
        assert_eq!(results.len(), 2);
        assert_eq!(results[0].primary.label, "Sundet");
        assert_eq!(results[1].primary.photos.len(), MAX_PHOTOS);
    }
}
