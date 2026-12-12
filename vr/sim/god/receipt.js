/** Receipts, forecasts, delayed attribution, power meter.
 *  Backlog cons 86–98, legib 178–189. */

import { W, serializeRun, loadRunMeta, simTick } from '../../world.js';
import { formatAge } from '../time.js';

export function initReceipts(W) {
  W.receipts = W.receipts || [];
  W.interventionLog = W.interventionLog || [];
  W.delayedHooks = W.delayedHooks || [];
  W.touchHeat = W.touchHeat || new Float32Array(W.life.length);
  W.attribution = W.attribution || { player: 0, planet: 1, acts: 0 };
  W.pendingForecast = null;
  W.overshootWarn = null;
  W.extinctionDebt = 0;
  W.argueResponses = W.argueResponses || [];
}

/** Record a receipt for an act. Item 86. */
export function issueReceipt(opts) {
  const r = {
    id: (W.receipts?.length || 0) + 1,
    t: W.ageYr,
    year: W.year,
    age: formatAge(W.ageYr),
    tool: opts.tool,
    cell: opts.cell ?? 0,
    intent: opts.intent || opts.tool,
    delta: opts.delta ?? null,
    units: opts.units || '',
    cost: opts.cost ?? 0,
    expected: opts.expected || '',
    irreversible: !!opts.irreversible,
    playerNamed: true,
    chain: opts.chain || [],
  };
  if (!W.receipts) initReceipts(W);
  W.receipts.push(r);
  if (W.receipts.length > 400) W.receipts.shift();
  W.interventionLog.push({
    ...r,
    label: `${r.tool}: ${r.expected || r.intent}`,
  });
  if (W.interventionLog.length > 800) W.interventionLog.shift();

  // Touch heatmap. Item 181.
  if (opts.cells?.length) {
    for (const c of opts.cells) W.touchHeat[c] = Math.min(1, (W.touchHeat[c] || 0) + 0.15);
  } else if (opts.cell >= 0) {
    W.touchHeat[opts.cell] = Math.min(1, (W.touchHeat[opts.cell] || 0) + 0.25);
  }

  W.attribution.acts = (W.attribution.acts || 0) + 1;
  // Crude attribution: each act nudges player share up, planet dynamics pull back in godTick
  W.attribution.player = Math.min(0.95, (W.attribution.player || 0) + 0.02);
  W.attribution.planet = 1 - W.attribution.player;

  // Schedule delayed callback. Item 88.
  if (opts.delayYr && opts.delayLabel) {
    W.delayedHooks.push({
      fireAt: W.ageYr + opts.delayYr,
      receiptId: r.id,
      label: opts.delayLabel,
      tool: opts.tool,
      cell: opts.cell,
    });
  }
  return r;
}

/** Simple forecast ghost curves. Item 87 / 184. */
export function forecastAct(tool, cell, horizon = [10, 100, 1000]) {
  const base = {
    temp: W.meanTemp,
    life: W.meanLife,
    co2: W.gases.CO2,
    ice: W.iceFrac || 0,
  };
  const slopes = {
    solar: { temp: 0.04, life: 0.01, ice: -0.02, co2: 0 },
    co2: { temp: 0.03, life: 0.005, ice: -0.015, co2: 0.02 },
    o2: { temp: 0, life: 0.02, ice: 0, co2: -0.001 },
    seed: { temp: 0, life: 0.08, ice: 0, co2: -0.002 },
    raise: { temp: 0, life: -0.01, ice: 0, co2: 0 },
    lower: { temp: 0, life: -0.005, ice: 0, co2: 0 },
    meteor: { temp: 0.08, life: -0.25, ice: 0.05, co2: 0.01 },
    ice: { temp: -0.06, life: -0.04, ice: 0.12, co2: 0 },
    plague: { temp: 0, life: -0.2, ice: 0, co2: 0.001 },
    // Fire clears biomass and vents it. Regrowth is on the biosphere, not here.
    ignite: { temp: 0.01, life: -0.06, ice: 0, co2: 0.0008 },
    /* Evil desk. Note the shapes differ: poison and waste barely move the
       planetary averages and are devastating locally, which is exactly what
       makes them worth having as separate verbs from a warhead. */
    poison: { temp: 0, life: -0.02, ice: 0, co2: 0 },
    waste: { temp: 0, life: -0.01, ice: 0, co2: 0 },
    nuke: { temp: 0.02, life: -0.09, ice: 0.004, co2: 0.0004 },
    icbm: { temp: 0.02, life: -0.1, ice: 0.005, co2: 0.0005 },
    slbm: { temp: 0.015, life: -0.08, ice: 0.004, co2: 0.0004 },
    airstrike: { temp: 0, life: -0.01, ice: 0, co2: 0.0001 },
    swarm: { temp: 0, life: -0.03, ice: 0, co2: 0.0002 },
    pandemic: { temp: 0, life: -0.12, ice: 0, co2: -0.0002 },
    war: { temp: 0.005, life: -0.07, ice: 0, co2: 0.0006 },
    flare: { temp: 0.01, life: -0.05, ice: 0, co2: 0 },
    albedo: { temp: -0.025, life: 0, ice: 0.02, co2: 0 },
    shade: { temp: -0.03, life: -0.01, ice: 0.03, co2: 0 },
  };
  const s = slopes[tool] || { temp: 0, life: 0, ice: 0, co2: 0 };
  const curves = horizon.map((h) => {
    const k = Math.log10(h + 1) / 3;
    const band = 0.15 + k * 0.35; // uncertainty widens
    return {
      ticks: h,
      temp: clamp01(base.temp + s.temp * k),
      life: clamp01(base.life + s.life * k),
      ice: clamp01(base.ice + s.ice * k),
      co2: Math.max(0, base.co2 + s.co2 * k),
      lo: clamp01(base.temp + s.temp * k * (1 - band)),
      hi: clamp01(base.temp + s.temp * k * (1 + band)),
    };
  });
  W.pendingForecast = { tool, cell, curves, at: W.ageYr };
  return W.pendingForecast;
}

