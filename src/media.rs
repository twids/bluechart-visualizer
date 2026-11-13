// SPDX-License-Identifier: GPL-3.0-only
//! Embedded harbour photographs. Images stay in the user-supplied IMG file.
use crate::{
    chart::Chart,
    format::*,
    img::{Part, ReadCache},
};
use anyhow::{ensure, Context, Result};
use serde::Serialize;
use std::{collections::BTreeMap, sync::Arc};

#[derive(Clone, Serialize)]
pub struct Photo {
    pub tile: String,
    pub image: u32,
    pub label: String,
    pub coordinates: [f64; 2],
    pub perspective: bool,
}
pub struct Source {
    part: Part,
    storage: usize,
    ranges: Vec<(usize, usize)>,
}
pub struct Media {
    pub photos: Vec<Photo>,
    sources: BTreeMap<String, Source>,
}

// Observed eight-byte photo rows contain explicit start/end offsets. The gap
// before the next photograph contains non-image metadata, not another JPEG.
fn ranges(table: &[u8], storage_size: usize) -> Result<Vec<(usize, usize)>> {
    ensure!(
        !table.is_empty() && table.len() % 8 == 0 && table.len() <= 800_000,
        "Invalid photo index"
    );
    let mut out = Vec::new();
    for (i, row) in table.chunks_exact(8).enumerate() {
        let full = uint(row, 0, 4)? as usize;
        let end = uint(row, 4, 4)? as usize;
        let next = if (i + 1) * 8 < table.len() {
            uint(table, (i + 1) * 8, 4)? as usize
        } else {
            storage_size
        };
        ensure!(
            full < end && end <= next && next <= storage_size,
            "Invalid photo range"
        );
        ensure!(end - full <= 8 * 1024 * 1024, "Photo exceeds size limit");
        out.push((full, end));
    }
    Ok(out)
}

fn thumbnail(data: &[u8]) -> Option<Vec<u8>> {
    let mut p = 2;
    while p + 4 <= data.len() && data[p] == 255 {
        let marker = data[p + 1];
        if marker == 0xda || marker == 0xd9 {
            break;
        }
        let size = u16::from_be_bytes([data[p + 2], data[p + 3]]) as usize;
        let end = p.checked_add(2 + size)?;
        if size < 2 || end > data.len() {
            return None;
        }
        let app = &data[p + 4..end];
        if marker == 0xe1 && app.starts_with(b"Exif\0\0") {
            if let Some(start) = app.windows(3).position(|b| b == [255, 216, 255]) {
                if let Some(stop) = app[start + 3..].windows(2).position(|b| b == [255, 217]) {
                    return Some(app[start..start + 3 + stop + 2].to_vec());
                }
            }
        }
        p = end;
    }
    None
}

fn reference(data: &[u8], start: usize) -> Result<Option<(u32, bool)>> {
    if uint(data, start, 1)? != 7 {
        return Ok(None);
    }
    let subtype = uint(data, start + 1, 1)?;
    if subtype & 31 != 13 || subtype & 128 == 0 {
        return Ok(None);
    }
    let mut p = start + 6 + if subtype & 32 != 0 { 3 } else { 0 };
    let flags = uint(data, p, 1)?;
    p += 1;
    let marker = flags >> 5;
    let len = if marker == 7 {
        var(data, &mut p)? as usize
    } else if marker >= 4 {
        marker as usize - 3
    } else {
        0
    };
    ensure!(len == 3 || len == 4, "Unsupported photo attributes");
    ensure!(p + len <= data.len(), "Truncated photo attributes");
    Ok(Some((uint(data, p, 3)?, len == 4)))
}

