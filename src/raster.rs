// SPDX-License-Identifier: GPL-3.0-only
//! Georeferenced aerial images in P tiles. Only the index is cached. The
//! original JPEG stays in the chart until that specific image is requested.
//! See GPXSee's IMG rgnfile.cpp, lblfile.cpp and raster.h for the class layout.
use crate::{
    chart::{Chart, Tile},
    format::{contains, decode, intersects, sint, uint, var, Bounds, Feature, Sub, UNIT},
    img::Part,
};
use anyhow::{ensure, Context, Result};
use serde::Serialize;
use std::{collections::BTreeMap, ops::Range, sync::Arc};

const HEADER: usize = 0x19a;
const MAX_IMAGES: usize = 32_768;
const MAX_JPEG: usize = 2 * 1024 * 1024;
const MAX_VIEW: usize = 96;
const FIRST_LEVEL: u8 = 18;
const BASE_LEVEL: u8 = 21;
const LAST_LEVEL: u8 = 24;
const LEVEL_COUNT: usize = (LAST_LEVEL - FIRST_LEVEL + 1) as usize;

#[derive(Serialize)]
pub struct Raster {
    tile: String,
    image: u32,
    bits: u8,
    bbox: Bounds,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    clip: Vec<[f64; 2]>,
    #[serde(skip)]
    bytes: Range<usize>,
}

impl Raster {
    fn visible(&self, view: Bounds) -> bool {
        if !intersects(self.bbox, view) {
            return false;
        }
        // Avoid fetching the image when the entire clip lies beyond one
        // side of this view, even though the uncropped JPEG extends into it.
        self.clip.is_empty()
            || (0..2).all(|axis| {
                self.clip.iter().any(|p| p[axis] >= view[axis])
                    && self.clip.iter().any(|p| p[axis] <= view[axis + 2])
            })
    }
}

struct Source {
    part: Part,
    images: BTreeMap<usize, Raster>,
}

pub struct Rasters {
    revision: String,
    sources: BTreeMap<String, Source>,
    partial: bool,
}

#[derive(Serialize)]
pub struct RasterView<'a> {
    pub total: usize,
    pub in_view: usize,
    pub truncated: bool,
    pub partial: bool,
    pub effective_bits: u8,
    pub rasters: Vec<&'a Raster>,
}

struct Layout {
    table: Range<usize>,
    storage: Range<usize>,
}

// Offsets are relative to the containing subfile (GMP for embedded LBL).
// Eight-byte rows belong to the separate harbour photography decoder.
fn layout(h: &[u8], header: usize, size: usize) -> Result<Option<Layout>> {
    if h.len() < HEADER
        || uint(h, 0, 2)? < HEADER as u32
        || uint(h, 0x18c, 2)? != 4
        || uint(h, 0x18e, 4)? != 0
        || uint(h, 0x188, 4)? == 0
    {
        return Ok(None);
    }
    ensure!(
        &h[2..12] == b"GARMIN LBL" && h[13] & 128 == 0,
        "Unsupported raster LBL"
    );
    let table = uint(h, 0x184, 4)? as usize;
    let len = uint(h, 0x188, 4)? as usize;
    let storage = uint(h, 0x192, 4)? as usize;
    let bytes = uint(h, 0x196, 4)? as usize;
    let end = storage
        .checked_add(bytes)
        .context("Raster storage overflow")?;
    let header_len = uint(h, 0, 2)? as usize;
    ensure!(
        header.checked_add(header_len).is_some_and(|n| n <= table)
            && len % 4 == 0
            && len / 4 <= MAX_IMAGES
            && table.checked_add(len).is_some_and(|n| n <= storage)
            && bytes > 0
            && end <= size,
        "Invalid raster table or storage"
    );
    Ok(Some(Layout {
        table: table..table + len,
        storage: storage..end,
    }))
}

fn ranges(table: &[u8], storage: Range<usize>) -> Result<Vec<Range<usize>>> {
    ensure!(
        !table.is_empty() && table.len() % 4 == 0 && table.len() / 4 <= MAX_IMAGES,
        "Invalid raster index"
    );
    let mut spans = Vec::with_capacity(table.len() / 4);
    let mut start = uint(table, 0, 4)? as usize;
    ensure!(start == 0, "Invalid first raster offset");
    for pos in (4..=table.len()).step_by(4) {
        let end = if pos == table.len() {
            storage.len()
        } else {
            uint(table, pos, 4)? as usize
        };
        ensure!(
            end <= storage.len() && start < end && end - start <= MAX_JPEG,
            "Invalid raster range"
        );
        spans.push(storage.start + start..storage.start + end);
        start = end;
    }
    Ok(spans)
}