function applyCounterfactualPerturb(Wref, tool, cell, magnitude = 1) {
  const mag = Math.max(0.1, Number(magnitude) || 1);
  if (tool === 'co2') {
    Wref.gases.CO2 = Math.min(0.6, (Wref.gases.CO2 || 0) + 0.04 * mag);
  } else if (tool === 'o2') {
    Wref.gases.O2 = Math.min(0.45, (Wref.gases.O2 || 0) + 0.03 * mag);
  } else if (tool === 'solar') {
    if (Wref.rule) Wref.rule.insol = (Wref.rule.insol ?? 1) * (1 + 0.08 * mag);
  } else if (tool === 'ice') {
    if (Wref.ice) {
      for (let i = 0; i < Wref.ice.length; i++) Wref.ice[i] = Math.min(1, Wref.ice[i] + 0.12 * mag);
    }
    if (Wref.temp) {
      for (let i = 0; i < Wref.temp.length; i++) Wref.temp[i] = Math.max(0, Wref.temp[i] - 0.06 * mag);
    }
  } else if (tool === 'seed') {
    if (Wref.life && cell >= 0 && cell < Wref.life.length) {
      Wref.life[cell] = Math.min(1, Wref.life[cell] + 0.4 * mag);
    }
  } else if (tool === 'meteor' || tool === 'ignite') {
    Wref.gases.dust = Math.min(1, (Wref.gases.dust || 0) + 0.25 * mag);
    Wref.gases.CO2 = Math.min(0.6, (Wref.gases.CO2 || 0) + 0.015 * mag);
    if (Wref.life && cell >= 0 && cell < Wref.life.length) Wref.life[cell] *= 0.2;
  } else if (tool === 'raise' && Wref.h && cell >= 0 && cell < Wref.h.length) {
    Wref.h[cell] = Math.min(1, Wref.h[cell] + 0.15 * mag);
  } else if (tool === 'lower' && Wref.h && cell >= 0 && cell < Wref.h.length) {
    Wref.h[cell] = Math.max(-1, Wref.h[cell] - 0.15 * mag);
  }
}

const CF_ARRAYS = ['h', 'temp', 'moist', 'clouds', 'ice', 'life', 'precip', 'sed', 'soil', 'biomass', 'albedoPaint', 'crust'];

function snapshotLiveForCF(Wref) {
  const arrays = {};
  for (const k of CF_ARRAYS) {
    if (Wref[k] && ArrayBuffer.isView(Wref[k])) arrays[k] = new Float32Array(Wref[k]);
  }
  return {
    arrays,
    gases: Wref.gases ? { ...Wref.gases } : {},
    insol: Wref.rule?.insol,
    ageYr: Wref.ageYr,
    year: Wref.year,
    meanTemp: Wref.meanTemp,
    meanLife: Wref.meanLife,
    iceFrac: Wref.iceFrac,
    health: Wref.health,
    seaLevel: Wref.seaLevel,
    state: Wref.state,
    tickIndex: Wref._tickIndex,
    waterMass0: Wref._waterMass0,
    carbon0: Wref._carbon0,
  };
}

