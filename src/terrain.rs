// SPDX-License-Identifier: GPL-3.0-only
// DEM layout and missing-value handling follow GPXSee; see THIRD_PARTY.md.
use crate::{chart::Chart, format::*, img::Part, jls};
use anyhow::{ensure, Result};
use lru::LruCache;
use serde_json::{json, Value};
use std::{
    collections::{hash_map::Entry, HashMap},
    num::NonZeroUsize,
    sync::{Arc, Mutex},
};
const UNIT32: f64 = 360.0 / 4294967296.0;
const DEFAULT_SIZE: usize = 49;
const MAX_REQUEST_BLOCKS: usize = 64;
const CACHE_BYTES: usize = 8 * 1024 * 1024;
const CACHE_BLOCKS: usize = 256;

// Keep native signed samples until interpolation. The source unit and level
// belong to the key, so data from two resolutions can never alias.
type BlockKey = (usize, usize, usize); // dataset, level, block
type Samples = Arc<[Option<i16>]>;
struct BlockCache {
    items: LruCache<BlockKey, Samples>,
    bytes: usize,
}
impl BlockCache {
    fn new() -> Self {
        Self {
            items: LruCache::new(NonZeroUsize::new(CACHE_BLOCKS).unwrap()),
            bytes: 0,
        }
    }

    fn insert(&mut self, key: BlockKey, samples: Samples) {
        let cost = std::mem::size_of_val(&*samples);
        if cost > CACHE_BYTES {
            return;
        }
        if let Some((_, old)) = self.items.push(key, samples) {
            self.bytes -= std::mem::size_of_val(&*old);
        }
        self.bytes += cost;
        while self.bytes > CACHE_BYTES {
            let (_, old) = self.items.pop_lru().unwrap();
            self.bytes -= std::mem::size_of_val(&*old);
        }
    }
}

// Request-local handles avoid locking the LRU for every sample. The per-read
// budget includes cache hits so a warm cache cannot bypass the 64-block cap.
struct GridBlocks<'a> {
    cache: &'a Mutex<BlockCache>,
    loaded: HashMap<BlockKey, Samples>,
}
impl GridBlocks<'_> {
    fn get(
        &mut self,
        key: BlockKey,
        decode: impl FnOnce() -> Result<Vec<Option<i16>>>,
    ) -> Result<&[Option<i16>]> {
        let count = self.loaded.len();
        let samples = match self.loaded.entry(key) {
            Entry::Occupied(entry) => entry.into_mut(),
            Entry::Vacant(entry) => {
                ensure!(
                    count < MAX_REQUEST_BLOCKS,
                    "Terrain request covers too many blocks; zoom in"
                );
                let hit = self.cache.lock().unwrap().items.get(&key).cloned();
                // Never hold the cache lock while reading the chart or decoding JPEG-LS.
                let block = if let Some(block) = hit {
                    block
                } else {
                    let block: Samples = decode()?.into();
                    self.cache.lock().unwrap().insert(key, block.clone());
                    block
                };
                entry.insert(block)
            }
        };
        Ok(samples)
    }
}

// Block and local sample in one dimension.
type SampleIndex = (usize, usize);

// Round in the full grid before choosing a block, so samples close to a
// block boundary belong to the adjacent block instead of becoming gaps.
fn sample_index(
    position: f64,
    block_size: usize,
    blocks: usize,
    last_size: usize,
) -> Option<SampleIndex> {
    if !position.is_finite() || position < 0.0 {
        return None;
    }
    let index = position.round() as usize;
    let total = (blocks - 1) * block_size + last_size;
    (index < total).then(|| {
        let block = (index / block_size).min(blocks - 1);
        (block, index - block * block_size)
    })
}

