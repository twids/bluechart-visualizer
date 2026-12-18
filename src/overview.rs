// SPDX-License-Identifier: GPL-3.0-only
use crate::{
    catalog::Catalog,
    chart::{compact_feature, Chart},
    format::{intersects, Bounds, Feature},
    img::ReadCache,
};
use anyhow::{ensure, Result};
use lru::LruCache;
use serde_json::{json, Value};
use std::{path::Path, sync::Arc};

// Shared by all charts. The most detailed overview (17) is too large to
// prepare speculatively: continue to query its RTree for each viewport.
const MEMORY_LIMIT: usize = 12 * 1024 * 1024;
const LEVEL_LIMIT: usize = 8 * 1024 * 1024;
type Key = (String, u64, u8); // chart revision, publication, SQLite level
pub struct Memory {
    // None means a worker is preparing this level or it exceeded the budget.
    // Other requests can still read their own window directly from SQLite.
    levels: LruCache<Key, Option<Arc<Prepared>>>,
    bytes: usize,
}
impl Memory {
    pub fn new() -> Self {
        Self {
            levels: LruCache::unbounded(),
            bytes: 0,
        }
    }
    fn insert(&mut self, key: Key, value: Option<Arc<Prepared>>) {
        if let Some(Some(old)) = self.levels.pop(&key) {
            self.bytes -= old.cost();
        }
        let cost = value.as_ref().map_or(0, |v| v.cost());
        while self.bytes + cost > MEMORY_LIMIT || self.levels.len() >= 16 {
            let Some((_, old)) = self.levels.pop_lru() else {
                return;
            };
            if let Some(old) = old {
                self.bytes -= old.cost();
            }
        }
        self.bytes += cost;
        self.levels.put(key, value);
    }
}