impl Media {
    fn load(chart: &Chart) -> Result<Self> {
        let mut sources = BTreeMap::new();
        let mut photos = BTreeMap::new();
        let mut labels = ReadCache::default();
        for tile in &chart.tiles {
            let Some(lbl) = &tile.lbl else { continue };
            let h = chart.img.header(lbl, 0x19a)?;
            if h.len() < 0x19a || uint(&h, 0x18c, 2)? != 8 || uint(&h, 0x188, 4)? == 0 {
                continue;
            }
            let storage = uint(&h, 0x192, 4)? as usize;
            let size = uint(&h, 0x196, 4)? as usize;
            ensure!(
                storage.checked_add(size).is_some_and(|n| n <= lbl.size),
                "Invalid photo storage"
            );
            let index_size = uint(&h, 0x188, 4)? as usize;
            ensure!(index_size <= 800_000, "Photo index exceeds limit");
            let table = chart
                .img
                .part(lbl, uint(&h, 0x184, 4)? as usize, index_size)?;
            let image_ranges = ranges(&table, size)?;
            let bits = tile
                .levels
                .iter()
                .filter(|l| !l.inherited && l.count > 0)
                .map(|l| l.bits)
                .max()
                .context("Missing photo map level")?;
            for sub in chart.subs(tile)?.iter().filter(|s| s.bits == bits) {
                let (off, len) = sub.ext[2];
                if len == 0 {
                    continue;
                }
                let data = chart.img.part(&tile.rgn, off, len)?;
                let mut p = 0;
                while p < data.len() {
                    let start = p;
                    let f = decode(&data, &mut p, sub, "point", true, tile.configs[2])?;
                    if let Some((image, perspective)) = reference(&data, start)? {
                        ensure!(
                            (image as usize) < image_ranges.len(),
                            "Photo reference outside image table"
                        );
                        let label = chart.label(tile, f.label_ref, &f.label_mode, &mut labels)?;
                        photos.insert(
                            (tile.id.clone(), image),
                            Photo {
                                tile: tile.id.clone(),
                                image,
                                label,
                                coordinates: f.coords[0],
                                perspective,
                            },
                        );
                    }
                }
            }
            sources.insert(
                tile.id.clone(),
                Source {
                    part: lbl.clone(),
                    storage,
                    ranges: image_ranges,
                },
            );
        }
        Ok(Self {
            photos: photos.into_values().collect(),
            sources,
        })
    }
    pub fn get(chart: &Chart) -> Result<Arc<Self>> {
        let mut cached = chart.media.lock().unwrap();
        if let Some(media) = cached.as_ref() {
            return Ok(media.clone());
        }
        let media = Arc::new(Self::load(chart)?);
        *cached = Some(media.clone());
        Ok(media)
    }
    pub fn image(&self, chart: &Chart, tile: &str, image: usize, small: bool) -> Result<Vec<u8>> {
        let source = self.sources.get(tile).context("Unknown photo source")?;
        // Only geographically indexed photographs can be requested.
        ensure!(
            self.photos
                .iter()
                .any(|p| p.tile == tile && p.image as usize == image),
            "Unknown photograph"
        );
        let &(start, end) = source.ranges.get(image).context("Unknown photograph")?;
        let bytes = chart
            .img
            .part(&source.part, source.storage + start, end - start)?;
        ensure!(
            bytes.starts_with(&[255, 216, 255]) && bytes.ends_with(&[255, 217]),
            "Invalid JPEG photograph"
        );
        if small {
            if let Some(thumb) = thumbnail(&bytes) {
                return Ok(thumb);
            }
        }
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn image_bounds_and_metadata_gaps() {
        let table: Vec<u8> = [0u32, 20, 30, 60]
            .into_iter()
            .flat_map(u32::to_le_bytes)
            .collect();
        assert_eq!(ranges(&table, 80).unwrap(), vec![(0, 20), (30, 60)]);
        assert!(ranges(&table, 59).is_err());
        assert!(ranges(&table[..7], 80).is_err());
        let bad: Vec<u8> = [10u32, 5].into_iter().flat_map(u32::to_le_bytes).collect();
        assert!(ranges(&bad, 80).is_err());
        let jpeg = [
            255, 216, 255, 0xe1, 0, 14, b'E', b'x', b'i', b'f', 0, 0, 255, 216, 255, 0, 255, 217,
            255, 217,
        ];
        assert_eq!(thumbnail(&jpeg), Some(vec![255, 216, 255, 0, 255, 217]));
        assert!(thumbnail(&jpeg[..12]).is_none());
    }
    #[test]
    fn photo_class_reference() {
        let d = [7, 0xad, 0, 0, 0, 0, 1, 0, 0, 0xe2, 9, 3, 2, 1, 7];
        assert_eq!(reference(&d, 0).unwrap(), Some((0x010203, true)));
        assert!(reference(&d[..13], 0).is_err());
        assert_eq!(reference(&[1, 0, 0, 0, 0, 0], 0).unwrap(), None);
    }
}
