// @provenance look
/** 12 Emergent Planetary Truths & Evolution Golden Gate (Wave 4 #12 & #15).
 *  Enforces briefs/observation-contract.md across Earth, Mars/Ares, Venus,
 *  Europa, Luna, and Daisyworld. */

import { W, generate, simTick } from '../world.js';
import { RULESETS } from '../rulesets.js';
import { CATALOGUE_WORLDS, rulesetFromCatalogue } from '../catalogue-rules.js';
import { DIR, NC } from '../sphere.js';
import { assertNoNaN } from './assert.js';
import { tempKOf } from './origin.js';
import { reservoirTick } from './cover.js';
import { extractUniforms } from './gpgpu/index.js';
import { FS_THERMAL } from './gpgpu/shaders.js';
import { evolutionGolden } from './evolve.js';
import { growthScaleForAge } from '../agents.js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const noNaN = (Wref) => {
  const prev = Wref.debugAssert;
  Wref.debugAssert = 'throw';
  try { assertNoNaN(Wref); return true; } catch { return false; } finally { Wref.debugAssert = prev; }
};

const byCat = (name) => rulesetFromCatalogue(CATALOGUE_WORLDS.find((x) => x.b === name));

// --- Truths 1–4: Earth temperate equilibrium, equator-pole gradient, inland cryosphere, O2/CO2 ---
generate(20260808, RULESETS[0]);
for (let i = 0; i < 8; i++) simTick(true);

const earthMeanK = 220 + (W.meanTemp || 0) * 120;
ok('T1-earth-temperate', earthMeanK >= 265 && earthMeanK <= 315 && W.landFrac > 0.15 && W.landFrac < 0.6, `meanK=${earthMeanK.toFixed(1)} land=${W.landFrac?.toFixed(2)}`);

let eqSum = 0, eqN = 0, polSum = 0, polN = 0, coldInlandMaxIce = 0;
for (let c = 0; c < NC; c++) {
  const lat = Math.abs(DIR[c * 3 + 1]);
  const tk = tempKOf(W, c);
  if (lat < 0.25) { eqSum += tk; eqN++; }
  else if (lat > 0.85) { polSum += tk; polN++; }
  if (W.h[c] >= W.seaLevel && lat > 0.72 && W.iceLand[c] > coldInlandMaxIce) {
    coldInlandMaxIce = W.iceLand[c];
  }
}
const eqPolDeltaK = (eqSum / Math.max(1, eqN)) - (polSum / Math.max(1, polN));
ok('T2-earth-eq-pole-gradient', eqPolDeltaK > 4, `deltaK=${eqPolDeltaK.toFixed(1)}`);
ok('T3-earth-inland-cryosphere', W.iceFrac >= 0.01 && W.iceFrac <= 0.45 && coldInlandMaxIce > 0.15, `iceFrac=${W.iceFrac?.toFixed(3)} maxInland=${coldInlandMaxIce.toFixed(2)}`);
ok('T4-earth-atmosphere-o2-n2', W.gases.O2 >= 0.14 && W.gases.O2 <= 0.30 && W.gases.N2 >= 0.60, `O2=${W.gases.O2?.toFixed(3)} N2=${W.gases.N2?.toFixed(3)}`);
ok('T12a-earth-no-nan', noNaN(W) === true);

// --- Truths 5–6: Mars/Ares winter CO2 freeze-out & equinox/summer column recovery ---
const marsRule = byCat('Mars');
generate(11, marsRule);
W.season = -Math.PI / 2; // NH winter solstice
for (let i = 0; i < 16; i++) reservoirTick(W);
const marsWinScale = W._atmScale;
ok('T5-mars-winter-freezeout', marsWinScale < 0.92 && marsWinScale > 0.65, `winScale=${marsWinScale?.toFixed(3)}`);

W.season = 0; // Equinox — solar illumination warms polar night cap
for (let i = 0; i < 16; i++) reservoirTick(W);
const marsEqScale = W._atmScale;
ok('T6-mars-summer-recovery', marsEqScale > marsWinScale + 0.04 && marsEqScale <= 1.08, `win=${marsWinScale?.toFixed(3)} eq=${marsEqScale?.toFixed(3)}`);
ok('T12b-mars-no-nan', noNaN(W) === true);

// --- Truth 7: Venus thick-air greenhouse & GPGPU parity uniform ---
const venusRule = byCat('Venus');
generate(13, venusRule);
for (let i = 0; i < 4; i++) simTick(true);
const venusU = extractUniforms(W);
ok('T7-venus-thick-air-parity', (venusRule.surfacePressureBar || 0) > 50 && venusU.thickAir > 0.85 && /uThickAir/.test(FS_THERMAL), `P=${venusRule.surfacePressureBar} thickAir=${venusU.thickAir}`);
ok('T12c-venus-no-nan', noNaN(W) === true);

// --- Truth 8: Europa cryogenic ice shell ---
const europaRule = byCat('Europa');
generate(17, europaRule);
simTick(true);
ok('T8-europa-ice-shell', Boolean(W._iceShell) && W.shellLid && W.shellLid[0] > 0.1, `shell=${W._shellKind}`);

// --- Truth 9: Luna airless zero-precip ---
const lunaRule = byCat('Luna');
generate(19, lunaRule);
simTick(true);
ok('T9-luna-airless', Boolean(W.rule.airless) && W.precip.every((p) => p === 0));

// --- Truth 10: Daisyworld albedo thermoregulation ---
const daisyRule = RULESETS.find((r) => r.daisyworld);
generate(42, daisyRule);
for (let i = 0; i < 12; i++) simTick(true);
let bSum = 0, wSum = 0;
for (let c = 0; c < NC; c++) { bSum += W.blackDaisy[c] || 0; wSum += W.whiteDaisy[c] || 0; }
ok('T10-daisyworld-alive', (bSum + wSum) > 5, `black=${bSum.toFixed(1)} white=${wSum.toFixed(1)}`);

// --- Truth 11: Single-writer lifeClass + continuous creature growth + evolutionGolden ---
const g0 = growthScaleForAge(0, 18);
const gMid = growthScaleForAge(9, 18);
const gAdult = growthScaleForAge(18, 18);
const gElder = growthScaleForAge(40, 18);
ok('T11a-continuous-growth', g0 < gMid && gMid < gAdult && gAdult <= gElder && g0 >= 0.45 && gElder <= 1.12, `${g0.toFixed(2)}<${gMid.toFixed(2)}<${gAdult.toFixed(2)}<=${gElder.toFixed(2)}`);

const DIR_HERE = dirname(fileURLToPath(import.meta.url));
const bioSrc = readFileSync(join(DIR_HERE, 'bio.js'), 'utf8');
const earthSrc = readFileSync(join(DIR_HERE, 'earth.js'), 'utf8');
const worldSrc = readFileSync(join(DIR_HERE, '..', 'world.js'), 'utf8');
ok('T11b-single-writer-lifeclass', !/W\.unlockedClass\s*=/.test(bioSrc) && !/W\.unlockedClass\s*=/.test(earthSrc) && !/W\.unlockedClass\s*=/.test(worldSrc));

generate(42, { ...RULESETS[0], deepTime: true });
const eg1 = evolutionGolden(W, 6);
generate(42, { ...RULESETS[0], deepTime: true });
const eg2 = evolutionGolden(W, 6);
ok('T11c-evolution-golden-deterministic', eg1.hash === eg2.hash && eg1.unlockedClass >= 0 && eg1.unlockedClass <= 7, `h1=${eg1.hash} h2=${eg2.hash}`);

console.log(`truths: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
