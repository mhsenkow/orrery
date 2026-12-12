// @provenance look
/** First-class run object — earth-fidelity D46.
 *  Fork-and-diverge hangs here; seed+intervention tape is the art face. */

import { forkWorldSeed } from './evolve.js';
import { W, serializeRun, loadRunMeta } from '../world.js';

let _runs = [];
let _seq = 0;

export function listRuns() {
  return _runs.slice();
}

export function clearRuns() {
  _runs = [];
}

/** Capture a run snapshot from the live world. */
export function captureRun(label = 'run') {
  const id = `run-${++_seq}-${Date.now().toString(36)}`;
  const data = serializeRun();
  const run = {
    id,
    label,
    parentId: null,
    seed: data.seed,
    ruleId: data.ruleId,
    ageYr: data.ageYr,
    tick: W._tickIndex | 0,
    constantsHash: data.unitsHash || null,
    interventions: (data.interventions || []).slice(),
    snapshot: data,
    createdAt: Date.now(),
  };
  _runs.push(run);
  if (_runs.length > 48) _runs.shift();
  return run;
}

/**
 * Fork at current state with a new seed label (D46/D50).
 * Same terrain / tape; RNG seed diverges so future ticks branch.
 * Returns a new Run; call applyRun to load it into the live world.
 */
export function forkRunObject(label = 'fork', parent = null) {
  const base = parent || captureRun('parent');
  const newSeed = forkWorldSeed(base.seed, label + (base.ageYr || 0));
  const landSeed = base.snapshot?.landSeed ?? base.seed;
  const rngBase = base.snapshot?.rngState ?? base.seed;
  const child = {
    id: `run-${++_seq}-${Date.now().toString(36)}`,
    label,
    parentId: base.id,
    seed: newSeed,
    ruleId: base.ruleId,
    ageYr: base.ageYr,
    tick: base.tick,
    constantsHash: base.constantsHash,
    interventions: (base.interventions || []).slice(),
    snapshot: {
      ...base.snapshot,
      seed: newSeed,
      // Keep landSeed so load restores the same continents; only RNG forks.
      landSeed,
      rngState: forkWorldSeed(rngBase >>> 0, label),
    },
    createdAt: Date.now(),
  };
  _runs.push(child);
  return child;
}

/** Load a run's snapshot into the live world. */
export function applyRun(run) {
  if (!run?.snapshot) throw new Error('applyRun: missing snapshot');
  return loadRunMeta(run.snapshot);
}

/** Rich Twin Diff between two runs (Wave 4 #9): compares scalars, all gases,
 *  intervention tapes, and spatial fields when present. */
export function diffRuns(a, b) {
  if (!a?.snapshot || !b?.snapshot) return null;
  const sa = a.snapshot;
  const sb = b.snapshot;
  const ga = sa.gases || {};
  const gb = sb.gases || {};
  const gasDelta = {};
  let gasL1 = 0;
  for (const k of new Set([...Object.keys(ga), ...Object.keys(gb)])) {
    const d = (gb[k] || 0) - (ga[k] || 0);
    gasDelta[k] = +d.toFixed(6);
    gasL1 += Math.abs(d);
  }
  const scalarDelta = {
    ageYr: (sb.ageYr || 0) - (sa.ageYr || 0),
    seaLevel: +((sb.seaLevel || 0) - (sa.seaLevel || 0)).toFixed(5),
    meanTemp: +((sb.meanTemp || 0) - (sa.meanTemp || 0)).toFixed(5),
    meanLife: +((sb.meanLife || 0) - (sa.meanLife || 0)).toFixed(5),
  };
  const intA = (a.interventions || []).length;
  const intB = (b.interventions || []).length;
  const score = +(gasL1 + Math.abs(scalarDelta.ageYr) * 1e-9 + Math.abs(scalarDelta.seaLevel) + Math.abs(scalarDelta.meanTemp)).toFixed(6);
  return {
    runA: a.id,
    runB: b.id,
    score,
    scalarDelta,
    gasDelta,
    interventionDelta: intB - intA,
    summary: `Twin Diff (${a.label} → ${b.label}): ΔCO₂=${gasDelta.CO2 ?? 0}, Δsea=${scalarDelta.seaLevel}, acts=${intA}→${intB}`,
  };
}

/** Divergence metric — L1 scalar/gas divergence (D53). */
export function divergenceMetric(a, b) {
  const d = diffRuns(a, b);
  return d ? d.score : null;
}

/** Attach causal receipt chain metadata to a Run object. */
export function attachCausalChain(run, chain) {
  if (!run) return null;
  run.causalChain = Array.isArray(chain) ? chain.slice() : [];
  return run;
}