#[derive(Clone, Copy)]
struct Axis {
    low: SampleIndex,
    high: SampleIndex,
    t: f64,
}
impl Axis {
    fn at(position: f64, size: usize, blocks: usize, last: usize, smooth: bool) -> Option<Self> {
        let index = |p| sample_index(p, size, blocks, last);
        // An exact source coordinate can differ by a few ULPs after
        // geographic projection. Do not pull in a missing neighbour at t=0.
        if !smooth || (position - position.round()).abs() < 5e-7 {
            let low = index(if smooth { position.round() } else { position })?;
            return Some(Self {
                low,
                high: low,
                t: 0.0,
            });
        }
        Some(Self {
            low: index(position.floor())?,
            high: index(position.ceil())?,
            t: position.fract(),
        })
    }

    // Missing samples with any nonzero weight invalidate the result.
    fn sample(
        self,
        mut read: impl FnMut(SampleIndex) -> Result<Option<f64>>,
    ) -> Result<Option<f64>> {
        let Some(a) = read(self.low)? else {
            return Ok(None);
        };
        if self.t == 0.0 {
            return Ok(Some(a));
        }
        Ok(read(self.high)?.map(|b| a + (b - a) * self.t))
    }
}
struct Block {
    offset: usize,
    base: i32,
    diff: u16,
    flags: u8,
}
struct Level {
    part: Part,
    feet: bool,
    west: f64,
    north: f64,
    xr: f64,
    yr: f64,
    width: usize,
    height: usize,
    last_width: usize,
    last_height: usize,
    cols: usize,
    rows: usize,
    data: usize,
    end: usize,
    factor: u16,
    min: i32,
    max: i32,
    blocks: Vec<Block>,
}
pub struct Terrain {
    datasets: Vec<Vec<Level>>,
    cache: Mutex<BlockCache>,
}
impl Terrain {
    fn load(chart: &Chart) -> Result<Self> {
        let mut datasets = Vec::new();
        for ((_, kind), part) in &chart.img.parts {
            if kind != "GMP" {
                continue;
            }
            let g = chart.img.header(part, 64)?;
            if g.len() < 0x31 || uint(&g, 0x2d, 4)? == 0 {
                continue;
            }
            let h = chart.img.part(part, uint(&g, 0x2d, 4)? as usize, 41)?;
            ensure!(&h[2..12] == b"GARMIN DEM", "Invalid DEM header");
            let feet = uint(&h, 0x15, 4)? & 1 != 0;
            let count = uint(&h, 0x19, 2)? as usize;
            let size = uint(&h, 0x1f, 2)? as usize;
            let at = uint(&h, 0x21, 4)? as usize;
            ensure!(
                count <= 32 && (60..=256).contains(&size),
                "Invalid DEM levels"
            );
            let raw = chart.img.part(part, at, count * size)?;
            let mut bounds: Vec<usize> = raw
                .chunks_exact(size)
                .map(|r| uint(r, 32, 4).map(|v| v as usize))
                .collect::<Result<_>>()?;
            bounds.extend([at, part.size]);
            let mut levels = Vec::new();
            for r in raw.chunks_exact(size) {
                if r[0] != 0 {
                    continue;
                }
                let width = uint(r, 6, 4)? as usize;
                let height = uint(r, 2, 4)? as usize;
                let cols = uint(r, 20, 4)? as usize + 1;
                let rows = uint(r, 24, 4)? as usize + 1;
                let encoding = uint(r, 28, 2)?;
                let record = uint(r, 30, 2)? as usize;
                let table = uint(r, 32, 4)? as usize;
                let data = uint(r, 36, 4)? as usize;
                let bytes = (encoding as usize & 3) + 1;
                let expected = bytes
                    + if encoding & 4 != 0 { 2 } else { 1 }
                    + if encoding & 8 != 0 { 2 } else { 1 }
                    + usize::from(encoding & 16 != 0);
                ensure!(
                    record == expected
                        && cols.checked_mul(rows).is_some_and(|v| v <= 250_000)
                        && (1..=512).contains(&width)
                        && (1..=512).contains(&height),
                    "Invalid DEM block table"
                );
                let raw_blocks = chart.img.part(part, table, record * cols * rows)?;
                let mut blocks = Vec::new();
                for b in raw_blocks.chunks_exact(record) {
                    let offset = uint(b, 0, bytes)? as usize;
                    let mut pos = bytes;
                    let n = if encoding & 4 != 0 { 2 } else { 1 };
                    let base = sint(b, pos, n)? as i32;
                    pos += n;
                    let n = if encoding & 8 != 0 { 2 } else { 1 };
                    let diff = uint(b, pos, n)? as u16;
                    pos += n;
                    let flags = if encoding & 16 != 0 { b[pos] } else { 0 };
                    blocks.push(Block {
                        offset,
                        base,
                        diff,
                        flags,
                    });
                }
                let end = *bounds
                    .iter()
                    .filter(|&&v| v > data)
                    .min()
                    .unwrap_or(&part.size);
                ensure!(
                    data < end
                        && blocks
                            .iter()
                            .filter(|b| b.diff > 0)
                            .all(|b| data + b.offset < end),
                    "Invalid DEM data bounds"
                );
                let xr = uint(r, 52, 4)? as f64 * UNIT32;
                let yr = uint(r, 48, 4)? as f64 * UNIT32;
                let last_width = uint(r, 14, 4)? as usize + 1;
                let last_height = uint(r, 10, 4)? as usize + 1;
                ensure!(
                    sint(r, 56, 2)? <= sint(r, 58, 2)?,
                    "Invalid DEM height range"
                );
                ensure!(
                    xr > 0.0 && yr > 0.0 && last_width <= 512 && last_height <= 512,
                    "Invalid DEM resolution"
                );
                levels.push(Level {
                    part: part.clone(),
                    feet,
                    west: sint(r, 40, 4)? as f64 * UNIT32,
                    north: sint(r, 44, 4)? as f64 * UNIT32,
                    xr,
                    yr,
                    width,
                    height,
                    last_width,
                    last_height,
                    cols,
                    rows,
                    data,
                    end,
                    factor: uint(r, 18, 2)? as u16,
                    min: sint(r, 56, 2)? as i32,
                    max: sint(r, 58, 2)? as i32,
                    blocks,
                });
            }
            levels.sort_by(|a, b| a.xr.total_cmp(&b.xr));
            if !levels.is_empty() {
                datasets.push(levels);
            }
        }
        Ok(Self {
            datasets,
            cache: Mutex::new(BlockCache::new()),
        })
    }
    pub fn get(chart: &Chart) -> Result<Arc<Self>> {
        let mut cached = chart.terrain.lock().unwrap();
        if let Some(v) = cached.as_ref() {
            return Ok(v.clone());
        }
        let v = Arc::new(Self::load(chart)?);
        *cached = Some(v.clone());
        Ok(v)
    }
    pub fn grid(&self, chart: &Chart, bbox: Bounds) -> Result<Value> {
        self.grid_sized(chart, bbox, DEFAULT_SIZE)
    }

