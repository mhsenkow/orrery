// @provenance look
/** Tick scheduler + timing — earth-fidelity E1, E2, E21, E22.
 *  simTick still owns call order; this module times subsystems and can skip
 *  droppable work when over budget. */

import { multiRateMask } from './meta.js';

/** Published degradation order — drop first when over budget (E22). */
export const DEGRADATION_ORDER = Object.freeze([
  'alien',
  'techno',
  'gaia',
  'god',
  'storms',
  'lightning',
  'tides',
  'phylogeny',
  'dark',
  'agents',
  /* Newest and most droppable: the column is a diagnostic whose fields persist
     between ticks, so a skipped pass costs staleness rather than state. The
     expensive one goes last so it is the first thing shed. */
  'drought',
  'severe',
  'aircol',
]);

/** Never drop these — conserved / structural (E23). */
export const NON_DROPPABLE = Object.freeze([
  'clock', 'atmo', 'hydro', 'carbon', 'bio', 'redox', 'ecology', 'fire', 'assert',
]);

const NON_DROPPABLE_SET = new Set(NON_DROPPABLE);
const DEGRADATION_INDEX = new Map(DEGRADATION_ORDER.map((name, i) => [name, i]));

const RING = 32;
const _rings = new Map();

function ringFor(name) {
  let r = _rings.get(name);
  if (!r) {
    r = { name, samples: new Float64Array(RING), i: 0, n: 0, sum: 0, max: 0 };
    _rings.set(name, r);
  }
  return r;
}

export function profileEnabled(W) {
  return !!(W && (W._profileTicks || W.debugProfile));
}

/** Record one sample in ms. */
export function recordMs(name, ms) {
  const r = ringFor(name);
  const old = r.samples[r.i];
  if (r.n >= RING) r.sum -= old;
  else r.n++;
  r.samples[r.i] = ms;
  r.i = (r.i + 1) % RING;
  r.sum += ms;
  if (ms > r.max) r.max = ms;
}

export function timed(name, W, fn) {
  if (!profileEnabled(W)) return fn();
  const t0 = performance.now();
  try {
    return fn();
  } finally {
    recordMs(name, performance.now() - t0);
  }
}

/** p50 / p99 / max / mean for Lab and headless (E2/E5). */
export function msTable() {
  const out = {};
  for (const [name, r] of _rings) {
    if (!r.n) continue;
    const sorted = Array.from(r.samples.subarray(0, r.n)).sort((a, b) => a - b);
    const p = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];
    out[name] = {
      mean: r.sum / r.n,
      p50: p(0.5),
      p99: p(0.99),
      max: r.max,
    };
  }
  return out;
}

export function publishMs(W) {
  W._ms = msTable();
  let total = 0;
  for (const v of Object.values(W._ms)) total += v.mean;
  W._msTick = total;
  return W._ms;
}

/** Soft budget in ms for one sim tick (desktop). */
export function tickBudgetMs(W) {
  return W._tickBudgetMs || 8;
}

/**
 * Should this named subsystem run under current budget pressure?
 * Conserving systems always run. Others follow DEGRADATION_ORDER.
 */
export function shouldRun(W, name) {
  if (NON_DROPPABLE_SET.has(name)) return true;
  const budget = tickBudgetMs(W);
  const used = W._msTickAcc || 0;
  if (used < budget * 0.85) return true;
  const idx = DEGRADATION_INDEX.get(name);
  if (idx == null) return true;
  // Deeper in the list drops first when over budget.
  const pressure = used / budget;
  const cutoff = Math.floor((pressure - 0.85) / 0.05);
  const dropFrom = Math.max(0, DEGRADATION_ORDER.length - 1 - cutoff);
  if (idx >= dropFrom) {
    W._degraded = W._degraded || [];
    if (!W._degraded.includes(name)) W._degraded.push(name);
    return false;
  }
  return true;
}

export function beginTickProfile(W) {
  W._msTickAcc = 0;
  W._degraded = [];
  return multiRateMask(W);
}

export function addTickAcc(W, ms) {
  W._msTickAcc = (W._msTickAcc || 0) + ms;
}

/** Test helper — degradation order is honourable (E22). */
export function degradationHonoursConserved() {
  for (const n of NON_DROPPABLE) {
    if (DEGRADATION_ORDER.includes(n)) return false;
  }
  return true;
}