function restoreLiveFromCF(Wref, snap) {
  for (const k of CF_ARRAYS) {
    if (snap.arrays[k] && Wref[k]) Wref[k].set(snap.arrays[k]);
  }
  if (Wref.gases && snap.gases) Object.assign(Wref.gases, snap.gases);
  if (Wref.rule && snap.insol != null) Wref.rule.insol = snap.insol;
  Wref.ageYr = snap.ageYr;
  Wref.year = snap.year;
  Wref.meanTemp = snap.meanTemp;
  Wref.meanLife = snap.meanLife;
  Wref.iceFrac = snap.iceFrac;
  Wref.health = snap.health;
  Wref.seaLevel = snap.seaLevel;
  Wref.state = snap.state;
  Wref._tickIndex = snap.tickIndex;
  Wref._waterMass0 = snap.waterMass0;
  Wref._carbon0 = snap.carbon0;
}

/** Real counterfactual rollout (Wave 4 #9): snapshots live W, runs Control Twin
 *  (no act) vs Perturbed Twin (with act) for `steps` real simTicks, computes
 *  exact deltas & causal chain, then restores live W bit-for-bit identically. */
export function counterfactualRollout(tool, cell = 0, opts = {}) {
  const steps = Math.max(1, Math.min(16, (opts.steps | 0) || 4));
  const magnitude = opts.magnitude ?? 1;
  const saved = snapshotLiveForCF(W);
  const snapScalars = () => ({
    temp: W.meanTemp || 0,
    life: W.meanLife || 0,
    ice: W.iceFrac || 0,
    co2: W.gases?.CO2 || 0,
    o2: W.gases?.O2 || 0,
    health: W.health ?? 0.5,
  });

  const control = [];
  const perturbed = [];
  try {
    // 1. Control Twin (unperturbed forward rollout)
    for (let s = 1; s <= steps; s++) {
      simTick(true);
      control.push({ step: s, ...snapScalars() });
    }
    // 2. Perturbed Twin (same starting state + intervention)
    restoreLiveFromCF(W, saved);
    applyCounterfactualPerturb(W, tool, cell, magnitude);
    for (let s = 1; s <= steps; s++) {
      simTick(true);
      perturbed.push({ step: s, ...snapScalars() });
    }
  } finally {
    // Restore live world state identically
    restoreLiveFromCF(W, saved);
  }

  const curves = [];
  for (let i = 0; i < steps; i++) {
    const c = control[i];
    const p = perturbed[i];
    curves.push({
      step: i + 1,
      control: c,
      perturbed: p,
      delta: {
        temp: +(p.temp - c.temp).toFixed(5),
        life: +(p.life - c.life).toFixed(5),
        ice: +(p.ice - c.ice).toFixed(5),
        co2: +(p.co2 - c.co2).toFixed(5),
        o2: +(p.o2 - c.o2).toFixed(5),
        health: +(p.health - c.health).toFixed(5),
      },
    });
  }

  const end = curves[curves.length - 1].delta;
  const causalChain = [];
  if (Math.abs(end.co2) > 1e-4) causalChain.push({ cause: tool, effect: 'CO₂', delta: end.co2 });
  if (Math.abs(end.temp) > 1e-4) causalChain.push({ cause: Math.abs(end.co2) > 1e-4 ? 'CO₂' : tool, effect: 'temperature', delta: end.temp });
  if (Math.abs(end.ice) > 1e-4) causalChain.push({ cause: 'temperature', effect: 'ice cover', delta: end.ice });
  if (Math.abs(end.life) > 1e-4) causalChain.push({ cause: 'climate', effect: 'biosphere', delta: end.life });

  const out = {
    tool,
    cell,
    steps,
    realRollout: true,
    curves,
    summaryDelta: end,
    causalChain,
    at: W.ageYr,
  };
  W.pendingForecast = out;
  return out;
}

/** Trace causal receipt & delayed-consequence lineage for a given receipt ID. */
export function buildCausalChain(receipts = W.receipts || [], delayed = W.delayedHooks || [], rootId = null) {
  const list = Array.isArray(receipts) ? receipts : [];
  const root = rootId != null ? list.find((r) => r.id === rootId) : list[list.length - 1];
  if (!root) return [];
  const links = [{ kind: 'act', id: root.id, tool: root.tool, age: root.age, intent: root.intent, cell: root.cell }];
  for (const h of delayed || []) {
    if (h.receiptId === root.id) {
      links.push({ kind: 'delayed', receiptId: root.id, label: h.label, fireAt: h.fireAt });
    }
  }
  for (const step of root.chain || []) {
    links.push({ kind: 'effect', ...step });
  }
  return links;
}