// A 0x10613 record can also occur without georeferencing (subtype 0x33).
// Only 0xb3 has the observed label + class payload. Never use 0x10615
// polygons to reposition a shared lower-resolution image.
fn reference(record: &[u8], spans: &[Range<usize>]) -> Result<(usize, Bounds)> {
    ensure!(record.starts_with(&[6, 0xb3]), "Unsupported raster class");
    let mut pos = 6;
    let len = var(record, &mut pos)? as usize;
    pos = pos.checked_add(len + 3).context("Raster label overflow")?;
    ensure!(uint(record, pos, 1)? == 0xe0, "Unknown raster flags");
    pos += 1;
    let attr_len = var(record, &mut pos)? as usize;
    ensure!(
        !spans.is_empty() && spans.len() <= MAX_IMAGES,
        "Invalid raster count"
    );
    let width = if spans.len() <= 256 { 1 } else { 2 };
    ensure!(
        attr_len == width + 20 && pos + attr_len == record.len(),
        "Invalid raster attributes"
    );
    let image = uint(record, pos, width)? as usize;
    let bytes = spans.get(image).context("Unindexed raster image")?;
    pos += width;
    ensure!(
        uint(record, pos + 16, 4)? as usize == bytes.len(),
        "Raster length does not match index"
    );
    // Signed 32-bit semicircles in N,E,S,W order, not the 24-bit RGN grid.
    let coord =
        |i: usize| -> Result<f64> { Ok(sint(record, pos + i * 4, 4)? as f64 * (UNIT / 256.0)) };
    let bbox = [coord(3)?, coord(2)?, coord(1)?, coord(0)?];
    ensure!(
        bbox[0] < bbox[2] && bbox[1] < bbox[3] && bbox[1] >= -90.0 && bbox[3] <= 90.0,
        "Invalid raster bounds"
    );
    Ok((image, bbox))
}

// The RGN polygon is rounded to the subdivision grid. A clipped edge may
// differ from the image extent. Clipping must never stretch the whole JPEG
// into the smaller polygon. A collapsed ring has no drawable footprint.
fn footprint(f: Feature, bbox: Bounds, sub: &Sub) -> Result<Option<Vec<[f64; 2]>>> {
    let unit = UNIT * (1u32 << sub.shift) as f64;
    let padded = [
        bbox[0] - unit,
        bbox[1] - unit,
        bbox[2] + unit,
        bbox[3] + unit,
    ];
    let matches = f
        .bbox
        .iter()
        .zip(bbox)
        .filter(|(a, b)| (**a - b).abs() <= unit)
        .count();
    ensure!(
        f.typ == 0x10613
            && (3..=64).contains(&f.coords.len())
            && intersects(sub.bbox, bbox)
            && contains(padded, f.bbox)
            && matches >= 3
            && bbox[2] - bbox[0] <= sub.bbox[2] - sub.bbox[0] + unit
            && bbox[3] - bbox[1] <= sub.bbox[3] - sub.bbox[1] + unit,
        "Raster extent disagrees with polygon"
    );
    let [x, y, east, north] = f.bbox;
    let area = f
        .coords
        .iter()
        .zip(f.coords.iter().cycle().skip(1))
        .map(|(a, b)| (a[0] - x) * (b[1] - y) - (b[0] - x) * (a[1] - y))
        .sum::<f64>()
        .abs();
    if area == 0.0 {
        return Ok(None);
    }
    let rectangle = 2.0 * (east - x) * (north - y);
    ensure!(area <= rectangle, "Invalid raster polygon");
    Ok(Some(if matches == 4 && area == rectangle {
        Vec::new()
    } else {
        f.coords
    }))
}

// Shared across every candidate tile of one chart, including failed parses.
struct Budget {
    rows: usize,
    subdivisions: usize,
    tre_bytes: usize,
    polygon_bytes: usize,
}

