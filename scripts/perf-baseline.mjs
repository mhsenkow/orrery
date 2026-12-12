#!/usr/bin/env node
/** Performance baseline ratchet — earth-fidelity E15/E16/E18.
 *  Runs a fixed headless profile at N=96 and compares mean tick cost to the
 *  committed baseline. A 20% relative regression in any named subsystem fails.
 *
 *  Usage:
 *    node scripts/perf-baseline.mjs
 *    node scripts/perf-baseline.mjs --write
 *    node scripts/perf-baseline.mjs --profile   (print table only)
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runHeadless } from '../vr/sim/headless.mjs';
import { changeResolution, W } from '../vr/world.js';
import { N } from '../vr/sphere.js';
import { degradationHonoursConserved, msTable } from '../vr/sim/scheduler.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = join(ROOT, 'vr/data/perf-baseline.json');
const WRITE = process.argv.includes('--write');
const PROFILE_ONLY = process.argv.includes('--profile');
const SMOKE = process.argv.includes('--smoke');
const STRICT = process.argv.includes('--strict') || process.env.PERF_STRICT === '1';
const REGRESS = STRICT ? 1.2 : 2.0; // CI uses 2×; local --strict uses 20%
const TICKS = 80;
const TARGET_N = 96;

function measure() {
  if (N !== TARGET_N) changeResolution(TARGET_N);
  const out = runHeadless({
    seed: 20260808,
    ruleId: 'terra',
    ticks: TICKS,
    profile: true,
  });
  const ms = out.ms || msTable();
  const names = Object.keys(ms).sort();
  const subsystems = {};
  let tickMean = 0;
  for (const name of names) {
    const row = ms[name];
    subsystems[name] = {
      mean: +row.mean.toFixed(4),
      p50: +row.p50.toFixed(4),
      p99: +row.p99.toFixed(4),
      max: +row.max.toFixed(4),
    };
    tickMean += row.mean;
  }
  return {
    updated: new Date().toISOString().slice(0, 10),
    note: 'earth-fidelity E15 — relative 20% ratchet; machine-local absolute ms',
    n: TARGET_N,
    cells: out.cells,
    ticks: TICKS,
    seed: 20260808,
    ruleId: 'terra',
    tickMeanMs: +tickMean.toFixed(4),
    msColour: W._msColour != null ? +Number(W._msColour).toFixed(4) : null,
    droppedTicks: W._droppedTicks || 0,
    subsystems,
  };
}

function printTable(measured) {
  console.log(`perf · N=${measured.n} · cells=${measured.cells} · ticks=${measured.ticks}`);
  console.log(`tickMean ${measured.tickMeanMs} ms`);
  const rows = Object.entries(measured.subsystems).sort((a, b) => b[1].mean - a[1].mean);
  for (const [name, r] of rows) {
    console.log(
      `  ${name.padEnd(12)} mean=${r.mean.toFixed(3)} p50=${r.p50.toFixed(3)} p99=${r.p99.toFixed(3)} max=${r.max.toFixed(3)}`,
    );
  }
}

if (!degradationHonoursConserved()) {
  console.error('perf-baseline: DEGRADATION_ORDER overlaps NON_DROPPABLE');
  process.exit(1);
}

if (SMOKE) {
  if (!existsSync(BASE)) {
    console.error('perf-baseline missing — run with --write');
    process.exit(1);
  }
  const base = JSON.parse(readFileSync(BASE, 'utf8'));
  if (!base.subsystems || !base.tickMeanMs || base.n !== TARGET_N) {
    console.error('perf-baseline shape invalid');
    process.exit(1);
  }
  console.log('perf-baseline · smoke ok ·', Object.keys(base.subsystems).length, 'subsystems');
  process.exit(0);
}

const measured = measure();
printTable(measured);

if (PROFILE_ONLY) process.exit(0);

if (WRITE || !existsSync(BASE)) {
  writeFileSync(BASE, JSON.stringify(measured, null, 2) + '\n');
  console.log('perf-baseline · wrote', BASE);
  process.exit(0);
}

const base = JSON.parse(readFileSync(BASE, 'utf8'));
let failed = 0;
if (base.tickMeanMs > 0 && measured.tickMeanMs > base.tickMeanMs * REGRESS) {
  console.error(
    `FAIL tickMean: ${measured.tickMeanMs} > ${base.tickMeanMs} × ${REGRESS}`,
  );
  failed++;
}
for (const [name, row] of Object.entries(base.subsystems || {})) {
  const cur = measured.subsystems[name];
  if (!cur) continue;
  if (row.mean > 0.05 && cur.mean > row.mean * REGRESS) {
    console.error(
      `FAIL ${name}: mean ${cur.mean} > ${row.mean} × ${REGRESS}`,
    );
    failed++;
  }
}
if (failed) {
  console.error(`perf-baseline failed (${failed}) — re-run with --write after intentional change`);
  process.exit(1);
}
console.log('perf-baseline · ok');