function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

/** Fire delayed hooks whose time has come. */
export function tickReceipts(W, log) {
  if (!W.delayedHooks) return;
  const due = [];
  W.delayedHooks = W.delayedHooks.filter((h) => {
    if (W.ageYr >= h.fireAt) { due.push(h); return false; }
    return true;
  });
  for (const h of due) {
    const msg = `${h.label} — begun by your ${h.tool} @ ${formatAge(h.fireAt - (h.fireAt - W.ageYr))}`;
    if (log) log(W.year, 'consequence', h.cell || 0, 1, msg);
    W.argueResponses = W.argueResponses || [];
    W.argueResponses.push({ t: W.ageYr, text: msg, kind: 'delayed' });
    if (W.argueResponses.length > 40) W.argueResponses.shift();
  }

  // Attribution decays toward planet dynamics. Item 97 / 178.
  if (W.attribution) {
    W.attribution.player = Math.max(0, W.attribution.player * 0.9992);
    W.attribution.planet = 1 - W.attribution.player;
  }

  // Overshoot warnings. Item 92.
  checkOvershoot(W);

  // Touch heat decay
  if (W.touchHeat) {
    for (let i = 0; i < W.touchHeat.length; i += 17) {
      W.touchHeat[i] *= 0.9995;
    }
  }
}

function checkOvershoot(W) {
  let warn = null;
  if (W.meanTemp < 0.38 && W.iceFrac > 0.55) {
    warn = `You are ${(0.38 - W.meanTemp).toFixed(2)} from a snowball you may not reverse.`;
  } else if (W.meanTemp > 0.82 && W.gases.CO2 > 0.08) {
    warn = `Moist-greenhouse cliff in sight — CO₂ ${(W.gases.CO2 * 100).toFixed(1)}%, T high.`;
  } else if (W.meanLife < 0.05 && W.attribution?.acts > 3) {
    warn = 'Biosphere near collapse — extinction debt is already booked.';
  }
  W.overshootWarn = warn;
}

/** Causal chain text. Item 96. */
export function causalChain(steps) {
  return steps.filter(Boolean).join(' → ');
}

/** Style archetype from intervention log. Item 189. */
export function playStyle(W) {
  const log = W.interventionLog || [];
  if (!log.length) return { id: 'absentee', label: 'Absentee', note: 'Almost no interventions' };
  const counts = {};
  for (const e of log) counts[e.tool] = (counts[e.tool] || 0) + 1;
  const seeds = (counts.seed || 0) + (counts.seedGuild || 0) + (counts.refuge || 0);
  const kills = (counts.plague || 0) + (counts.meteor || 0) + (counts.buster || 0) + (counts.cull || 0);
  const climate = (counts.solar || 0) + (counts.co2 || 0) + (counts.tilt || 0) + (counts.shade || 0);
  const observe = (counts.inspect || 0) + (counts.core || 0) + (counts.icecore || 0);
  if (observe > seeds + kills + climate) return { id: 'scientist', label: 'Scientist', note: 'Mostly looking' };
  if (seeds > kills * 2) return { id: 'gardener', label: 'Gardener', note: 'Tending over smiting' };
  if (kills > seeds) return { id: 'vandal', label: 'Vandal', note: 'Entropy released' };
  if (climate > seeds) return { id: 'engineer', label: 'Engineer', note: 'Climate levers' };
  return { id: 'mixed', label: 'Mixed hand', note: 'No dominant pattern' };
}

/** Restraint metrics. Item 187. */
export function restraintStats(W) {
  const acts = W.attribution?.acts || 0;
  const myr = Math.max(0.001, (W.ageYr || 1) / 1e6);
  return {
    actsPerMyr: acts / myr,
    energyUnspent: W.energy ?? 0,
    style: playStyle(W),
    playerFrac: W.attribution?.player ?? 0,
  };
}

export function interventionDoc(W) {
  return (W.interventionLog || []).map((e) =>
    `- ${e.age || formatAge(e.t)} · **${e.tool}** @cell ${e.cell} · cost ${e.cost ?? 0} · ${e.expected || e.intent}`
  ).join('\n');
}