fn load_source(chart: &Chart, tile: &Tile, budget: &mut Budget) -> Result<Option<Source>> {
    let Some(part) = &tile.lbl else {
        return Ok(None);
    };
    let h = chart.img.header(part, HEADER)?;
    let Some(layout) = layout(&h, part.header, part.size)? else {
        return Ok(None);
    };
    ensure!(
        tile.rh.get(13).is_some_and(|flags| flags & 128 == 0)
            && tile.configs[0].global == 0
            && tile.levels.len() <= 32,
        "Unsupported raster subdivisions"
    );
    budget.subdivisions = budget
        .subdivisions
        .checked_sub(tile.levels.iter().map(|l| l.count).sum())
        .context("Raster subdivision count exceeds limit")?;
    for at in [0x2d, 0x80] {
        budget.tre_bytes = budget
            .tre_bytes
            .checked_sub(uint(&tile.h, at, 4)? as usize)
            .context("Raster subdivision tables exceed limit")?;
    }
    budget.rows = budget
        .rows
        .checked_sub(layout.table.len() / 4)
        .context("Raster index exceeds limit")?;
    let table = chart
        .img
        .part(part, layout.table.start, layout.table.len())?;
    let spans = ranges(&table, layout.storage)?;
    let mut seen = vec![false; spans.len()];
    let mut images = BTreeMap::new();
    for sub in chart.subs(tile)?.iter().filter(|s| {
        (FIRST_LEVEL..=LAST_LEVEL).contains(&s.bits)
            && tile
                .levels
                .iter()
                .any(|l| !l.inherited && l.bits == s.bits && l.count > 0)
    }) {
        let (off, len) = sub.ext[0];
        if len == 0 {
            continue;
        }
        budget.polygon_bytes = budget
            .polygon_bytes
            .checked_sub(len)
            .context("Raster polygons exceed limit")?;
        let data = chart.img.part(&tile.rgn, off, len)?;
        let mut p = 0;
        while p < data.len() {
            let start = p;
            // Bound coordinate expansion before using the shared vector decoder.
            let mut size_at = p + 6;
            ensure!(
                var(&data, &mut size_at)? <= 1024,
                "Oversized raster polygon"
            );
            let f = decode(&data, &mut p, sub, "polygon", true, tile.configs[0])?;
            let record = &data[start..p];
            if !record.starts_with(&[6, 0xb3]) {
                continue;
            }
            let (image, bbox) = reference(record, &spans)?;
            ensure!(!seen[image], "Conflicting raster references");
            seen[image] = true;
            let Some(clip) = footprint(f, bbox, sub)? else {
                continue;
            };
            images.insert(
                image,
                Raster {
                    tile: tile.id.clone(),
                    image: image as u32,
                    bits: sub.bits,
                    bbox,
                    clip,
                    bytes: spans[image].clone(),
                },
            );
        }
    }
    Ok(Some(Source {
        part: part.clone(),
        images,
    }))
}

// Accept the observed single-scan baseline JPEG envelope. Reject extra
// images, trailers, thumbnails, arbitrary APP metadata and oversized frames.
// Pixel decoding is left to the client and may still fail for damaged scans.
fn valid_jpeg(data: &[u8]) -> bool {
    if data.len() > MAX_JPEG || !data.starts_with(&[0xff, 0xd8]) || !data.ends_with(&[0xff, 0xd9]) {
        return false;
    }
    let mut p = 2;
    let mut frame = false;
    let mut quant = false;
    let mut huffman = [false; 2];
    while p + 4 <= data.len() && data[p] == 0xff {
        let marker = data[p + 1];
        let size = u16::from_be_bytes([data[p + 2], data[p + 3]]) as usize;
        if size < 2 || p + 2 + size > data.len() {
            return false;
        }
        let segment = &data[p + 4..p + 2 + size];
        match marker {
            0xe0 if p == 2
                && size == 16
                && segment.starts_with(b"JFIF\0")
                && segment.ends_with(&[0, 0]) => {}
            0xdb if size == 67 && segment[0] <= 3 => quant = true,
            0xc4 if (20..=275).contains(&size) && segment[0] & !0x13 == 0 => {
                let symbols: usize = segment[1..17].iter().map(|&n| n as usize).sum();
                if size != 19 + symbols {
                    return false;
                }
                huffman[(segment[0] >> 4) as usize] = true;
            }
            0xc0 if !frame && size == 17 && segment[0] == 8 && segment[5] == 3 => {
                let height = u16::from_be_bytes([segment[1], segment[2]]);
                let width = u16::from_be_bytes([segment[3], segment[4]]);
                if !(1..=1024).contains(&width) || !(1..=1024).contains(&height) {
                    return false;
                }
                frame = true;
            }
            0xda if frame && quant && huffman == [true, true] && size == 12 && segment[0] == 3 => {
                let from = p + 2 + size;
                let end = data.len() - 2;
                if from >= end {
                    return false;
                }
                let scan = &data[from..end];
                // In the supported format FF bytes are escaped as FF 00.
                return scan.last() != Some(&0xff)
                    && scan.windows(2).all(|pair| pair[0] != 0xff || pair[1] == 0);
            }
            _ => return false,
        }
        p += 2 + size;
    }
    false
}

