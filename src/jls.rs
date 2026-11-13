// SPDX-License-Identifier: GPL-3.0-only
// Garmin DEM JPEG-LS decoder adapted from GPXSee (Martin Tuma and contributors).
// See THIRD_PARTY.md. This is the headerless predictive stream used by IMG DEM.
use anyhow::{ensure, Result};
const J: [u8; 32] = [
    0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 9, 10, 11, 12, 13,
    14, 15,
];
struct Bits<'a> {
    data: &'a [u8],
    at: usize,
}
impl Bits<'_> {
    fn get(&mut self, n: u8) -> Result<u32> {
        ensure!(
            n <= 24 && self.at + n as usize <= self.data.len() * 8,
            "Truncated DEM bitstream"
        );
        let mut v = 0;
        for _ in 0..n {
            v = (v << 1) | ((self.data[self.at / 8] >> (7 - self.at % 8)) & 1) as u32;
            self.at += 1;
        }
        Ok(v)
    }
}
struct Context {
    a: [i32; 4],
    b: [i32; 4],
    n: [i32; 4],
    run: usize,
    lrk: u8,
}
struct Decoder {
    max: i32,
    near: i32,
    range: i32,
    qbpp: u8,
    limit: u8,
}
impl Decoder {
    fn error(&self, bits: &mut Bits<'_>, limit: u8, k: u8) -> Result<i32> {
        let mut count = 0;
        while bits.get(1)? == 0 {
            count += 1;
            ensure!(count <= 256, "Invalid DEM error code");
        }
        Ok(if count < limit as i32 {
            (count << k) + bits.get(k)? as i32
        } else {
            bits.get(self.qbpp)? as i32 + 1
        })
    }
    fn wrap(&self, mut v: i32) -> i32 {
        let step = self.near * 2 + 1;
        if v < -self.near {
            v += step * self.range;
        } else if v > self.max + self.near {
            v -= step * self.range;
        }
        v.clamp(0, self.max)
    }
    fn k(n: i32, a: i32) -> Result<u8> {
        let mut k = 0;
        while (n as i64) << k < a as i64 {
            k += 1;
            ensure!(k <= 24, "Invalid DEM context");
        }
        Ok(k)
    }
    fn run(bits: &mut Bits<'_>, ctx: &mut Context, remaining: usize) -> Result<usize> {
        let mut count = 0;
        while bits.get(1)? != 0 {
            count += 1usize << J[ctx.run];
            if count <= remaining && ctx.run < 31 {
                ctx.run += 1;
            }
            if count >= remaining {
                return Ok(remaining);
            }
        }
        let k = J[ctx.run];
        let samples = count + bits.get(k)? as usize;
        ensure!(samples <= remaining, "Invalid DEM run length");
        ctx.lrk = k + 1;
        ctx.run = ctx.run.saturating_sub(1);
        Ok(samples)
    }
    fn update(ctx: &mut Context, i: usize) {
        if ctx.n[i] == 64 {
            ctx.a[i] >>= 1;
            ctx.b[i] = if ctx.b[i] >= 0 {
                ctx.b[i] >> 1
            } else {
                -((1 - ctx.b[i]) >> 1)
            };
            ctx.n[i] = 33;
        } else {
            ctx.n[i] += 1;
        }
    }
    fn line(
        &self,
        bits: &mut Bits<'_>,
        ctx: &mut Context,
        last: &[i32],
        current: &mut [i32],
        width: usize,
    ) -> Result<()> {
        let (mut ra, mut rb, mut rc) = (last[1], last[1], last[0]);
        let mut col = 1;
        current[0] = last[1];
        while col <= width {
            let rx;
            if (rb - ra).abs() > self.near {
                let px = (ra + rb - rc).clamp(0, self.max);
                let k = Self::k(ctx.n[1], ctx.a[1])?;
                let err = self.error(bits, self.limit, k)?;
                let (mut mes, mut meh) = if err & 1 != 0 {
                    (-((err + 1) >> 1), (err + 1) >> 1)
                } else {
                    (err >> 1, err >> 1)
                };
                if self.near == 0 && k == 0 && ctx.b[1] * 2 <= -ctx.n[1] {
                    meh = mes + 1;
                    mes = -mes - 1;
                    if err & 1 != 0 {
                        meh = mes;
                    }
                } else {
                    mes *= self.near * 2 + 1;
                }
                rx = self.wrap(px + if ra < rb { mes } else { -mes });
                ctx.a[1] += meh;
                ctx.b[1] += mes;
                Self::update(ctx, 1);
                if ctx.b[1] <= -ctx.n[1] {
                    ctx.b[1] += ctx.n[1];
                    if ctx.b[1] <= -ctx.n[1] {
                        ctx.b[1] = 1 - ctx.n[1];
                    }
                } else if ctx.b[1] > 0 {
                    ctx.b[1] = (ctx.b[1] - ctx.n[1]).min(0);
                }
                rc = rb;
                rb = last[col + 1];
            } else {
                let samples = Self::run(bits, ctx, width - col + 1)?;
                if samples != 0 {
                    current[col..col + samples].fill(ra);
                    col += samples;
                    if col > width {
                        break;
                    }
                    rc = last[col];
                    rb = last[col + 1];
                } else {
                    rc = rb;
                    rb = last[col + 1];
                }
                let rctx = usize::from((rc - ra).abs() <= self.near);
                let i = rctx | 2;
                let temp = ctx.a[i] + if rctx != 0 { ctx.n[i] >> 1 } else { 0 };
                let k = Self::k(ctx.n[i], temp)?;
                ensure!(self.limit >= ctx.lrk, "Invalid DEM run context");
                let mapped = self.error(bits, self.limit - ctx.lrk, k)?;
                let sign =
                    i32::from(k == 0 && (rctx != 0 || mapped != 0) && ctx.b[i] * 2 < ctx.n[i]);
                let mut err = mapped + rctx as i32 + sign;
                let evh;
                if err & 1 == 0 {
                    err /= 2;
                    evh = err;
                } else {
                    err = sign - ((err + 1) >> 1);
                    evh = -err;
                    ctx.b[i] += 1;
                }
                err *= self.near * 2 + 1;
                rx = self.wrap(if rctx == 0 {
                    ensure!(ra != rc, "Invalid DEM interruption");
                    if ra < rc {
                        rc + err
                    } else {
                        rc - err
                    }
                } else {
                    ra + err
                });
                ctx.a[i] += evh - rctx as i32;
                Self::update(ctx, i);
            }
            current[col] = rx;
            ra = rx;
            col += 1;
        }
        Ok(())
    }
}
pub fn decode(data: &[u8], width: usize, height: usize, max: u16, near: u16) -> Result<Vec<i16>> {
    ensure!(
        width > 0 && height > 0 && width <= 512 && height <= 512 && max > 0 && data.len() >= 4,
        "Invalid DEM image"
    );
    let range = (max as i32 + near as i32 * 2) / (near as i32 * 2 + 1) + 1;
    let qbpp = (32 - (range as u32 - 1).leading_zeros()) as u8;
    let bpp = (32 - (max as u32).leading_zeros()).max(2) as u8;
    let d = Decoder {
        max: max as i32,
        near: near as i32,
        range,
        qbpp,
        limit: 2 * (bpp + bpp.max(8)) - qbpp - 1,
    };
    let mut ctx = Context {
        a: [((range + 32) / 64).max(2); 4],
        b: [0; 4],
        n: [1; 4],
        run: 0,
        lrk: 0,
    };
    let mut bits = Bits { data, at: 0 };
    let mut last = vec![0; width + 3];
    let mut current = last.clone();
    let mut out = Vec::with_capacity(width * height);
    for _ in 0..height {
        d.line(&mut bits, &mut ctx, &last, &mut current, width)?;
        out.extend(current[1..=width].iter().map(|v| *v as i16));
        std::mem::swap(&mut last, &mut current);
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn synthetic_runs_and_interruption() {
        assert_eq!(decode(&[255; 16], 64, 1, 10, 0).unwrap(), vec![0; 64]);
        assert_eq!(decode(&[0x18, 0, 0, 0], 1, 1, 10, 0).unwrap(), vec![3]);
        assert!(decode(&[0], 1, 1, 10, 0).is_err());
        assert!(decode(&[0; 4], 64, 64, 10, 0).is_err());
    }
}
