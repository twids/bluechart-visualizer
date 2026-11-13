// SPDX-License-Identifier: GPL-3.0-only
// Garmin Huffman table layout adapted from GPXSee (huffmantable.cpp); see THIRD_PARTY.md.
use crate::format::{uint, var};
use anyhow::{bail, ensure, Result};

pub fn decode_text(table: &[u8], data: &[u8], length: usize) -> Result<Vec<u8>> {
    ensure!(
        table.len() >= 5 && length <= 4096,
        "Invalid text table or length"
    );
    let acl = (table[0] & 15) as usize;
    let huffman = table[0] & 16 != 0;
    let bits = table[1] as usize;
    let count = table[2] as usize;
    let symbol_bits = table[3] as usize;
    ensure!(
        acl <= 12 && (1..=24).contains(&bits) && symbol_bits == 8 && count > 0,
        "Unsupported text table"
    );
    let index_bytes = [4, 1, 2, 1, 3, 1, 2, 1][(table[4] & 7) as usize];
    let key_bytes = (bits + 7) / 8;
    let stride = key_bytes + 1 + index_bytes;
    let start = 4 + index_bytes;
    let lookup = start + count * stride;
    let symbols = lookup + (1usize << acl) * 2;
    ensure!(symbols <= table.len(), "Truncated text table");
    let mut pos = 0usize;
    let mut result = Vec::with_capacity(length);
    for _ in 0..length {
        ensure!(pos < data.len() * 8, "Truncated compressed text");
        let mut value = 0u32;
        for j in 0..32 {
            let b = pos + j;
            value = (value << 1)
                | if b < data.len() * 8 {
                    ((data[b / 8] >> (7 - b % 8)) & 1) as u32
                } else {
                    0
                };
        }
        let (symbol, used) =
            if acl > 0 && table[lookup + ((value >> (32 - acl)) as usize) * 2] & 1 != 0 {
                let at = lookup + ((value >> (32 - acl)) as usize) * 2;
                (table[at + 1], (table[at] >> 1) as usize)
            } else {
                let (mut lo, mut hi) = if acl == 0 {
                    (0, count - 1)
                } else {
                    let at = lookup + ((value >> (32 - acl)) as usize) * 2;
                    ((table[at] >> 1) as usize, table[at + 1] as usize)
                };
                ensure!(lo <= hi && hi < count, "Invalid text lookup");
                let key = value >> (32 - bits);
                while lo < hi {
                    let mid = (lo + hi + 1) / 2;
                    let k = uint(table, start + mid * stride, key_bytes)?;
                    if key < k {
                        hi = mid - 1;
                    } else {
                        lo = mid;
                    }
                }
                let at = start + lo * stride;
                let base = uint(table, at, key_bytes)?;
                let used = table[at + key_bytes] as usize;
                ensure!(used > 0 && used <= bits && key >= base, "Invalid text code");
                let symbol = if huffman {
                    let index = uint(table, at + key_bytes + 1, index_bytes)? as usize
                        + ((key - base) >> (bits - used)) as usize;
                    *table
                        .get(symbols + index)
                        .ok_or_else(|| anyhow::anyhow!("Invalid text symbol"))?
                } else {
                    *table
                        .get(at + key_bytes + 1)
                        .ok_or_else(|| anyhow::anyhow!("Invalid text symbol"))?
                };
                (symbol, used)
            };
        ensure!(
            used > 0 && pos + used <= data.len() * 8,
            "Truncated text code"
        );
        pos += used;
        result.push(symbol);
    }
    Ok(result)
}

pub fn record_text(table: &[u8], record: &[u8]) -> Result<Vec<u8>> {
    ensure!(
        record.len() >= 3 && record[0..2] == [0, 1],
        "Unsupported information record"
    );
    let mut p = 2;
    let size = var(record, &mut p)? as usize;
    ensure!(
        size >= 3 && p.checked_add(size).is_some_and(|n| n <= record.len()),
        "Truncated information record"
    );
    let body = &record[p..p + size];
    if body[0..2] != [0, 4] {
        bail!("Unsupported information field");
    }
    decode_text(table, &body[3..], body[2] as usize)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_record_decodes_and_rejects_truncation() {
        // One-bit codes 0 => A and 1 => B, with an unused lookup entry.
        let table = [0, 1, 2, 8, 1, 0, 1, b'A', 1, 1, b'B', 0, 0];
        let record = [0, 1, 9, 0, 4, 4, 0b0110_0000];
        assert_eq!(record_text(&table, &record).unwrap(), b"ABBA");
        assert!(record_text(&table, &record[..6]).is_err());
        assert!(decode_text(&table, &[0], 9).is_err());
        assert!(decode_text(&table[..6], &[0], 1).is_err());
    }
}
