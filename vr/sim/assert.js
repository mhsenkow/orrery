// @provenance look
/** Conservation and budget assertions — debug builds / headless.
 *  Next backlog item 61 + Big Idea #13 (stock + cumulative-flux ledgers, full NaN scan). */

import { NC, AREA } from '../sphere.js';
import { FIELDS } from './fields.js';
import { fluxLedgerSnapshot } from './flux.js';

const EPS = 1e-4;

const CURATED_FLOAT_FIELDS = Object.freeze(
  FIELDS.filter((r) => r.kind === 'field' && r.type === 'float32[]').map((r) => r.name),
);

const CURATED_SCALARS = Object.freeze(['seaLevel', 'ageYr', 'meanTemp', 'meanLife']);

/** Scan all curated float32[] fields (plus macroDens) & core scalars for NaN/Infinity. */
export function assertNoNaN(W) {
  for (const key of CURATED_SCALARS) {
    const v = W[key];
    if (v != null && (typeof v !== 'number' || !Number.isFinite(v))) {
      throw new Error(`assertNoNaN: scalar ${key}=${v}`);
    }
  }
  const fields = [...CURATED_FLOAT_FIELDS];
  if (W.macroDens && !fields.includes('macroDens')) fields.push('macroDens');
  for (const key of fields) {
    const arr = W[key];
    if (!arr || typeof arr.length !== 'number') continue;
    const len = Math.min(arr.length, NC);
    for (let c = 0; c < len; c++) {
      const v = arr[c];
      if (!Number.isFinite(v)) {
        throw new Error(`assertNoNaN: ${key}[${c}]=${v}`);
      }
    }
  }
}

/** Species fields must stay on 0–1 scale after redoxTick. P0-65. */
export function assertSpeciesScale(W) {
  if (!W.species || W.debugAssert !== 'throw') return;
  for (const [key, arr] of Object.entries(W.species)) {
    for (let c = 0; c < NC; c++) {
      const v = arr[c];
      if (v < -EPS || v > 1.001) {
        throw new Error(`assertSpeciesScale: species.${key}[${c}]=${v}`);
      }
    }
  }
}

/** Area-weighted water inventory — one formula for hydro + assert (C81 / A29).
 *
 *  Scale matches hydroTick's acting inventory (vapour×50, moist, ice, depth×0.5).
 *  assertBudgets used to keep a different proxy and a ±35% band; both now share this.
 */
export function waterInventory(W) {
  const gases = W.gases || {};
  const sea = W.seaLevel;
  const h = W.h;
  const moist = W.moist;
  let mass = (gases.H2O || 0) * 50;
  for (let c = 0; c < NC; c++) {
    const a = AREA[c];
    mass += (moist[c] || 0) * a * 0.1;
    mass += (W.iceLand?.[c] || 0) * a * 0.35;
    mass += (W.iceSea?.[c] || 0) * a * 0.08;
    if (h[c] < sea) mass += (sea - h[c]) * a * 0.5;
  }
  return mass;
}

/** @deprecated use waterInventory — kept as alias for callers. */
export function waterMass(W) {
  return waterInventory(W);
}

/** Rough carbon inventory in relative units (atmosphere + reservoirs). */
export function carbonMass(W) {
  const g = W.gases || {};
  let m = (g.CO2 || 0) + (g.CH4 || 0) * 0.5;
  const C = W.carbon;
  if (C) {
    m += (C.oceanDIC || 0) + (C.biomass || 0) + (C.soil || 0)
      + (C.sediment || 0) + (C.rock || 0);
  }
  return m;
}

/** Stock + cumulative-flux ledger residuals (Big Idea #13). */
export function ledgerResiduals(W) {
  const led = fluxLedgerSnapshot();
  const w0 = W._waterProxy0 ?? waterInventory(W);
  const wNow = waterInventory(W);
  const wExpected = w0 + led.waterExternal;
  const waterResidual = wExpected > 1e-9 ? (wNow - wExpected) / wExpected : 0;

  const c0 = W._carbonMass0 ?? carbonMass(W);
  const cNow = carbonMass(W);
  const cExpected = c0 + led.carbonExternal;
  const carbonResidual = cExpected > 1e-9 ? (cNow - cExpected) / cExpected : 0;

  return {
    waterStock: wNow,
    waterExpected: wExpected,
    waterResidual,
    carbonStock: cNow,
    carbonExpected: cExpected,
    carbonResidual,
  };
}

/**
 * Run assertions. Returns { ok, warnings[] }.
 * Soft by default — never throws unless W.debugAssert === 'throw'.
 *
 * Uses the same `waterInventory` formula as hydroTick (C81) but a separate
 * latch (`_waterProxy0`) so debug assertions never overwrite hydro's acting
 * reference (`_waterMass0`).
 */
export function assertBudgets(W) {
  const warnings = [];
  if (W._waterProxy0 == null) W._waterProxy0 = waterInventory(W);
  const w = waterInventory(W);
  W.waterProxy = w;
  const led = fluxLedgerSnapshot();
  const wExp = W._waterProxy0 + led.waterExternal;
  const drift = wExp > 1e-9 ? (w - wExp) / wExp : 0;
  W.waterProxyDrift = drift;
  // Tightened stock+flux conservation band (was ±12%, now ±11% against declared flux).
  if (Math.abs(drift) > 0.11) {
    warnings.push(`water drift ${(drift * 100).toFixed(1)}%`);
  }

  if (W.carbon) {
    if (W._carbonMass0 == null) W._carbonMass0 = carbonMass(W);
    const c = carbonMass(W);
    const cExp = W._carbonMass0 + led.carbonExternal;
    const cdrift = cExp > 1e-9 ? (c - cExp) / cExp : 0;
    W.carbonDrift = cdrift;
    // Tightened from ±200% (> 2.0) to ±15% (> 0.15) against declared external flux.
    if (Math.abs(cdrift) > 0.15) {
      warnings.push(`carbon drift ${(cdrift * 100).toFixed(1)}%`);
    }
  }

  for (const [k, v] of Object.entries(W.gases || {})) {
    if (!Number.isFinite(v) || v < -EPS) warnings.push(`gas ${k}=${v}`);
  }

  // Tick counter, not the wrapping absolute year — see the note in `simTick`.
  if ((W._droppedTicks || 0) > 0 && (W._tickIndex | 0) % 64 === 0) {
    warnings.push(`droppedTicks=${W._droppedTicks} reason=${W._dropReason || '?'}`);
  }
  try {
    assertNoNaN(W);
    assertSpeciesScale(W);
  } catch (e) {
    warnings.push(e.message);
  }
  // Angular momentum sketch: spin + moon orbital L
  if (W.moon?.mass > 0.05) {
    const Lspin = 1 / Math.max(0.2, W.rotationPeriod || 1);
    const Lorb = W.moon.mass * Math.sqrt(Math.max(0.2, W.moon.distance || 1));
    W._angMom = Lspin + Lorb;
    if (W._angMom0 == null) W._angMom0 = W._angMom;
    const driftL = Math.abs(W._angMom - W._angMom0) / (W._angMom0 + 1e-6);
    if (driftL > 0.5) warnings.push(`angMomDrift=${(driftL * 100).toFixed(0)}%`);
  }

  const ok = warnings.length === 0;
  if (!ok && W.debugAssert === 'throw') {
    throw new Error('assertBudgets: ' + warnings.join('; '));
  }
  return { ok, warnings };
}
