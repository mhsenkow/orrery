#!/usr/bin/env node
/** Zero-dependency PNG visual metrics & baseline diff gate for ORRERY.
 *  Computes tonal spread (p95 - p05), highlight clip %, mean luma,
 *  meridian/equator UV seam score, and perceptual RMSE vs baseline PNGs.
 *
 *  Usage:
 *    node scripts/visual-diff.mjs [--dir vr/data/visual-baselines] [--baseline vr/data/visual-baselines] [--bless]
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function decodePng(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) {
    throw new Error('Not a valid PNG');
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth} colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idatChunks));
  const out = new Uint8Array(width * height * bpp);

  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
  };

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowOff = y * (stride + 1) + 1;
    const outOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowOff + x];
      const a = x >= bpp ? out[outOff + x - bpp] : 0;
      const b = y > 0 ? out[outOff - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? out[outOff - stride + x - bpp] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paeth(a, b, c)) & 0xff;
      out[outOff + x] = recon;
    }
  }
  return { width, height, bpp, data: out };
}

export function analyzeImage(img) {
  const { width, height, bpp, data } = img;
  const total = width * height;
  const hist = new Uint32Array(256);
  let sumLuma = 0;
  let clipped = 0;
  let nonBlack = 0;
  for (let i = 0; i < total; i++) {
    const p = i * bpp;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    hist[y]++;
    sumLuma += y;
    if (r >= 252 && g >= 252 && b >= 252) clipped++;
    if (y > 8) nonBlack++;
  }
  const pctAt = (q) => {
    const target = total * q;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= target) return i;
    }
    return 255;
  };
  const p05 = pctAt(0.05);
  const p50 = pctAt(0.5);
  const p95 = pctAt(0.95);

  // Seam probe: compare vertical center meridian left vs right adjacent columns
  // against horizontal baseline jump to spot UV seam tearing on the globe.
  const cx = (width / 2) | 0;
  const y0 = Math.round(height * 0.2);
  const y1 = Math.round(height * 0.8);
  let seamSum = 0;
  let refSum = 0;
  let seamCount = 0;
  for (let y = y0; y < y1; y++) {
    const offL = (y * width + (cx - 1)) * bpp;
    const offC = (y * width + cx) * bpp;
    const offR = (y * width + (cx + 1)) * bpp;
    const dSeam = Math.abs(data[offC] - data[offL]) + Math.abs(data[offC + 1] - data[offL + 1]) + Math.abs(data[offC + 2] - data[offL + 2]);
    const dRef = Math.abs(data[offR] - data[offC]) + Math.abs(data[offR + 1] - data[offC + 1]) + Math.abs(data[offR + 2] - data[offC + 2]);
    seamSum += dSeam;
    refSum += dRef;
    seamCount++;
  }
  const seamRatio = (seamSum + 1) / (refSum + 1);

  return {
    width,
    height,
    meanLuma: +(sumLuma / total).toFixed(2),
    p05,
    p50,
    p95,
    tonalSpread: p95 - p05,
    highlightClipPct: +((clipped / total) * 100).toFixed(3),
    nonBlackPct: +((nonBlack / total) * 100).toFixed(2),
    seamRatio: +seamRatio.toFixed(3),
  };
}

export function diffImages(a, b) {
  if (a.width !== b.width || a.height !== b.height) {
    return { rmse: 255, changedPct: 100, sizeMismatch: true };
  }
  const total = a.width * a.height;
  let sq = 0;
  let changed = 0;
  for (let i = 0; i < total; i++) {
    const pa = i * a.bpp;
    const pb = i * b.bpp;
    const dr = a.data[pa] - b.data[pb];
    const dg = a.data[pa + 1] - b.data[pb + 1];
    const db = a.data[pa + 2] - b.data[pb + 2];
    const d2 = (dr * dr + dg * dg + db * db) / 3;
    sq += d2;
    if (d2 > 144) changed++; // > 12/255 per channel perceptual threshold
  }
  return {
    rmse: +Math.sqrt(sq / total).toFixed(3),
    changedPct: +((changed / total) * 100).toFixed(3),
    sizeMismatch: false,
  };
}

function parseArgs(argv) {
  let dir = join(ROOT, 'vr', 'data', 'visual-baselines');
  let baseline = null;
  let bless = false;
  let maxRmse = 18;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dir' && argv[i + 1]) dir = resolve(ROOT, argv[++i]);
    else if (argv[i] === '--baseline' && argv[i + 1]) baseline = resolve(ROOT, argv[++i]);
    else if (argv[i] === '--bless') bless = true;
    else if (argv[i] === '--max-rmse' && argv[i + 1]) maxRmse = Number(argv[++i]) || 18;
  }
  return { dir, baseline, bless, maxRmse };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { dir, baseline, bless, maxRmse } = parseArgs(process.argv.slice(2));
  if (!existsSync(dir)) {
    console.error(`visual-diff: directory not found: ${dir}`);
    process.exit(1);
  }
  const pngs = readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
  if (!pngs.length) {
    console.error(`visual-diff: no PNG files in ${dir}`);
    process.exit(1);
  }

  let fail = 0;
  let checks = 0;
  const metrics = {};

  for (const file of pngs) {
    const id = file.replace(/\.png$/, '');
    const img = decodePng(readFileSync(join(dir, file)));
    const m = analyzeImage(img);
    let diff = null;
    if (baseline && existsSync(join(baseline, file))) {
      const baseImg = decodePng(readFileSync(join(baseline, file)));
      diff = diffImages(img, baseImg);
    }
    metrics[id] = diff ? { ...m, diff } : m;

    const okSpread = m.tonalSpread >= 35;
    const okClip = m.highlightClipPct <= 15;
    const okNonBlack = m.nonBlackPct >= 5;
    const isGlobeView = !id.includes('localview');
    const okSeam = !isGlobeView || (m.seamRatio >= 0.35 && m.seamRatio <= 3.0);
    const okDiff = !diff || (!diff.sizeMismatch && diff.rmse <= maxRmse);
    const passed = okSpread && okClip && okNonBlack && okSeam && okDiff;
    checks++;
    if (!passed) fail++;

    const diffStr = diff ? ` rmse=${diff.rmse} changed=${diff.changedPct}%` : '';
    console.log(
      `  [${passed ? 'PASS' : 'FAIL'}] ${id.padEnd(18)} spread=${String(m.tonalSpread).padStart(3)} `
      + `clip=${m.highlightClipPct.toFixed(2)}% nonBlack=${m.nonBlackPct.toFixed(1)}% `
      + `seam=${m.seamRatio.toFixed(2)}${diffStr}`
    );
  }

  if (bless) {
    writeFileSync(join(dir, 'metrics.json'), JSON.stringify({
      blessedAt: new Date().toISOString(),
      views: metrics,
    }, null, 2) + '\n');
    console.log(`visual-diff: blessed metrics -> ${join(dir, 'metrics.json')}`);
  }

  console.log(`\n${checks} views checked, ${fail} failed`);
  if (fail) process.exit(1);
}
