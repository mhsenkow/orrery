// @provenance look
/** Orbit <-> Localview Descent Continuity test (Wave 2 #8).
 *  Verifies animated descent & orbit return vantage restoration, sun-offset
 *  cloud shadow sync, storm projection, herd/lineage ID continuity, and
 *  reduced-motion instant snap. */

import { W, generate, simTick } from '../world.js';
import { RULESETS } from '../rulesets.js';
import { unwrapPatch } from '../localview.js';
import {
  beginDescent, stepDescent, returnToOrbit, descentSnapshot,
  localCloudShadowOffset, stormsInPatch, syncedHerdsInPatch, easeInOutCubic,
} from './descentBridge.js';

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

generate(20260808, RULESETS[0]);
simTick(true);
const patch = unwrapPatch(100, 6);
const centerCell = patch.focus;

// 1. Easing curve bounds
ok('ease-bounds', easeInOutCubic(0) === 0 && easeInOutCubic(1) === 1 && Math.abs(easeInOutCubic(0.5) - 0.5) < 1e-6);

// 2. Animated descent & orbit return restores exact vantage
const S = { q: new Float32Array([0.1, 0.2, 0.0, 0.9746794]), camDist: 3.1, sunAng: 0.72, follow: { id: 77, lineageId: 12 } };
const d0 = beginDescent(S, W, { focusCell: centerCell, regionName: 'Amber Coast', nowMs: 1000 });
ok('descent-started', d0.descended && d0.phase === 'descending' && d0.herdId === 77 && d0.lineageId === 12);
const mid = stepDescent(S, 1260);
ok('descent-interpolates', mid.active && S.camDist < 3.1 && S.camDist > 1.58, `camDist=${S.camDist}`);
const done = stepDescent(S, 1600);
ok('descent-completes', !done.active && done.phase === 'local' && Math.abs(S.camDist - d0.targetCamDist) < 1e-4);

// Return to orbit restores origin camDist & quaternion
returnToOrbit(S, { nowMs: 2000 });
stepDescent(S, 2600);
const back = descentSnapshot();
ok('return-restores-orbit', !back.descended && back.phase === 'orbit' && Math.abs(S.camDist - 3.1) < 1e-4);
ok('return-restores-quat', Math.abs(S.q[1] - 0.2) < 1e-4);

// 3. Reduced-motion snaps immediately
beginDescent(S, W, { focusCell: centerCell, reducedMotion: true, nowMs: 3000 });
ok('reduced-motion-instant', descentSnapshot().phase === 'local' && S.camDist < 2.0);
returnToOrbit(S, { reducedMotion: true, nowMs: 3010 });
ok('reduced-motion-return', descentSnapshot().phase === 'orbit' && Math.abs(S.camDist - 3.1) < 1e-4);

// 4. Sun-offset cloud shadow continuity
W._sunDir = new Float32Array([0.8, 0.35, 0.48]);
const sh = localCloudShadowOffset(W, centerCell, 16);
ok('cloud-shadow-finite', Number.isFinite(sh.dx) && Number.isFinite(sh.dy) && sh.alpha >= 0 && sh.alpha <= 0.4);

// 5. Storm projection into local patch
W.storms = [{ id: 'st-1', name: 'Boreal', cell: centerCell, cat: 3, wind: 0.85, radius: 2 }];
const projected = stormsInPatch(W, patch);
ok('storm-projected', projected.length === 1 && projected[0].name === 'Boreal' && projected[0].cat === 3);

// 6. Named herd / lineage ID continuity
beginDescent(S, W, { focusCell: centerCell, herdId: 77, lineageId: 12, reducedMotion: true });
const herds = syncedHerdsInPatch([
  { id: 77, lineageId: 12, name: 'Herd Alpha', cell: centerCell, dead: false },
  { id: 99, lineageId: 5, name: 'Far Herd', cell: 999999, dead: false },
], patch);
ok('herd-continuity', herds.length === 1 && herds[0].followed === true && herds[0].name === 'Herd Alpha');

console.log(`descent: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