/** Runtime p95 Frame & Allocation Governor (Wave 4 #14).
 *  Zero-allocation rolling 60-frame timing window with hysteresis that steps
 *  shedLevel up when p95 exceeds targetMs and cools down smoothly once calm. */
const GOV_WIN = 60;
const _govSamples = new Float64Array(GOV_WIN);
const _govSorted = new Float64Array(GOV_WIN);
let _govIdx = 0;
let _govCount = 0;
let _govShedLevel = 0;
let _govCalmFrames = 0;

export function resetGovernor() {
  _govSamples.fill(0);
  _govIdx = 0;
  _govCount = 0;
  _govShedLevel = 0;
  _govCalmFrames = 0;
}

export function recordFrameMs(ms, targetMs = 16.7) {
  const v = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  _govSamples[_govIdx] = v;
  _govIdx = (_govIdx + 1) % GOV_WIN;
  if (_govCount < GOV_WIN) _govCount++;

  // Compute rolling p50 & p95 without heap allocation
  for (let i = 0; i < _govCount; i++) _govSorted[i] = _govSamples[i];
  const view = _govSorted.subarray(0, _govCount);
  view.sort();
  const p50 = view[Math.floor(0.5 * (_govCount - 1))];
  const p95 = view[Math.floor(0.95 * (_govCount - 1))];

  if (_govCount >= 8) {
    if (p95 > targetMs * 1.15) {
      _govShedLevel = Math.min(3, _govShedLevel + 1);
      _govCalmFrames = 0;
    } else if (p95 < targetMs * 0.8) {
      _govCalmFrames++;
      if (_govCalmFrames >= 12 && _govShedLevel > 0) {
        _govShedLevel--;
        _govCalmFrames = 0;
      }
    } else {
      _govCalmFrames = 0;
    }
  }
  return { p50: +p50.toFixed(2), p95: +p95.toFixed(2), shedLevel: _govShedLevel, samples: _govCount };
}

/** Whether subsystem should be shed at the current governor level (0..3). */
export function shouldDropAtLevel(name, level = _govShedLevel) {
  if (NON_DROPPABLE_SET.has(name) || level <= 0) return false;
  const idx = DEGRADATION_INDEX.get(name);
  if (idx == null) return false;
  const n = DEGRADATION_ORDER.length;
  const cutoff = level === 1 ? n - 3 : level === 2 ? n - 6 : n - 9;
  return idx >= Math.max(0, cutoff);
}

export function frameGovernorState() {
  let p95 = 0;
  if (_govCount > 0) {
    for (let i = 0; i < _govCount; i++) _govSorted[i] = _govSamples[i];
    const view = _govSorted.subarray(0, _govCount);
    view.sort();
    p95 = view[Math.floor(0.95 * (_govCount - 1))];
  }
  return { p95: +p95.toFixed(2), shedLevel: _govShedLevel, samples: _govCount };
}

/** Runtime alloc counter (E9) — modules bump when they allocate on the tick path. */
let _allocTick = 0;
let _allocLast = 0;
export function noteAlloc(n = 1) { _allocTick += n | 0; }
export function takeAllocCount() {
  _allocLast = _allocTick;
  _allocTick = 0;
  return _allocLast;
}
export function lastAllocCount() { return _allocLast; }

/** Pixel budget for canvas backing store (Wave 3 #76–77). */
export function pixelBudgetDpr(cssW, cssH, opts = {}) {
  const phone = !!opts.phone;
  const shed = opts.shedLevel | 0;
  const maxMpx = phone ? 1.2 : 2.5;
  const budget = maxMpx * 1e6 * (shed >= 2 ? 0.55 : shed >= 1 ? 0.75 : 1);
  const area = Math.max(1, cssW * cssH);
  const dprCap = phone ? 1.5 : 2;
  const sys = (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1) || 1;
  const raw = Math.min(sys, dprCap);
  const scaled = Math.sqrt(budget / area);
  return clampDpr(Math.min(raw, scaled));
}

function clampDpr(d) {
  if (!Number.isFinite(d) || d < 0.5) return 0.5;
  return Math.min(2, d);
}
