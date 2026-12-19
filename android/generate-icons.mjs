import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Zero-dependency anti-aliased PNG renderer for the "Eclipse Dune" logo
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0;
    rgba.copy(raw, y * (1 + width * 4) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function lerp(a, b, t) { return a + (b - a) * t; }
function clamp(v, lo = 0, hi = 1) { return Math.max(lo, Math.min(hi, v)); }
function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

// Signed distance to rounded rect centered at (cx, cy)
function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

// Distance to line segment
function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax, pay = py - ay;
  const bax = bx - ax, bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function mixOver(dst, sr, sg, sb, sa) {
  const a = clamp(sa);
  const inv = 1 - a;
  dst[0] = sr * a + dst[0] * inv;
  dst[1] = sg * a + dst[1] * inv;
  dst[2] = sb * a + dst[2] * inv;
  dst[3] = a + dst[3] * inv;
}

function sampleLogo(u, v, fullBleed = false) {
  // u, v in [0, 44]
  const out = [0, 0, 0, 0];
  const aa = 0.22;

  const badgeSd = fullBleed ? -10 : sdRoundedBox(u, v, 22, 22, 20, 20, 12.5);
  const badgeAlpha = fullBleed ? 1 : 1 - smoothstep(-aa, aa, badgeSd);
  if (badgeAlpha <= 0.001) return out;

  // Base Obsidian-Espresso gradient (#2B1F18 -> #1B130F -> #0E0907)
  const gt = clamp(((u - 4) * 0.45 + (v - 2) * 0.55) / 38);
  let r = gt < 0.52 ? lerp(43, 27, gt / 0.52) : lerp(27, 14, (gt - 0.52) / 0.48);
  let g = gt < 0.52 ? lerp(31, 19, gt / 0.52) : lerp(19, 9, (gt - 0.52) / 0.48);
  let b = gt < 0.52 ? lerp(24, 15, gt / 0.52) : lerp(15, 7, (gt - 0.52) / 0.48);

  // Warm molten amber-copper inner radial core
  const cdx = (u - 22) / 26;
  const cdy = (v - 26) / 23;
  const cd = Math.hypot(cdx, cdy);
  const coreA = (1 - smoothstep(0.0, 1.0, cd)) * 0.44;
  r = lerp(r, 230, coreA);
  g = lerp(g, 150, coreA);
  b = lerp(b, 75, coreA);

  // Minimal dune wave silhouette near bottom
  const duneY = 32.0 + Math.sin((u - 4) * 0.19) * 2.0;
  if (v > duneY - 0.4) {
    const da = smoothstep(duneY - 0.4, duneY + 0.5, v) * 0.12;
    r = lerp(r, 235, da);
    g = lerp(g, 165, da);
    b = lerp(b, 92, da);
  }

  out[0] = r; out[1] = g; out[2] = b; out[3] = 1;

  // Delicate orbital acoustic ring + top glowing spark
  const ringD = Math.abs(Math.hypot(u - 22, v - 22) - 16.1);
  if (ringD < 0.85) {
    const ang = Math.atan2(v - 22, u - 22);
    const arcBoost = Math.sin(ang * 2 + 1.2) > 0.15 ? 0.42 : 0.13;
    const ra = (1 - smoothstep(0.18, 0.65, ringD)) * arcBoost;
    mixOver(out, 247, 219, 178, ra);
  }
  const sparkD = Math.hypot(u - 22, v - 5.9);
  if (sparkD < 2.2) {
    mixOver(out, 255, 240, 212, (1 - smoothstep(0.6, 1.65, sparkD)) * 0.92);
  }

  // Champagne-gold gradient for monogram
  const mt = clamp((u - 12 + (v - 10)) / 42);
  const mr = lerp(255, 200, mt);
  const mg = lerp(250, 118, mt);
  const mb = lerp(236, 52, mt);

  // Soft warm glow behind D
  const stemSd = sdRoundedBox(u, v, 14.55, 22, 1.55, 10.2, 1.55);
  const topBarSd = sdSegment(u, v, 15.8, 13.3, 21.7, 13.3) - 1.48;
  const botBarSd = sdSegment(u, v, 15.8, 30.7, 21.7, 30.7) - 1.48;
  const arcDist = Math.abs(Math.hypot(u - 21.7, (v - 22) * (9.7 / 8.7)) - 9.7) - 1.48;
  const arcSd = u >= 21.2 ? arcDist : 99;
  const dSd = Math.min(stemSd, topBarSd, botBarSd, arcSd);

  // 3 living harmonic bars inside D
  const b1 = sdRoundedBox(u, v, 20.175, 22, 1.075, 3.8, 1.075);
  const b2 = sdRoundedBox(u, v, 23.525, 22, 1.075, 6.2, 1.075);
  const b3 = sdRoundedBox(u, v, 26.875, 22, 1.075, 3.1, 1.075);
  const barsSd = Math.min(b1, b2, b3);

  const glowSd = Math.min(dSd, barsSd);
  if (glowSd < 3.5 && glowSd > 0) {
    mixOver(out, 230, 140, 62, (1 - smoothstep(0, 3.5, glowSd)) * 0.28);
  }

  // Paint D monogram
  if (dSd < aa) {
    mixOver(out, mr, mg, mb, 1 - smoothstep(-aa, aa, dSd));
  }
  // Paint 3 ivory-gold soundbars
  if (barsSd < aa) {
    const bt = clamp((v - 15.5) / 13.5);
    mixOver(out, lerp(255, 218, bt), lerp(251, 142, bt), lerp(242, 74, bt), 1 - smoothstep(-aa, aa, barsSd));
  }

  // Hairline metallic outer rim
  if (!fullBleed) {
    const rimDist = Math.abs(badgeSd + 0.55);
    if (rimDist < 0.85) {
      const rt = clamp((u + v) / 88);
      const rimA = (1 - smoothstep(0.15, 0.72, rimDist)) * (rt < 0.4 ? 0.56 : 0.34);
      mixOver(out, 250, 222, 184, rimA);
    }
    out[3] = badgeAlpha;
  }

  return out;
}

function renderIcon(size, fullBleed = false) {
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 2x2 supersampling for razor-sharp edges
      let sr = 0, sg = 0, sb = 0, sa = 0;
      for (const oy of [0.25, 0.75]) {
        for (const ox of [0.25, 0.75]) {
          const u = ((x + ox) / size) * 44;
          const v = ((y + oy) / size) * 44;
          const p = sampleLogo(u, v, fullBleed);
          sr += p[0] * p[3];
          sg += p[1] * p[3];
          sb += p[2] * p[3];
          sa += p[3];
        }
      }
      const idx = (y * size + x) * 4;
      if (sa > 0.001) {
        buf[idx] = Math.round(clamp(sr / sa, 0, 255));
        buf[idx + 1] = Math.round(clamp(sg / sa, 0, 255));
        buf[idx + 2] = Math.round(clamp(sb / sa, 0, 255));
        buf[idx + 3] = Math.round(clamp((sa / 4) * 255, 0, 255));
      }
    }
  }
  return encodePng(size, size, buf);
}

const targets = [
  { file: 'android/res/mipmap-mdpi/ic_launcher.png', size: 48, fullBleed: false },
  { file: 'android/res/mipmap-hdpi/ic_launcher.png', size: 72, fullBleed: false },
  { file: 'android/res/mipmap-xhdpi/ic_launcher.png', size: 96, fullBleed: false },
  { file: 'android/res/mipmap-xxhdpi/ic_launcher.png', size: 144, fullBleed: false },
  { file: 'android/res/mipmap-xxxhdpi/ic_launcher.png', size: 192, fullBleed: false },
  { file: 'public/icon-192.png', size: 192, fullBleed: false },
  { file: 'public/icon-512.png', size: 512, fullBleed: false },
];

for (const t of targets) {
  fs.mkdirSync(path.dirname(t.file), { recursive: true });
  fs.writeFileSync(t.file, renderIcon(t.size, t.fullBleed));
  console.log(`Generated ${t.file} (${t.size}x${t.size})`);
}
