/** Request/Apply Flux Bus & Stock-and-Flux Ledger — Big Idea #13 (P36/P37).
 *  Zero-allocation hot path: callers request deltas on shared conserved fields;
 *  sole owners apply them once per tick and account for declared external fluxes.
 *  Module-scoped storage keeps W census clean (architecture-400 P14).
 *  @provenance look
 */

import { NC, AREA } from '../sphere.js';

const CELL_FIELDS = Object.freeze(['h', 'life', 'moist', 'iceLand']);
const GAS_KEYS = Object.freeze(['CO2', 'O2', 'CH4', 'H2O', 'N2', 'SO2', 'dust', 'sulphate']);
const CARBON_POOLS = Object.freeze(['oceanDIC', 'biomass', 'soil', 'sediment', 'rock']);

/** @type {Record<string, Float32Array>} */
const _cellBuf = {};
/** @type {Record<string, boolean>} */
const _cellDirty = {};
let _bufNc = 0;

/** @type {Record<string, number>} */
const _gasReq = Object.create(null);
/** @type {Record<string, number>} */
const _carbonReq = Object.create(null);
let _seaReq = 0;

const _ledger = {
  ticks: 0,
  waterExternal: 0,
  carbonExternal: 0,
  /** @type {Record<string, number>} */
  gasNet: Object.create(null),
  /** @type {Record<string, number>} */
  bySource: Object.create(null),
};

function ensureBuffers(nc = NC) {
  if (_bufNc === nc && _cellBuf.h) return;
  _bufNc = nc;
  for (const name of CELL_FIELDS) {
    _cellBuf[name] = new Float32Array(nc);
    _cellDirty[name] = false;
  }
}

/** Reset all pending requests and cumulative ledger counters (call on generate / resize). */
export function resetFlux(nc = NC) {
  ensureBuffers(nc);
  for (const name of CELL_FIELDS) {
    _cellBuf[name].fill(0);
    _cellDirty[name] = false;
  }
  for (const k of GAS_KEYS) {
    _gasReq[k] = 0;
    _ledger.gasNet[k] = 0;
  }
  for (const k of CARBON_POOLS) _carbonReq[k] = 0;
  _seaReq = 0;
  _ledger.ticks = 0;
  _ledger.waterExternal = 0;
  _ledger.carbonExternal = 0;
  for (const k of Object.keys(_ledger.bySource)) delete _ledger.bySource[k];
}

function noteSource(source, amount) {
  if (!source || !Number.isFinite(amount) || amount === 0) return;
  _ledger.bySource[source] = (_ledger.bySource[source] || 0) + amount;
}

/** Queue a per-cell delta for a conserved field (zero allocation). */
export function requestCellFlux(field, cell, delta, source = '') {
  if (!Number.isFinite(delta) || delta === 0) return;
  ensureBuffers(NC);
  const b = _cellBuf[field];
  if (!b || cell < 0 || cell >= b.length) return;
  b[cell] += delta;
  _cellDirty[field] = true;
  if (source) noteSource(`${field}:${source}`, delta);
}

/** Queue a gas mixing-ratio delta to be applied by the sole owner (`atmo`). */
export function requestGasFlux(gas, delta, source = '') {
  if (!Number.isFinite(delta) || delta === 0) return;
  _gasReq[gas] = (_gasReq[gas] || 0) + delta;
  if (source) noteSource(`gas.${gas}:${source}`, delta);
}

/** Queue a carbon reservoir delta to be applied by the sole owner (`carbon`). */
export function requestCarbonFlux(pool, delta, source = '') {
  if (!Number.isFinite(delta) || delta === 0) return;
  _carbonReq[pool] = (_carbonReq[pool] || 0) + delta;
  if (source) noteSource(`carbon.${pool}:${source}`, delta);
}

/** Queue a seaLevel delta to be applied by the sole owner (`hydro`). */
export function requestSeaLevelFlux(delta, source = '') {
  if (!Number.isFinite(delta) || delta === 0) return;
  _seaReq += delta;
  if (source) noteSource(`seaLevel:${source}`, delta);
}