struct Row {
    bounds: Bounds,
    end: usize,
}
pub struct Prepared {
    rows: Box<[Row]>,
    bytes: Box<[u8]>,
}
impl Prepared {
    fn cost(&self) -> usize {
        self.bytes.len() + self.rows.len() * std::mem::size_of::<Row>()
    }
    fn read(path: &Path, level: u8, cancel: &dyn Fn() -> bool) -> Result<Option<Self>> {
        let db = rusqlite::Connection::open_with_flags(
            path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?;
        db.execute_batch("PRAGMA cache_size=-2048; PRAGMA query_only=ON;")?;
        // RTree extents are rounded outwards and describe the original, not
        // simplified, polygons. Preserve their exact inclusive overlap test.
        let mut stmt = db.prepare(
            "SELECT b.west,b.south,b.east,b.north,o.payload
             FROM overview o JOIN bounds b ON b.id=o.id
             WHERE o.level=? ORDER BY o.id",
        )?;
        let mut query = stmt.query([level])?;
        let mut rows = Vec::new();
        let mut bytes = Vec::new();
        while let Some(row) = query.next()? {
            ensure!(!cancel(), "Superseded map request");
            let raw = row.get_ref(4)?.as_str()?;
            if raw.len() > LEVEL_LIMIT {
                return Ok(None);
            }
            let mut value = serde_json::to_value(serde_json::from_str::<Feature>(raw)?)?;
            compact_feature(&mut value);
            serde_json::to_writer(&mut bytes, &value)?;
            rows.push(Row {
                bounds: [row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?],
                end: bytes.len(),
            });
            if bytes.len() + rows.len() * std::mem::size_of::<Row>() > LEVEL_LIMIT {
                return Ok(None);
            }
        }
        Ok(Some(Self {
            rows: rows.into_boxed_slice(),
            bytes: bytes.into_boxed_slice(),
        }))
    }

    pub fn select(&self, bbox: Bounds, cancel: &dyn Fn() -> bool) -> Result<Compact> {
        let mut bytes = br#"{"features":["#.to_vec();
        let mut count = 0;
        let mut start = 0;
        for row in &self.rows {
            ensure!(!cancel(), "Superseded map request");
            if intersects(row.bounds, bbox) {
                if count > 0 {
                    bytes.push(b',');
                }
                bytes.extend_from_slice(&self.bytes[start..row.end]);
                count += 1;
            }
            start = row.end;
        }
        bytes.push(b']');
        Ok(Compact { bytes, count })
    }
}

// Only the array is pre-encoded. The request keeps its own selection warnings,
// timing, effective detail and clipping flag, even on a cache hit.
pub struct Compact {
    bytes: Vec<u8>,
    pub count: usize,
}
impl Compact {
    pub fn finish(mut self, payload: &Value) -> Result<Vec<u8>> {
        for (key, value) in payload.as_object().unwrap() {
            if key == "features" {
                continue;
            }
            self.bytes.push(b',');
            serde_json::to_writer(&mut self.bytes, key)?;
            self.bytes.push(b':');
            serde_json::to_writer(&mut self.bytes, value)?;
        }
        self.bytes.push(b'}');
        Ok(self.bytes)
    }
}

// Never prepare an entire level on a foreground map request. A cold read,
// another chart, or a revision change should cost only a viewport query.
pub fn lookup(chart: &Chart, publication: u64, level: u8) -> Option<Arc<Prepared>> {
    let key = (chart.revision.clone(), publication, level);
    chart
        .cache
        .lock()
        .unwrap()
        .overviews
        .levels
        .get(&key)?
        .clone()
}

pub fn prepare(
    chart: &Chart,
    path: &Path,
    publication: u64,
    level: u8,
    cancel: &dyn Fn() -> bool,
) -> Result<Option<Arc<Prepared>>> {
    if level > 15 {
        return Ok(None);
    }
    ensure!(!cancel(), "Superseded map request");
    let key = (chart.revision.clone(), publication, level);
    {
        let mut cache = chart.cache.lock().unwrap();
        if let Some(hit) = cache.overviews.levels.get(&key) {
            return Ok(hit.clone());
        }
        cache.overviews.insert(key.clone(), None);
    }
    // No shared lock during SQLite reads, compacting or viewport filtering.
    let result = Prepared::read(path, level, cancel);
    let mut cache = chart.cache.lock().unwrap();
    if result.is_err() || cancel() {
        cache.overviews.levels.pop(&key);
        ensure!(!cancel(), "Superseded map request");
        // An unrelated bad row must not make an otherwise readable viewport fail.
        return Ok(None);
    }
    let value = result?.map(Arc::new);
    cache.overviews.insert(key, value.clone());
    Ok(value)
}

#[test]
fn prepared_levels_share_one_memory_budget() {
    let mut memory = Memory::new();
    let large = Arc::new(Prepared {
        rows: Box::new([]),
        bytes: vec![0; MEMORY_LIMIT / 2 + 1].into_boxed_slice(),
    });
    let first = ("a".into(), 1, 13);
    let second = ("b".into(), 1, 15);
    memory.insert(first.clone(), Some(large.clone()));
    memory.insert(second.clone(), Some(large.clone()));
    assert!(!memory.levels.contains(&first));
    assert!(memory.levels.contains(&second));
    assert_eq!(memory.bytes, large.cost());
    memory.insert(second, None);
    assert_eq!(memory.bytes, 0);
    for generation in 2..40 {
        memory.insert(("a".into(), generation, 13), None);
    }
    assert!(memory.levels.len() <= 16);
}

pub fn simplify(points: &[[f64; 2]], tolerance: f64) -> Vec<[f64; 2]> {
    if points.len() < 4 {
        return points.to_vec();
    }
    let mut closed = points.to_vec();
    if closed.first() != closed.last() {
        closed.push(points[0]);
    }
    let mut keep = vec![false; closed.len()];
    keep[0] = true;
    let last = closed.len() - 1;
    keep[last] = true;
    let mut stack = vec![(0, last)];
    let limit = tolerance * tolerance;
    while let Some((a, b)) = stack.pop() {
        let [ax, ay] = closed[a];
        let dx = closed[b][0] - ax;
        let dy = closed[b][1] - ay;
        let length = dx * dx + dy * dy;
        let mut far = limit;
        let mut index = None;
        for (i, p) in closed.iter().enumerate().take(b).skip(a + 1) {
            let [x, y] = *p;
            let t = if length > 0.0 {
                (((x - ax) * dx + (y - ay) * dy) / length).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let dist = (x - ax - t * dx).powi(2) + (y - ay - t * dy).powi(2);
            if dist > far {
                far = dist;
                index = Some(i);
            }
        }
        if let Some(i) = index {
            keep[i] = true;
            stack.push((a, i));
            stack.push((i, b));
        }
    }
    let out: Vec<_> = closed
        .into_iter()
        .zip(keep)
        .enumerate()
        .filter(|(i, (_, k))| *k && *i != last)
        .map(|(_, (p, _))| p)
        .collect();
    if out.len() >= 3 {
        out
    } else {
        vec![]
    }
}
pub fn ensure_overviews(catalog: &Catalog, cancel: &dyn Fn() -> bool, status: &dyn Fn(bool)) {
    // Reuse the background builder. Never delay binding the HTTP listener,
    // and avoid a second warm-up worker competing for the same memory.
    if let Some(chart) = &catalog.entries[catalog.default].chart {
        chart.warm_overview(cancel);
    }
    for (index, entry) in catalog.entries.iter().enumerate() {
        if cancel() {
            break;
        }
        if entry.policy.role != "base" {
            continue;
        }
        let Some(chart) = &entry.chart else { continue };
        let Some(path) = &chart.overview_destination else {
            continue;
        };
        if chart.metadata()["overview_available"] == true {
            continue;
        }
        eprintln!("Overview {}: building missing or invalid cache", entry.name);
        status(true);
        match build_with_cancel(chart, path, cancel) {
            Ok(()) => {
                chart.publish_overview(path);
                if index == catalog.default {
                    chart.warm_overview(cancel);
                }
            }
            Err(error) => eprintln!("Overview {}: build failed: {error:#}", entry.name),
        }
        status(false);
    }
}
pub fn build(chart: &Chart, path: &Path) -> Result<()> {
    build_with_cancel(chart, path, &|| false)
}
fn build_with_cancel(chart: &Chart, path: &Path, cancel: &dyn Fn() -> bool) -> Result<()> {
    ensure!(!cancel(), "Overview build stopped during shutdown");
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let temp = path.with_extension("sqlite3.tmp");
    ensure!(
        !temp.exists(),
        "Incomplete overview exists; inspect {}",
        temp.display()
    );
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)?;
    let built = (|| -> Result<()> {
        let mut db = rusqlite::Connection::open(&temp)?;
        db.execute_batch("CREATE TABLE metadata(payload TEXT); CREATE TABLE overview(id INTEGER PRIMARY KEY,level INTEGER,payload TEXT); CREATE INDEX level_idx ON overview(level); CREATE VIRTUAL TABLE bounds USING rtree(id,west,east,south,north);")?;
        let tx = db.transaction()?;
        let mut counts = [0usize; 3];
        let mut labels = ReadCache::default();
        let mut processed = 0;
        // Prefer detailed marine tiles, not coarse B tiles or fishing/auxiliary tiles.
        let tiles: Vec<_> = chart
            .tiles
            .iter()
            .filter(|t| t.id.starts_with('M'))
            .collect();
        for t in tiles {
            ensure!(!cancel(), "Overview build stopped during shutdown");
            let Some(bits) = t
                .levels
                .iter()
                .filter(|l| !l.inherited)
                .map(|l| l.bits)
                .min()
            else {
                continue;
            };
            let subs = chart.subs(t)?;
            for sub in subs.iter().filter(|s| s.bits == bits) {
                ensure!(!cancel(), "Overview build stopped during shutdown");
                let payload = chart.decode_sub(t, sub, &mut labels, cancel)?;
                ensure!(
                    payload.warnings.is_empty(),
                    "Overview not published: {}",
                    payload.warnings.join("; ")
                );
                processed += 1;
                for f in &payload.features {
                    if f.kind != "polygon" || f.typ != 0x10101 {
                        continue;
                    }
                    for (i, (level, tolerance)) in [(13, 0.04), (15, 0.01), (17, 0.002)]
                        .into_iter()
                        .enumerate()
                    {
                        if (f.bbox[2] - f.bbox[0]).max(f.bbox[3] - f.bbox[1]) < tolerance {
                            continue;
                        }
                        let points = simplify(&f.coords, tolerance);
                        if points.is_empty() {
                            continue;
                        }
                        let mut feature = f.clone();
                        feature.coords = points
                            .into_iter()
                            .map(|p| p.map(|v| (v * 1e6).round() / 1e6))
                            .collect();
                        feature.label.clear();
                        tx.execute(
                            "INSERT INTO overview(level,payload) VALUES (?,?)",
                            rusqlite::params![level, serde_json::to_string(&feature)?],
                        )?;
                        tx.execute(
                            "INSERT INTO bounds VALUES (?,?,?,?,?)",
                            rusqlite::params![
                                tx.last_insert_rowid(),
                                f.bbox[0],
                                f.bbox[2],
                                f.bbox[1],
                                f.bbox[3]
                            ],
                        )?;
                        counts[i] += 1;
                    }
                }
            }
            eprintln!("{}: {processed} subdivisions", t.id);
        }
        ensure!(counts[2]>0,"No land polygons available for overview; auxiliary charts do not provide a complete overview");
        let mtime = chart
            .img
            .path
            .metadata()?
            .modified()?
            .duration_since(std::time::UNIX_EPOCH)?
            .as_secs();
        tx.execute(
            "INSERT INTO metadata VALUES (?)",
            [
                json!({"format":1,"size":chart.img.size,"mtime":mtime,"title":chart.img.title})
                    .to_string(),
            ],
        )?;
        ensure!(!cancel(), "Overview build stopped during shutdown");
        tx.commit()?;
        let integrity: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        ensure!(integrity == "ok", "Overview integrity check failed");
        drop(db);
        #[cfg(windows)]
        if path.exists() {
            std::fs::remove_file(path)?;
        }
        std::fs::rename(&temp, path)?;
        println!(
            "{}",
            json!({"features_per_level":counts,"subdivisions":processed})
        );
        Ok(())
    })();
    if built.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    built
}
