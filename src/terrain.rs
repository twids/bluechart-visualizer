// SPDX-License-Identifier: GPL-3.0-only
// DEM layout and missing-value handling follow GPXSee; see THIRD_PARTY.md.
use crate::{chart::Chart, format::*, img::Part, jls};
use anyhow::{ensure, Result};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Arc};
const UNIT32: f64 = 360.0 / 4294967296.0;
// Round in the full grid before choosing a block, so samples close to a
// block boundary belong to the adjacent block instead of becoming gaps.
fn sample_index(
    position: f64,
    block_size: usize,
    blocks: usize,
    last_size: usize,
) -> Option<(usize, usize)> {
    if !position.is_finite() || position < 0.0 {
        return None;
    }
    let index = position.round() as usize;
    let total = (blocks - 1) * block_size + last_size;
    (index < total).then_some((index / block_size, index % block_size))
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
        Ok(Self { datasets })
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
        let width = 49;
        let height = 49;
        let mut values = vec![None; height * width];
        let target = ((bbox[2] - bbox[0]) / (width - 1) as f64)
            .max((bbox[3] - bbox[1]) / (height - 1) as f64);
        let levels: Vec<_> = self
            .datasets
            .iter()
            .map(|d| {
                d.iter()
                    .rev()
                    .find(|l| l.xr <= target * 1.5)
                    .unwrap_or(&d[0])
            })
            .collect();
        let mut decoded = HashMap::<(usize, usize), Vec<Option<f64>>>::new();
        for y in 0..height {
            for x in 0..width {
                let lon = bbox[0] + (bbox[2] - bbox[0]) * x as f64 / (width - 1) as f64;
                let lat = bbox[3] - (bbox[3] - bbox[1]) * y as f64 / (height - 1) as f64;
                for (source, level) in levels.iter().enumerate() {
                    if lon < level.west || lat > level.north {
                        continue;
                    }
                    let px = (lon - level.west) / level.xr;
                    let py = (level.north - lat) / level.yr;
                    let Some((col, ix)) =
                        sample_index(px, level.width, level.cols, level.last_width)
                    else {
                        continue;
                    };
                    let Some((row, iy)) =
                        sample_index(py, level.height, level.rows, level.last_height)
                    else {
                        continue;
                    };
                    let w = if col == level.cols - 1 {
                        level.last_width
                    } else {
                        level.width
                    };
                    let h = if row == level.rows - 1 {
                        level.last_height
                    } else {
                        level.height
                    };
                    let index = row * level.cols + col;
                    let key = (source, index);
                    if !decoded.contains_key(&key) {
                        ensure!(
                            decoded.len() < 64,
                            "Terrain request covers too many blocks; zoom in"
                        );
                        decoded.insert(key, level.decode(chart, index, w, h)?);
                    }
                    if let Some(v) = decoded[&key][iy * w + ix] {
                        values[y * width + x] = Some((v * 10.0).round() / 10.0);
                        break;
                    }
                }
            }
        }
        let available = values.iter().filter(|v| v.is_some()).count();
        Ok(
            json!({"chart_id":chart.id,"bounds":bbox,"width":width,"height":height,"elevations_m":values,"available":available,"blocks":decoded.len(),"source":"chart_dem"}),
        )
    }
}
impl Level {
    fn decode(
        &self,
        chart: &Chart,
        index: usize,
        width: usize,
        height: usize,
    ) -> Result<Vec<Option<f64>>> {
        let b = &self.blocks[index];
        let meters = |v: i32| {
            if self.feet {
                v as f64 * 0.3048
            } else {
                v as f64
            }
        };
        if b.diff == 0 {
            return Ok(vec![
                if b.flags == 0 {
                    Some(meters(b.base))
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
                    Some(meters((v as i32 + b.base).clamp(self.min, self.max)))
                }
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::sample_index;

    #[test]
    fn nearest_sample_crosses_block_boundaries_without_gaps() {
        assert_eq!(sample_index(7.49, 8, 3, 3), Some((0, 7)));
        assert_eq!(sample_index(7.5, 8, 3, 3), Some((1, 0)));
        assert_eq!(sample_index(15.9, 8, 3, 3), Some((2, 0)));
        assert_eq!(sample_index(18.0, 8, 3, 3), Some((2, 2)));
        assert_eq!(sample_index(18.5, 8, 3, 3), None);
        assert_eq!(sample_index(-0.1, 8, 3, 3), None);
    }
}