    pub fn grid_sized(&self, chart: &Chart, bbox: Bounds, size: usize) -> Result<Value> {
        self.read_grid(&chart.id, bbox, size, |level, index, w, h| {
            level.decode(chart, index, w, h)
        })
    }

    fn read_grid(
        &self,
        chart_id: &str,
        bbox: Bounds,
        size: usize,
        mut decode: impl FnMut(&Level, usize, usize, usize) -> Result<Vec<Option<i16>>>,
    ) -> Result<Value> {
        ensure!(
            matches!(size, DEFAULT_SIZE | 65 | 129),
            "Terrain size must be 49, 65 or 129"
        );
        let mut values = vec![None; size * size];
        let mut blocks = GridBlocks {
            cache: &self.cache,
            loaded: HashMap::new(),
        };
        let mut available = 0;
        let (mut xr, mut yr) = (0.0_f64, 0.0_f64);
        let smooth = size != DEFAULT_SIZE;
        let [west, south, east, north] = bbox;
        let steps = (size - 1) as f64;
        // The original 49x49 API keeps its nearest-sample behaviour. Tiled
        // grids use longitude spacing so adjacent Mercator rows choose the
        // same DEM level even where the latitude spans differ.
        let target = if smooth {
            east - west
        } else {
            (east - west).max(north - south)
        } / steps;
        let coordinate = |start: f64, end: f64, i: usize| {
            if smooth && i == size - 1 {
                end
            } else {
                start + (end - start) * i as f64 / steps
            }
        };
        for (source, levels) in self.datasets.iter().enumerate() {
            if available == values.len() {
                break;
            }
            let lod = levels
                .iter()
                .rposition(|l| l.xr <= target * 1.5)
                .unwrap_or(0);
            let level = &levels[lod];
            if east < level.west || south > level.north {
                continue;
            }
            let xs: Vec<_> = (0..size)
                .map(|x| {
                    let p = (coordinate(west, east, x) - level.west) / level.xr;
                    Axis::at(p, level.width, level.cols, level.last_width, smooth)
                })
                .collect();
            if xs.iter().all(Option::is_none) {
                continue;
            }
            let before = available;
            let scale = if level.feet { 0.3048 } else { 1.0 };
            for (y, row) in values.chunks_mut(size).enumerate() {
                let p = (level.north - coordinate(north, south, y)) / level.yr;
                let Some(ys) = Axis::at(p, level.height, level.rows, level.last_height, smooth)
                else {
                    continue;
                };
                for (out, x) in row.iter_mut().zip(&xs) {
                    let Some(x) = x else { continue };
                    if out.is_some() {
                        continue;
                    }
                    let value = ys.sample(|(by, iy)| {
                        let h = if by == level.rows - 1 {
                            level.last_height
                        } else {
                            level.height
                        };
                        x.sample(|(bx, ix)| {
                            let w = if bx == level.cols - 1 {
                                level.last_width
                            } else {
                                level.width
                            };
                            let index = by * level.cols + bx;
                            let block =
                                blocks.get((source, lod, index), || decode(level, index, w, h))?;
                            Ok(block[iy * w + ix].map(f64::from))
                        })
                    })?;
                    if let Some(v) = value {
                        *out = Some((v * scale * 10.0).round() / 10.0);
                        available += 1;
                    }
                }
            }
            if available > before {
                xr = xr.max(level.xr);
                yr = yr.max(level.yr);
            }
        }
        let mut result = json!({
            "chart_id":chart_id, "bounds":bbox, "width":size, "height":size,
            "elevations_m":values, "available":available, "blocks":blocks.loaded.len(), "source":"chart_dem"
        });
        if smooth {
            // Approximate coarsest native spacing in each direction among
            // contributors. More output vertices do not imply finer survey data.
            let lat = ((north + south) / 2.0).to_radians();
            result["source_spacing_m"] = if available == 0 {
                Value::Null
            } else {
                json!([xr * 111320.0 * lat.cos(), yr * 111320.0])
            };
        }
        Ok(result)
    }
}
impl Level {
    fn decode(
        &self,
        chart: &Chart,
        index: usize,
        width: usize,
        height: usize,
    ) -> Result<Vec<Option<i16>>> {
        let b = &self.blocks[index];
        // Bases and bounds are read as signed one- or two-byte integers.
        if b.diff == 0 {
            return Ok(vec![
                if b.flags == 0 {
                    Some(b.base as i16)
                } else {
                    None
                };
                width * height
            ]);
        }
        ensure!(b.diff <= 32767, "Unsupported DEM sample range");
        let end = self
            .blocks
            .iter()
            .filter(|v| v.diff > 0 && v.offset > b.offset)
            .map(|v| self.data + v.offset)
            .min()
            .unwrap_or(self.end);
        let start = self.data + b.offset;
        ensure!(
            end > start && end - start <= 1024 * 1024 && end <= self.end,
            "Invalid compressed DEM block"
        );
        let data = chart.img.part(&self.part, start, end - start)?;
        let raw = jls::decode(&data, width, height, b.diff, self.factor)?;
        let shift = i32::from(b.flags & 1 != 0);
        let mut limit = if shift != 0 {
            b.diff as i32 - self.factor as i32
        } else {
            b.diff as i32 + 1
        };
        for i in 1..8 {
            if b.flags & (1 << i) != 0 {
                limit -= 1 + ((self.factor as i32) << shift);
            }
        }
        Ok(raw
            .into_iter()
            .map(|v| {
                if v as i32 >= limit {
                    None
                } else {
                    Some((v as i32 + b.base).clamp(self.min, self.max) as i16)
                }
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Three rows and columns of signed elevations in four blocks, with
    // shorter last rows and columns. No external chart or image files.
    fn level() -> Level {
        Level {
            part: Part {
                name: String::new(),
                size: 0,
                blocks: Arc::new(vec![]),
                header: 0,
            },
            west: 0.0,
            north: 2.0,
            xr: 1.0,
            yr: 1.0,
            feet: false,
            width: 2,
            height: 2,
            last_width: 1,
            last_height: 1,
            cols: 2,
            rows: 2,
            data: 0,
            end: 0,
            factor: 0,
            min: -12,
            max: 12,
            blocks: vec![],
        }
    }

    fn synthetic(datasets: Vec<Vec<Level>>) -> Terrain {
        Terrain {
            datasets,
            cache: Mutex::new(BlockCache::new()),
        }
    }

    fn plane(l: &Level, block: usize, w: usize, h: usize) -> Result<Vec<Option<i16>>> {
        let x = block % l.cols * l.width;
        let y = block / l.cols * l.height;
        Ok((0..w * h)
            .map(|i| Some(4 + 4 * (x + i % w) as i16 - 8 * (y + i / w) as i16))
            .collect())
    }

    const BOX: Bounds = [0.0, 0.0, 2.0, 2.0];

    #[test]
    fn nearest_sample_crosses_block_boundaries_without_gaps() {
        assert_eq!(sample_index(7.49, 8, 3, 3), Some((0, 7)));
        assert_eq!(sample_index(7.5, 8, 3, 3), Some((1, 0)));
        assert_eq!(sample_index(15.9, 8, 3, 3), Some((2, 0)));
        assert_eq!(sample_index(18.0, 8, 3, 3), Some((2, 2)));
        assert_eq!(sample_index(18.5, 8, 3, 3), None);
        assert_eq!(sample_index(-0.1, 8, 3, 3), None);
        assert_eq!(sample_index(8.0, 8, 1, 9), Some((0, 8)));
        assert!(Axis::at(2.1, 2, 2, 1, true).is_none());
        assert!(Axis::at(f64::NAN, 2, 2, 1, true).is_none());
    }

    #[test]
    fn grid_compatibility_and_bilinear_interpolation_across_four_blocks() {
        let t = synthetic(vec![vec![level()]]);
        let old = t.read_grid("a", BOX, 49, plane).unwrap();
        assert!(old.get("source_spacing_m").is_none());
        assert_eq!(old["elevations_m"][36 * 49 + 36], -4.0);
        for size in [65, 129] {
            let g = t
                .read_grid("a", BOX, size, |_, _, _, _| panic!("uncached"))
                .unwrap();
            assert_eq!(g["width"], size);
            assert_eq!(g["height"], size);
            assert_eq!(g["available"], size * size);
            assert_eq!(g["blocks"], 4);
            let i = (size - 1) * 3 / 4;
            assert_eq!(g["elevations_m"][i * size + i], -2.0);
            assert_eq!(g["elevations_m"][0], 4.0);
            assert_eq!(g["elevations_m"][size * size - 1], -4.0);
        }
        let feet = synthetic(vec![vec![Level {
            feet: true,
            ..level()
        }]]);
        let g = feet.read_grid("b", BOX, 65, plane).unwrap();
        assert_eq!(g["elevations_m"][48 * 65 + 48], -0.6);
        for size in [0, 1, 48, 64, 128, 130, usize::MAX] {
            assert!(t.read_grid("a", BOX, size, plane).is_err());
        }
    }

    #[test]
    fn missing_data_is_never_bridged_or_needed_at_zero_weight() {
        let t = synthetic(vec![vec![level()]]);
        let g = t
            .read_grid("a", BOX, 65, |l, b, w, h| {
                if b == 3 {
                    return Ok(vec![None]);
                }
                plane(l, b, w, h)
            })
            .unwrap();
        assert_eq!(g["available"], 65 * 65 - 32 * 32);
        assert!(g["elevations_m"][48 * 65 + 48].is_null());
        assert!(g["elevations_m"][64 * 65 + 64].is_null());
        assert_eq!(g["elevations_m"][32 * 65 + 32], 0.0);
        assert_eq!(g["elevations_m"][32 * 65 + 48], 2.0);
        let empty = t
            .read_grid("a", [10.0, 10.0, 11.0, 11.0], 129, plane)
            .unwrap();
        assert_eq!(empty["available"], 0);
        assert_eq!(empty["blocks"], 0);
        assert!(empty["source_spacing_m"].is_null());
    }

    #[test]
    fn adjacent_tiles_agree_at_every_shared_sample() {
        let t = synthetic(vec![vec![level()]]);
        let left = t.read_grid("a", [0.0, 0.0, 0.91, 2.0], 65, plane).unwrap();
        let right = t
            .read_grid("a", [0.91, 0.0, 1.82, 2.0], 129, plane)
            .unwrap();
        for j in 0..65 {
            assert_eq!(
                left["elevations_m"][j * 65 + 64],
                right["elevations_m"][2 * j * 129]
            );
        }
    }

    #[test]
    fn native_spacing_uses_contributors_and_cache_separates_levels() {
        let fine = Level {
            xr: 0.02,
            yr: 0.02,
            width: 64,
            height: 64,
            ..level()
        };
        let coarse = Level {
            xr: 0.04,
            yr: 0.04,
            width: 64,
            height: 64,
            ..level()
        };
        let t = synthetic(vec![vec![fine, coarse], vec![level()]]);
        let grid = |size| {
            t.read_grid("a", BOX, size, |l, _, w, h| {
                Ok(vec![Some((l.xr * 100.0).round() as i16); w * h])
            })
            .unwrap()
        };
        let g = grid(65);
        assert_eq!(g["elevations_m"][0], 4.0);
        assert_eq!(g["source_spacing_m"][1], 0.04 * 111320.0);
        let g = grid(129);
        assert_eq!(g["elevations_m"][0], 2.0);
        assert_eq!(g["elevations_m"][128], 100.0);
        assert_eq!(g["source_spacing_m"][1], 111320.0);
        let dx = g["source_spacing_m"][0].as_f64().unwrap();
        assert!((dx - 111320.0 * 1.0_f64.to_radians().cos()).abs() < 1e-6);
    }

    #[test]
    fn warm_blocks_count_against_request_and_memory_limits() {
        let mut cache = BlockCache::new();
        let big: Samples = vec![Some(-2); 512 * 512].into();
        for n in 0..20 {
            cache.insert((0, 0, n), big.clone());
        }
        assert!(cache.bytes <= CACHE_BYTES);
        assert!(cache.items.peek(&(0, 0, 0)).is_none());
        assert!(cache.items.peek(&(0, 0, 19)).is_some());
        for n in 0..CACHE_BLOCKS + 1 {
            cache.insert((0, 0, n), vec![None].into());
        }
        assert_eq!(cache.items.len(), CACHE_BLOCKS);
        assert_eq!(
            cache.bytes,
            CACHE_BLOCKS * std::mem::size_of::<Option<i16>>()
        );
        let cache = Mutex::new(cache);
        let mut request = GridBlocks {
            cache: &cache,
            loaded: HashMap::new(),
        };
        for n in 1..=MAX_REQUEST_BLOCKS {
            request.get((0, 0, n), || panic!("uncached")).unwrap();
        }
        assert!(request
            .get((0, 0, MAX_REQUEST_BLOCKS + 1), || panic!("uncached"))
            .is_err());
    }
}
