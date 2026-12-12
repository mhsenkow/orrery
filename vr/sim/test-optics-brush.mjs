// @provenance look
/** Wave 2 (#2 & #4) Optics + GPU Brush Impulse & Decal test.
 *  Verifies zero-allocation ring buffer packing, decay lifecycle, preview decals,
 *  and GLSL optics shader chunk invariants. */

import {
  MAX_IMPULSES, IMPULSE_DURATION_S,
  emitSurfaceImpulse, setBrushPreview, clearSurfaceImpulses, packImpulseUniforms,
} from './brushImpulse.js';
import {
  OPTICS_UNIFORMS_GLSL, CLOUD_SHADOW_AND_BEER_LAMBERT_GLSL, BRUSH_IMPULSE_DECAL_GLSL,
} from '../glOptics.js';

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

clearSurfaceImpulses();
ok('empty-initial', packImpulseUniforms(10).activeCount === 0);

// Emit impulses and check zero-alloc packing & ring wrap
ok('emit-cell', emitSurfaceImpulse(42, 'meteor', 0.12, 10.0) === true);
ok('emit-invalid-cell-refused', emitSurfaceImpulse(-1, 'meteor', 0.12, 10.0) === false);
for (let i = 0; i < MAX_IMPULSES + 2; i++) {
  emitSurfaceImpulse(100 + i, i % 2 ? 'river' : 'seed', 0.09, 10.0 + i * 0.1);
}
const snap1 = packImpulseUniforms(10.8);
ok('ring-capped-at-max', snap1.activeCount === MAX_IMPULSES, `active=${snap1.activeCount}`);
ok('packed-finite', snap1.pos.every(Number.isFinite) && snap1.col.every(Number.isFinite));

// Decay after IMPULSE_DURATION_S
const snapExpired = packImpulseUniforms(10.0 + IMPULSE_DURATION_S + 2.0);
ok('impulses-expire-cleanly', snapExpired.activeCount === 0, `active=${snapExpired.activeCount}`);

// Preview decal set & clear
ok('preview-set', setBrushPreview(250, 0.15, 'raise', true) === true);
const p1 = packImpulseUniforms(11.0);
ok('preview-active', p1.previewCol[3] === 1 && Math.abs(p1.previewDecal[3] - 0.15) < 1e-6);
setBrushPreview(-1, 0, 'inspect', false);
ok('preview-cleared', packImpulseUniforms(11.0).previewCol[3] === 0);

// GLSL optics chunks expose required symbols
ok('glsl-uniforms', /uImpulsePos\[6\]/.test(OPTICS_UNIFORMS_GLSL) && /uBrushDecal/.test(OPTICS_UNIFORMS_GLSL));
ok('glsl-beer-lambert', /exp\(-zDepth \* sigmaA\)/.test(CLOUD_SHADOW_AND_BEER_LAMBERT_GLSL));
ok('glsl-cloud-shadow', /shadCloud/.test(CLOUD_SHADOW_AND_BEER_LAMBERT_GLSL) && /uField0/.test(CLOUD_SHADOW_AND_BEER_LAMBERT_GLSL));
ok('glsl-impulse-decal', /uImpulsePos\[i\]/.test(BRUSH_IMPULSE_DECAL_GLSL) && /uBrushCol/.test(BRUSH_IMPULSE_DECAL_GLSL));

console.log(`optics-brush: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