impl Rasters {
    fn load(chart: &Chart) -> Self {
        let mut sources = BTreeMap::new();
        let mut partial = false;
        let mut budget = Budget {
            rows: MAX_IMAGES,
            subdivisions: 8192,
            tre_bytes: 2 * 1024 * 1024,
            polygon_bytes: 8 * 1024 * 1024,
        };
        for (i, tile) in chart
            .tiles
            .iter()
            .filter(|t| t.id.starts_with('P'))
            .enumerate()
        {
            if i >= 32 {
                partial = true;
                break;
            }
            match load_source(chart, tile, &mut budget) {
                Ok(Some(source)) => {
                    sources.insert(tile.id.clone(), source);
                }
                Ok(None) => {}
                Err(_) => partial = true,
            }
        }
        Self {
            revision: chart.revision.clone(),
            sources,
            partial,
        }
    }

    pub fn get(chart: &Chart) -> Result<Arc<Self>> {
        let mut cache = chart
            .rasters
            .lock()
            .map_err(|_| anyhow::anyhow!("Raster cache unavailable"))?;
        Ok(cache
            .get_or_insert_with(|| Arc::new(Self::load(chart)))
            .clone())
    }

    pub fn view(&self, bbox: Bounds, bits: u8) -> RasterView<'_> {
        let requested = bits.clamp(FIRST_LEVEL, LAST_LEVEL);
        let total = self.sources.values().map(|s| s.images.len()).sum();
        let mut counts = [0; LEVEL_COUNT];
        let mut levels: [Vec<&Raster>; LEVEL_COUNT] = std::array::from_fn(|_| Vec::new());
        let index = |bits: u8| (bits - FIRST_LEVEL) as usize;
        for image in self.sources.values().flat_map(|s| s.images.values()) {
            if image.bits > requested || !image.visible(bbox) {
                continue;
            }
            let i = index(image.bits);
            counts[i] += 1;
            if levels[i].len() < MAX_VIEW {
                levels[i].push(image);
            }
        }
        // Through level 21 the source provides a mosaic. At finer levels
        // only some areas get new images. Keep level 21 underneath them.
        let mut effective_bits = requested;
        let mut in_view = 0;
        for level in (FIRST_LEVEL..=requested).rev() {
            if counts[index(level)] == 0 {
                continue;
            }
            effective_bits = level;
            in_view = counts[index(level)];
            if level > BASE_LEVEL {
                in_view += counts[index(BASE_LEVEL)];
            }
            if in_view <= MAX_VIEW {
                break;
            }
        }
        let mut rasters = std::mem::take(&mut levels[index(effective_bits.min(BASE_LEVEL))]);
        if effective_bits > BASE_LEVEL {
            rasters.extend(
                levels[index(effective_bits)]
                    .iter()
                    .take(MAX_VIEW - rasters.len()),
            );
        }
        RasterView {
            total,
            in_view,
            truncated: in_view > MAX_VIEW,
            partial: self.partial,
            effective_bits,
            rasters,
        }
    }

    pub fn image(&self, chart: &Chart, tile: &str, image: usize) -> Result<Vec<u8>> {
        ensure!(chart.revision == self.revision, "Raster chart changed");
        let source = self.sources.get(tile).context("Unknown raster source")?;
        let span = &source
            .images
            .get(&image)
            .context("Unknown raster image")?
            .bytes;
        let data = chart.img.part(&source.part, span.start, span.len())?;
        ensure!(valid_jpeg(&data), "Unsupported raster JPEG");
        Ok(data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::format::Config;

    #[test]
    fn lbl_index_is_bounded_and_distinct_from_photos() {
        let mut h = vec![0; HEADER];
        h[..2].copy_from_slice(&(HEADER as u16).to_le_bytes());
        h[2..12].copy_from_slice(b"GARMIN LBL");
        h[0x184..0x188].copy_from_slice(&500u32.to_le_bytes());
        h[0x188] = 8;
        h[0x18c] = 4;
        h[0x192..0x196].copy_from_slice(&600u32.to_le_bytes());
        h[0x196] = 180;
        let valid = layout(&h, 50, 780).unwrap().unwrap();
        assert_eq!(valid.table, 500..508);
        assert_eq!(valid.storage, 600..780);
        assert!(layout(&h, 50, 779).is_err());
        assert!(layout(&h, 100, 780).is_err());
        assert!(layout(&h[..HEADER - 1], 0, 780).unwrap().is_none());
        h[0x18c] = 8;
        assert!(layout(&h, 0, 780).unwrap().is_none());
        h[0x18c] = 4;
        h[0x18e] = 1;
        assert!(layout(&h, 0, 780).unwrap().is_none());
        h[0x18e] = 0;
        h[13] = 128;
        assert!(layout(&h, 0, 780).is_err());
        let table = [0, 0, 0, 0, 80, 0, 0, 0];
        assert_eq!(ranges(&table, valid.storage).unwrap(), [600..680, 680..780]);
        assert!(ranges(&table, 0..80).is_err());
        assert!(ranges(&table[..7], 0..180).is_err());
        assert!(ranges(&[0; 8], 0..180).is_err());
        assert!(ranges(&[0; 4], 0..MAX_JPEG + 1).is_err());
    }

    // Synthetic extended polygon, a 16 by 8 grid-unit rectangle. The last
    // three encoded deltas are (+16,0), (0,+8) and (-16,0).
    fn polygon() -> (Vec<u8>, Sub) {
        let mut data = vec![6, 0xb3, 0, 0, 0, 0, 13, 0x23];
        let deltas = (16u64 << 3) | (8u64 << 20) | (48u64 << 25);
        data.extend_from_slice(&deltas.to_le_bytes()[..5]);
        data.extend([0, 0, 0, 0xe0, 43, 1]);
        for value in [8i32 * 256, 16 * 256, 0, 0, 100] {
            data.extend(value.to_le_bytes());
        }
        let sub = Sub {
            index: 0,
            bits: 24,
            shift: 0,
            cx: 0,
            cy: 0,
            flags: 0,
            start: 0,
            end: 0,
            bbox: [-1.0, -1.0, 1.0, 1.0],
            ext: [(0, 0); 3],
        };
        (data, sub)
    }

    #[test]
    fn class_payload_must_agree_with_index_and_polygon() {
        let (data, sub) = polygon();
        let spans = [600..680, 680..780];
        let mut pos = 0;
        let f = decode(&data, &mut pos, &sub, "polygon", true, Config::default()).unwrap();
        assert_eq!(pos, data.len());
        let (id, bbox) = reference(&data, &spans).unwrap();
        assert_eq!(id, 1);
        assert_eq!(bbox, [0.0, 0.0, 16.0 * UNIT, 8.0 * UNIT]);
        assert_eq!(f.bbox, bbox);
        assert!(footprint(f.clone(), bbox, &sub)
            .unwrap()
            .unwrap()
            .is_empty());
        let clipped = [bbox[0] - 4.0 * UNIT, bbox[1], bbox[2], bbox[3]];
        assert_eq!(
            footprint(f.clone(), clipped, &sub).unwrap().unwrap(),
            f.coords
        );
        let wrong = [0.0, 0.0, 8.0 * UNIT, 4.0 * UNIT];
        assert!(footprint(f.clone(), wrong, &sub).is_err());
        let mut flat = f;
        for point in &mut flat.coords {
            point[1] = 0.0;
        }
        flat.bbox[3] = 0.0;
        assert!(footprint(flat, bbox, &sub).unwrap().is_none());
        for length in 0..data.len() {
            assert!(reference(&data[..length], &spans).is_err());
        }
        for (at, value) in [(0, 7), (1, 0x33), (1, 0xb5), (16, 0x80), (17, 45), (18, 2)] {
            let mut bad = data.clone();
            bad[at] = value;
            assert!(reference(&bad, &spans).is_err());
        }
        assert!(reference(&data, &[600..680, 680..781]).is_err());
        let mut wide = data;
        wide[17] = 45;
        wide.insert(19, 1);
        wide[24..28].copy_from_slice(&0i32.to_le_bytes());
        wide[32..36].copy_from_slice(&(-4096i32).to_le_bytes());
        let (id, bbox) = reference(&wide, &vec![0..100; 258]).unwrap();
        assert_eq!(id, 257);
        assert_eq!(bbox, [-16.0 * UNIT, 0.0, 0.0, 8.0 * UNIT]);
    }

    #[test]
    fn view_prefers_coarse_then_fine_and_bounds_the_response() {
        let mut source = Source {
            part: Part {
                name: "PTEST".into(),
                size: 0,
                blocks: Arc::new(Vec::new()),
                header: 0,
            },
            images: BTreeMap::new(),
        };
        let bbox = [0.0, 0.0, 1.0, 1.0];
        for (id, bits) in [24, 21, 22, 18].into_iter().enumerate() {
            source.images.insert(
                id,
                Raster {
                    tile: "PTEST".into(),
                    image: id as u32,
                    bits,
                    bbox,
                    clip: vec![],
                    bytes: 42..84,
                },
            );
        }
        let mut index = Rasters {
            revision: "synthetic".into(),
            sources: BTreeMap::from([("PTEST".into(), source)]),
            partial: false,
        };
        let view = index.view(bbox, 24);
        assert_eq!(view.total, 4);
        assert_eq!(view.in_view, 2);
        assert_eq!(
            view.rasters.iter().map(|r| r.bits).collect::<Vec<_>>(),
            [21, 24]
        );
        let json = serde_json::to_value(view).unwrap();
        assert!(json["rasters"][0].get("bytes").is_none());
        assert!(json["rasters"][0].get("clip").is_none());
        assert_eq!(index.view(bbox, 11).effective_bits, 18);
        assert_eq!(index.view([2.0, 2.0, 3.0, 3.0], 24).in_view, 0);
        index
            .sources
            .get_mut("PTEST")
            .unwrap()
            .images
            .get_mut(&0)
            .unwrap()
            .clip = vec![[0.0, 0.0], [0.5, 0.0], [0.5, 1.0], [0.0, 1.0]];
        let cropped = index.view([0.75, 0.25, 1.0, 0.75], 24);
        assert_eq!(cropped.effective_bits, 22);
        assert!(cropped.rasters.iter().all(|r| r.image != 0));
        for bits in [24, 18] {
            let source = index.sources.get_mut("PTEST").unwrap();
            for _ in 0..MAX_VIEW {
                let id = source.images.len();
                source.images.insert(
                    id,
                    Raster {
                        tile: "PTEST".into(),
                        image: id as u32,
                        bits,
                        bbox,
                        clip: vec![],
                        bytes: 0..100,
                    },
                );
            }
        }
        assert_eq!(index.view(bbox, 24).effective_bits, 22);
        let capped = index.view(bbox, 18);
        assert!(capped.truncated);
        assert_eq!(capped.rasters.len(), MAX_VIEW);
    }

    #[test]
    fn jpeg_rejects_embedded_images_oversize_and_truncation() {
        // Tiny synthetic single-scan image. No external files or chart bytes.
        let mut data = vec![0xff, 0xd8, 0xff, 0xdb, 0, 67, 0];
        data.extend([1; 64]);
        let frame = data.len();
        data.extend([
            0xff, 0xc0, 0, 17, 8, 0, 1, 0, 1, 3, 1, 17, 0, 2, 17, 0, 3, 17, 0,
        ]);
        for table in [0, 16] {
            data.extend([0xff, 0xc4, 0, 20, table, 1]);
            data.extend([0; 16]);
        }
        data.extend([
            0xff, 0xda, 0, 12, 3, 1, 0, 2, 0, 3, 0, 0, 63, 0, 3, 0xff, 0xd9,
        ]);
        assert!(valid_jpeg(&data));
        for length in 0..data.len() {
            assert!(!valid_jpeg(&data[..length]));
        }
        assert!(!valid_jpeg(&data.repeat(2)));
        let mut exif = data.clone();
        exif.splice(2..2, [0xff, 0xe1, 0, 4, 0, 0]);
        assert!(!valid_jpeg(&exif));
        let mut malformed = data.clone();
        malformed[frame + 19 + 5] = 2;
        assert!(!valid_jpeg(&malformed));
        data[frame + 5] = 255;
        assert!(!valid_jpeg(&data));
    }
}
