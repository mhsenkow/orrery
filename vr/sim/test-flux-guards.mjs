#!/usr/bin/env node
// @provenance look
/** Flux bus, conservation ledgers, full NaN guard, and strict W seal tests — Big Idea #13. */

import { W, generate, simTick, RULESETS } from '../world.js';
import {
  resetFlux,
  requestCellFlux,
  requestGasFlux,
  requestCarbonFlux,
  requestSeaLevelFlux,
  recordDeclaredFlux,
  flushAllFlux,
  fluxLedgerSnapshot,
} from './flux.js';
import { assertNoNaN, assertBudgets, ledgerResiduals } from './assert.js';
import { wrapWorldDebug, withOwner } from './worldGuard.js';

let passed = 0;
let failed = 0;

function ok(id, cond, detail = '') {
  if (cond) passed++;
  else {
    failed++;
    console.error(`  FAIL ${id}${detail ? ` — ${detail}` : ''}`);
  }
}

const terra = RULESETS.find((r) => r.id === 'terra') || RULESETS[0];
generate(42, { ...terra, landscape: 'auto' });
resetFlux();

// 1. Flux request/apply on spatial + scalar fields
const h0 = W.h[0];
const co2_0 = W.gases.CO2;
const sea0 = W.seaLevel;
const dic0 = W.carbon.oceanDIC;

requestCellFlux('h', 0, 0.05, 'test-sculpt');
requestGasFlux('CO2', 0.001, 'test-volcano');
requestCarbonFlux('oceanDIC', 0.02, 'test-carbon');
requestSeaLevelFlux(0.01, 'test-melt');
flushAllFlux(W);

ok('flux-cell-applied', Math.abs(W.h[0] - (h0 + 0.05)) < 1e-5);
ok('flux-gas-applied', Math.abs(W.gases.CO2 - (co2_0 + 0.001)) < 1e-7);
ok('flux-carbon-applied', Math.abs(W.carbon.oceanDIC - (dic0 + 0.02)) < 1e-7);
ok('flux-sea-applied', Math.abs(W.seaLevel - (sea0 + 0.01)) < 1e-6);

const snap = fluxLedgerSnapshot();
ok('flux-ledger-ticks', snap.ticks === 1);
ok('flux-ledger-source', (snap.bySource['gas.CO2:test-volcano'] || 0) > 0);
ok('flux-ledger-carbon-ext', Math.abs(snap.carbonExternal - 0.001) < 1e-7);

// Declared external flux accounts cleanly in ledgerResiduals
recordDeclaredFlux('water', 1.25, 'test-comet');
ok('flux-declared-water', fluxLedgerSnapshot().waterExternal >= 1.25);

// 2. Clean 30-tick Earth soak holds conservation budgets & zero NaNs
generate(42, { ...terra, landscape: 'auto' });
resetFlux();
for (let i = 0; i < 30; i++) simTick(true);
const b = assertBudgets(W);
const res = ledgerResiduals(W);
ok('soak-30-water-band', Math.abs(res.waterResidual) <= 0.11, `waterResidual=${res.waterResidual}`);
ok('soak-30-carbon-band', Math.abs(res.carbonResidual) <= 0.15, `carbonResidual=${res.carbonResidual}`);
ok('soak-30-budgets-ok', b.ok, b.warnings.join('; '));

// 3. Expanded assertNoNaN catches NaN in ANY curated float field (e.g. windU) + scalar
{
  const saved = W.windU[5];
  W.windU[5] = Number.NaN;
  let caught = false;
  try {
    assertNoNaN(W);
  } catch (e) {
    caught = /windU\[5\]/.test(String(e.message || e));
  }
  W.windU[5] = saved;
  ok('nan-guard-curated-field', caught);
}
{
  const saved = W.meanTemp;
  W.meanTemp = Number.NaN;
  let caught = false;
  try {
    assertNoNaN(W);
  } catch (e) {
    caught = /scalar meanTemp/.test(String(e.message || e));
  }
  W.meanTemp = saved;
  ok('nan-guard-scalar', caught);
}

// 4. Strict worldGuard P41 seal rejects ANY arbitrary unknown key (not just 4 hardcoded typos)
{
  const raw = { life: 0, year: 0, debugAssert: 'throw', _writeOwner: 'bio' };
  const g = wrapWorldDebug(raw, { seal: true, owners: true });

  let caughtArbitrary = false;
  try {
    g.totallyMadeUpField = 123;
  } catch (e) {
    caughtArbitrary = /P41/.test(String(e.message || e));
  }
  ok('guard-strict-seal-any-unknown', caughtArbitrary);

  let caughtNonOwner = false;
  try {
    withOwner(g, 'audio', () => {
      g.life = 0.5;
    });
  } catch (e) {
    caughtNonOwner = /P21/.test(String(e.message || e));
  }
  ok('guard-owner-reject', caughtNonOwner);

  let ownerAllowed = true;
  try {
    withOwner(g, 'bio', () => {
      g.life = 0.5;
    });
  } catch {
    ownerAllowed = false;
  }
  ok('guard-owner-allow', ownerAllowed && g.life === 0.5);
}

console.log(`flux-guards · ${passed} passed · ${failed} failed`);
process.exit(failed ? 1 : 0);