/** Record an explicit external source/sink (player tool, impact, escape) for conservation ledgers. */
export function recordDeclaredFlux(kind, amount, source = 'external') {
  if (!Number.isFinite(amount) || amount === 0) return;
  if (kind === 'water') _ledger.waterExternal += amount;
  else if (kind === 'carbon') _ledger.carbonExternal += amount;
  noteSource(`declared.${kind}:${source}`, amount);
}

/** Sole owner applies queued cell deltas to W[field] and clears buffer. */
export function applyCellFlux(W, field, opts = {}) {
  ensureBuffers(NC);
  if (!_cellDirty[field]) return { cellsTouched: 0, netDelta: 0 };
  const b = _cellBuf[field];
  const target = W[field];
  if (!b || !target) {
    _cellDirty[field] = false;
    return { cellsTouched: 0, netDelta: 0 };
  }
  const min = opts.min ?? -Infinity;
  const max = opts.max ?? Infinity;
  let touched = 0;
  let net = 0;
  const len = Math.min(b.length, target.length);
  for (let c = 0; c < len; c++) {
    const d = b[c];
    if (d === 0) continue;
    b[c] = 0;
    const prev = target[c];
    let next = prev + d;
    if (next < min) next = min;
    else if (next > max) next = max;
    target[c] = next;
    net += (next - prev) * (AREA[c] || 1);
    touched++;
  }
  _cellDirty[field] = false;
  return { cellsTouched: touched, netDelta: net };
}

/** Sole owner (`atmo`) applies queued gas deltas to W.gases. */
export function applyGasFlux(W, opts = {}) {
  const min = opts.min ?? 0;
  const gases = W.gases;
  if (!gases) return 0;
  let applied = 0;
  for (const k of Object.keys(_gasReq)) {
    const d = _gasReq[k];
    if (!d) continue;
    _gasReq[k] = 0;
    const prev = gases[k] || 0;
    const next = Math.max(min, prev + d);
    gases[k] = next;
    const actual = next - prev;
    _ledger.gasNet[k] = (_ledger.gasNet[k] || 0) + actual;
    if (k === 'CO2') _ledger.carbonExternal += actual;
    if (k === 'CH4') _ledger.carbonExternal += actual * 0.5;
    if (k === 'H2O') _ledger.waterExternal += actual * 50;
    applied++;
  }
  return applied;
}

/** Sole owner (`carbon`) applies queued reservoir deltas to W.carbon. */
export function applyCarbonFlux(W) {
  const C = W.carbon;
  if (!C) return 0;
  let applied = 0;
  for (const k of Object.keys(_carbonReq)) {
    const d = _carbonReq[k];
    if (!d) continue;
    _carbonReq[k] = 0;
    const prev = C[k] || 0;
    const next = Math.max(0, prev + d);
    C[k] = next;
    applied++;
  }
  return applied;
}

/** Sole owner (`hydro`) applies queued seaLevel delta. */
export function applySeaLevelFlux(W) {
  if (!_seaReq) return 0;
  const d = _seaReq;
  _seaReq = 0;
  W.seaLevel = Math.max(-0.5, Math.min(0.95, (W.seaLevel || 0) + d));
  return d;
}

/** Apply all pending flux queues at the end of a sim step. */
export function flushAllFlux(W) {
  applyCellFlux(W, 'h', { min: -1, max: 2 });
  applyCellFlux(W, 'life', { min: 0, max: 1 });
  applyCellFlux(W, 'moist', { min: 0, max: 1 });
  applyCellFlux(W, 'iceLand', { min: 0, max: 2 });
  applyGasFlux(W, { min: 0 });
  applyCarbonFlux(W);
  applySeaLevelFlux(W);
  _ledger.ticks++;
}

/** Read-only snapshot of cumulative conservation ledger. */
export function fluxLedgerSnapshot() {
  return {
    ticks: _ledger.ticks,
    waterExternal: _ledger.waterExternal,
    carbonExternal: _ledger.carbonExternal,
    gasNet: { ..._ledger.gasNet },
    bySource: { ..._ledger.bySource },
  };
}
