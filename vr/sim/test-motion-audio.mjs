// @provenance look
/** Wave 3 (#5 & #6) Motion Craft & Ecological Soundscape test.
 *  Verifies distance-driven gaits, anticipation/follow-through, turn-bank arcs,
 *  canopy sway distance fade, silhouette contrast rim probe, and 6-layer audio mix. */

import { W, generate, simTick } from '../world.js';
import { RULESETS } from '../rulesets.js';
import { advanceGait, canopySwayAtZoom, silhouetteContrast, silhouetteRimStyle } from './motionCraft.js';
import { computeSoundscapeMix } from './audioHealth.js';

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// 1. Distance-driven gait: stationary does NOT advance phase; movement DOES
const agent = { stride: 0.1, behav: 'forage', gaitPhase: 0 };
const idle = advanceGait(agent, 0, 0, 0.016);
ok('gait-no-foot-sliding', idle.stridePhase === 0 && idle.bobY === 0);
const walk = advanceGait(agent, 0.025, 0.15, 0.016);
ok('gait-advances-with-distance', walk.stridePhase > 1.5 && walk.bobY > 0);
ok('turn-bank-responds', Math.abs(walk.bankRad) > 0.01 && Math.abs(walk.bankRad) <= 0.38, `bank=${walk.bankRad}`);

// 2. Anticipation crouch on hunt & burst stretch on flee
agent.behav = 'hunt';
const huntFrame = advanceGait(agent, 0.005, 0.15, 0.016);
ok('hunt-anticipation-crouch', huntFrame.squash < 0.96, `squash=${huntFrame.squash}`);
agent.behav = 'flee';
const fleeFrame = advanceGait(agent, 0.04, 0.2, 0.016);
ok('flee-launch-stretch', fleeFrame.squash > 1.05, `squash=${fleeFrame.squash}`);

// 3. Canopy sway distance fade (zero at orbit/coarse zoom, alive at local zoom)
const farSway = canopySwayAtZoom(0.9, 8, 1.2);
const nearSway = canopySwayAtZoom(0.9, 40, 1.2);
ok('canopy-fade-calm-far', farSway.amp === 0 && farSway.dx === 0);
ok('canopy-fade-alive-near', nearSway.amp > 1.5 && Math.abs(nearSway.dx) > 0.5);

// 4. Silhouette readability probe
const lowC = silhouetteRimStyle([215, 220, 228], [235, 240, 246]);
const highC = silhouetteRimStyle([250, 250, 255], [10, 15, 25]);
ok('silhouette-detects-low-contrast', lowC.needed === true && lowC.stroke.includes('8,12,20'));
ok('silhouette-passes-high-contrast', highC.needed === false && silhouetteContrast([250, 250, 255], [10, 15, 25]) > 10);

// 5. Layered ecological health-readout soundscape
generate(20260808, RULESETS[0]);
simTick(true);
W.health = 0.85;
W.meanLife = 0.65;
const healthyMix = computeSoundscapeMix(W, 100);
ok('audio-healthy-fifth', healthyMix.chorusInterval === 'fifth' && healthyMix.chorusGain > 0.02);
ok('audio-healthy-low-stress', healthyMix.stressGain < 0.02);

W.health = 0.15;
const stressedMix = computeSoundscapeMix(W, 100);
ok('audio-stressed-tritone', stressedMix.chorusInterval === 'tritone' && stressedMix.stressGain > healthyMix.stressGain);

const prevAirless = W.rule.airless;
W.rule.airless = true;
const airlessMix = computeSoundscapeMix(W, 100);
W.rule.airless = prevAirless;
ok('audio-airless-silent', airlessMix.silence <= 0.03 && airlessMix.windGain < 0.005);

console.log(`motion-audio: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
