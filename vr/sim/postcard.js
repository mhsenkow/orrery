// @provenance look
/** Burned-in Postcard renderer + strict allowlisted ORRY1: share codes (#11).
 *
 *  Share codes carry only an allowlisted JSON payload (no executable state,
 *  no arbitrary keys, bounded byte length) encoded as base64url with an
 *  explicit `ORRY1:` version prefix.
 */

import { encodeWorldId, parseWorldInput } from './seedword.js';

export const SHARE_PREFIX = 'ORRY1:';
export const SHARE_MAX_LEN = 512;

const ALLOWED_KEYS = new Set(['v', 'seed', 'world', 'landscape', 'epoch', 'title']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_LANDSCAPES = new Set([
  'auto', 'pangaea', 'twoworlds', 'shattered', 'archipelago', 'ocean',
  'belt', 'polar', 'dichotomy', 'inland', 'highland', 'ridge', 'crater',
]);
const WORLD_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i;
const EPOCH_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/i;

function toBase64Url(str) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(str, 'utf8').toString('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64u) {
  if (!/^[A-Za-z0-9_-]+$/.test(b64u)) return null;
  const pad = b64u.length % 4 === 0 ? '' : '='.repeat(4 - (b64u.length % 4));
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + pad;
  try {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(b64, 'base64').toString('utf8');
    }
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function sanitizeTitle(raw) {
  if (raw == null) return '';
  return String(raw).replace(/[\x00-\x1f\x7f<>]/g, '').trim().slice(0, 48);
}

/** Encode an allowlisted world descriptor into an `ORRY1:<base64url>` code. */
export function encodeShareCode(spec = {}) {
  const seed = Number.isFinite(spec.seed) ? (spec.seed >>> 0) : 1;
  const world = WORLD_ID_RE.test(String(spec.world || 'earth'))
    ? String(spec.world || 'earth').toLowerCase()
    : 'earth';
  const landscape = ALLOWED_LANDSCAPES.has(spec.landscape) ? spec.landscape : 'auto';
  const payload = { v: 1, seed, world, landscape };
  if (spec.epoch && EPOCH_RE.test(String(spec.epoch))) {
    payload.epoch = String(spec.epoch).toLowerCase();
  }
  const cleanTitle = sanitizeTitle(spec.title);
  if (cleanTitle) payload.title = cleanTitle;
  return SHARE_PREFIX + toBase64Url(JSON.stringify(payload));
}

/** Strictly decode and validate an `ORRY1:` share code. Never throws. */
export function decodeShareCode(code) {
  if (typeof code !== 'string') return { ok: false, error: 'not-string' };
  const s = code.trim();
  if (!s.startsWith(SHARE_PREFIX)) return { ok: false, error: 'bad-prefix' };
  if (s.length > SHARE_MAX_LEN) return { ok: false, error: 'too-long' };
  const body = s.slice(SHARE_PREFIX.length);
  if (!body) return { ok: false, error: 'empty-body' };

  const jsonStr = fromBase64Url(body);
  if (!jsonStr) return { ok: false, error: 'bad-base64' };
  if (jsonStr.length > SHARE_MAX_LEN) return { ok: false, error: 'payload-too-large' };

  let raw;
  try {
    raw = JSON.parse(jsonStr);
  } catch {
    return { ok: false, error: 'bad-json' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'not-object' };
  }

  for (const k of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(k) || !ALLOWED_KEYS.has(k)) {
      return { ok: false, error: `disallowed-key:${k}` };
    }
  }
  if (raw.v !== 1) return { ok: false, error: 'bad-version' };
  if (typeof raw.seed !== 'number' || !Number.isInteger(raw.seed) || raw.seed < 0 || raw.seed > 0xffffffff) {
    return { ok: false, error: 'bad-seed' };
  }
  if (typeof raw.world !== 'string' || !WORLD_ID_RE.test(raw.world)) {
    return { ok: false, error: 'bad-world' };
  }
  const landscape = raw.landscape == null ? 'auto' : raw.landscape;
  if (typeof landscape !== 'string' || !ALLOWED_LANDSCAPES.has(landscape)) {
    return { ok: false, error: 'bad-landscape' };
  }
  const out = Object.create(null);
  out.v = 1;
  out.seed = raw.seed >>> 0;
  out.world = raw.world.toLowerCase();
  out.landscape = landscape;
  if (raw.epoch != null) {
    if (typeof raw.epoch !== 'string' || !EPOCH_RE.test(raw.epoch)) {
      return { ok: false, error: 'bad-epoch' };
    }
    out.epoch = raw.epoch.toLowerCase();
  }
  if (raw.title != null) {
    if (typeof raw.title !== 'string') return { ok: false, error: 'bad-title' };
    const t = sanitizeTitle(raw.title);
    if (t) out.title = t;
  }
  return { ok: true, payload: out };
}

/** Build deterministic postcard metadata from live world `W`. */
export function buildPostcardMetadata(W, opts = {}) {
  const seed = (W?.seed ?? 1) >>> 0;
  const world = String(opts.world || W?._ruleId || W?.rule?.id || 'earth').toLowerCase();
  const landscape = opts.landscape || W?._landscape || 'auto';
  const epoch = opts.epoch || W?._epoch || null;
  const title = sanitizeTitle(opts.title || W?.rule?.name || world.toUpperCase());
  const wordId = encodeWorldId(seed, landscape, epoch);
  const shareCode = encodeShareCode({ seed, world, landscape, epoch, title });

  const tempC = Number.isFinite(W?.globalTempC)
    ? W.globalTempC
    : Number.isFinite(W?.meanTemp)
      ? (W.meanTemp - 0.5) * 80 + 15
      : 15;
  const o2Pct = Number.isFinite(W?.gases?.O2) ? W.gases.O2 * 100 : (Number.isFinite(W?.o2) ? W.o2 * 100 : 21);
  const lifePct = Number.isFinite(W?.bioCover) ? W.bioCover * 100 : (Number.isFinite(W?.lifeMean) ? W.lifeMean * 100 : 0);
  const icePct = Number.isFinite(W?.iceCover) ? W.iceCover * 100 : 0;
  const ageYr = Number.isFinite(W?.ageYr) ? W.ageYr : null;
  const ageLabel = ageYr != null
    ? (ageYr >= 1e9 ? `${(ageYr / 1e9).toFixed(2)} Ga` : ageYr >= 1e6 ? `${(ageYr / 1e6).toFixed(1)} Ma` : `${Math.round(ageYr)} yr`)
    : `tick ${W?.tick ?? 0}`;

  return {
    title,
    wordId,
    shareCode,
    world,
    landscape,
    epoch,
    ageLabel,
    metrics: {
      tempC: `${tempC >= 0 ? '+' : ''}${tempC.toFixed(1)}°C`,
      o2Pct: `${o2Pct.toFixed(1)}% O₂`,
      lifePct: `${lifePct.toFixed(0)}% life`,
      icePct: `${icePct.toFixed(0)}% ice`,
    },
  };
}

/** Composite a burned-in postcard frame onto a 2D canvas (browser or mock canvas). */
export function renderPostcardCanvas(sourceCanvas, meta, opts = {}) {
  const w = opts.width || sourceCanvas?.width || 1200;
  const h = opts.height || sourceCanvas?.height || 800;
  const barH = Math.max(54, Math.round(h * 0.11));
  const out = opts.targetCanvas || (typeof document !== 'undefined' ? document.createElement('canvas') : null);
  if (!out) return null;
  out.width = w;
  out.height = h + barH;
  const ctx = out.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#070a10';
  ctx.fillRect(0, 0, out.width, out.height);
  if (sourceCanvas) {
    ctx.drawImage(sourceCanvas, 0, 0, w, h);
  }

  // Bottom dark-glass plate
  ctx.fillStyle = '#0b1019';
  ctx.fillRect(0, h, w, barH);
  ctx.fillStyle = 'rgba(196, 163, 90, 0.45)';
  ctx.fillRect(0, h, w, 2);

  const pad = Math.max(16, Math.round(w * 0.02));
  const yTop = h + Math.round(barH * 0.40);
  const yBot = h + Math.round(barH * 0.78);

  // Left: title + four-word seed + age
  ctx.fillStyle = '#eef4ff';
  ctx.font = `700 ${Math.max(14, Math.round(barH * 0.28))}px system-ui, sans-serif`;
  ctx.fillText(meta.title || 'ORRERY', pad, yTop);

  ctx.fillStyle = '#c4a35a';
  ctx.font = `500 ${Math.max(11, Math.round(barH * 0.20))}px ui-monospace, monospace`;
  ctx.fillText(`${meta.wordId || ''}  ·  ${meta.ageLabel || ''}`, pad, yBot);

  // Right: telemetry pills + ORRY1 share code
  const pills = `${meta.metrics?.tempC || ''}  ·  ${meta.metrics?.o2Pct || ''}  ·  ${meta.metrics?.lifePct || ''}  ·  ${meta.metrics?.icePct || ''}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#b9c9e2';
  ctx.font = `600 ${Math.max(11, Math.round(barH * 0.21))}px ui-monospace, monospace`;
  ctx.fillText(pills, w - pad, yTop);

  ctx.fillStyle = '#7e93b4';
  ctx.font = `500 ${Math.max(10, Math.round(barH * 0.17))}px ui-monospace, monospace`;
  ctx.fillText(meta.shareCode || '', w - pad, yBot);
  ctx.textAlign = 'left';

  return out;
}

/** Snapshot look knobs for a stable postcard / pitch capture (Calm + fixed exposure). */
export function preparePostcardLook(S) {
  if (!S) return;
  S.calmLights = true;
  S.exposure = 1.05;
  S.exposureTarget = 1.05;
}

/** Export a burned-in postcard PNG and trigger download in browser. */
export async function exportPostcardPng(sourceCanvas, W, opts = {}) {
  if (opts.S) preparePostcardLook(opts.S);
  const meta = buildPostcardMetadata(W, opts);
  const cv = renderPostcardCanvas(sourceCanvas, meta, opts);
  if (!cv) return { ok: false, meta };
  const blob = await new Promise((resolve) => cv.toBlob((b) => resolve(b), 'image/png'));
  if (!blob) return { ok: false, meta };
  if (opts.download !== false && typeof document !== 'undefined') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `orrery-${meta.wordId || meta.world || 'world'}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  return { ok: true, blob, meta };
}

/** Unified input parser: accepts allowlisted `ORRY1:` share codes OR legacy world IDs. */
export function parseShareOrWorldInput(str) {
  if (typeof str === 'string' && str.trim().startsWith(SHARE_PREFIX)) {
    const res = decodeShareCode(str);
    if (!res.ok) return null;
    return {
      seed: res.payload.seed,
      world: res.payload.world,
      landscape: res.payload.landscape,
      epoch: res.payload.epoch || null,
      title: res.payload.title || null,
      shareCode: str.trim(),
    };
  }
  return parseWorldInput(str);
}
