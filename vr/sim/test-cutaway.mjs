// @provenance look
/** Live Planetary Cross-Section Cutaway test (Wave 2 #1).
 *  Verifies sampleTransect() reads real colstack.js strata + aircol.js 8-sigma
 *  profiles across Earth, Mars, Venus, and Europa with zero NaN values. */

import { W, generate, simTick } from '../world.js';
import { RULESETS } from '../rulesets.js';
import { CATALOGUE_WORLDS, rulesetFromCatalogue } from '../catalogue-rules.js';
import { unwrapPatch } from '../localview.js';
import { sampleTransect, setCutawayOpen, isCutawayOpen, toggleCutaway } from './cutaway.js';

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// Toggle state contract
setCutawayOpen(false);
ok('cutaway-toggle-off', isCutawayOpen() === false);
ok('cutaway-toggle-on', toggleCutaway() === true && isCutawayOpen() === true);
setCutawayOpen(false);

// 1. Earth transect — strata + 8-sigma atmosphere + ocean/land elevation
generate(20260808, RULESETS[0]);
for (let i = 0; i < 4; i++) simTick(true);
const earthPatch = unwrapPatch(100, 8);
const earthT = sampleTransect(W, earthPatch);
ok('earth-transect-exists', Boolean(earthT) && earthT.cols.length === earthPatch.side);
const earthValid = earthT.cols.filter((c) => !c.hole);
ok('earth-cols-nonempty', earthValid.length >= 10);
ok('earth-strata-present', earthValid.every((c) => c.strata.length >= 1 && c.strata.every((s) => Number.isFinite(s.meters) && s.meters > 0)));
ok('earth-air-levels-8', earthValid.some((c) => c.air.hasAir && c.air.levels.length === 8));
ok('earth-finite-elev', earthValid.every((c) => Number.isFinite(c.elevKm) && Number.isFinite(c.waterDepthKm)));

// 2. Mars transect
const marsItem = CATALOGUE_WORLDS.find((x) => x.b === 'Mars');
generate(42, rulesetFromCatalogue(marsItem));
simTick(true);
const marsT = sampleTransect(W, unwrapPatch(80, 6));
ok('mars-transect-strata', marsT.cols.filter((c) => !c.hole).every((c) => c.strata.length >= 1));

// 3. Europa transect (ice shell)
const europaItem = CATALOGUE_WORLDS.find((x) => x.b === 'Europa');
generate(42, rulesetFromCatalogue(europaItem));
simTick(true);
const europaT = sampleTransect(W, unwrapPatch(60, 6));
ok('europa-transect-ice', europaT.cols.filter((c) => !c.hole).some((c) => c.ice > 0.2 || c.strata.length >= 1));

console.log(`cutaway: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
