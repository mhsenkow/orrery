// @provenance look
/** Zero-allocation GPU surface impulse ripples & brush preview decal state (Wave 2 #4).
 *  Packs up to MAX_IMPULSES geodesic ripple rings + 1 active feathered preview
 *  disc into flat Float32Arrays for direct WebGL2 uniform upload. */

import { DIR, NC } from '../sphere.js';
import { clamp } from '../math.js';

export const MAX_IMPULSES = 6;
export const IMPULSE_DURATION_S = 1.85;

const _impDirT0 = new Float32Array(MAX_IMPULSES * 4);   // (dx, dy, dz, t0)
const _impColRad = new Float32Array(MAX_IMPULSES * 4);  // (r, g, b, radiusRad)
const _packedPos = new Float32Array(MAX_IMPULSES * 4);  // (dx, dy, dz, age01)
const _packedCol = new Float32Array(MAX_IMPULSES * 4);  // (r, g, b, radiusRad)
const _previewDecal = new Float32Array(4);              // (dx, dy, dz, radiusRad)
const _previewCol = new Float32Array(4);                // (r, g, b, active01)
let _cursor = 0;

const monoSec = () => (typeof performance !== 'undefined' ? performance.now() * 0.001 : 0);

const TOOL_PALETTE = Object.freeze({
  meteor: [1.0, 0.36, 0.16],
  ignite: [1.0, 0.44, 0.14],
  volcano: [1.0, 0.32, 0.12],
  plume: [0.98, 0.46, 0.18],
  nuke: [1.0, 0.72, 0.25],
  raise: [0.96, 0.78, 0.36],
  lower: [0.85, 0.64, 0.34],
  smooth: [0.76, 0.78, 0.86],
  sharpen: [0.96, 0.82, 0.42],
  flatten: [0.78, 0.82, 0.88],
  river: [0.28, 0.80, 0.98],
  ice: [0.62, 0.90, 1.0],
  rain: [0.34, 0.78, 0.98],
  co2: [0.95, 0.62, 0.28],
  solar: [1.0, 0.92, 0.56],
  seed: [0.34, 0.92, 0.52],
  bloom: [0.42, 0.96, 0.56],
  life: [0.34, 0.92, 0.52],
  default: [0.58, 0.82, 1.0],
});

function colorForTool(toolId) {
  return TOOL_PALETTE[toolId] || TOOL_PALETTE.default;
}

function resolveDir(cellOrDir) {
  if (typeof cellOrDir === 'number') {
    const c = cellOrDir | 0;
    if (c < 0 || c >= NC) return null;
    const o = c * 3;
    return [DIR[o], DIR[o + 1], DIR[o + 2]];
  }
  if (cellOrDir && cellOrDir.length >= 3) {
    const len = Math.hypot(cellOrDir[0], cellOrDir[1], cellOrDir[2]) || 1;
    return [cellOrDir[0] / len, cellOrDir[1] / len, cellOrDir[2] / len];
  }
  return null;
}

/** Emit a new geodesic shockwave / ripple ring on the globe shader. */
export function emitSurfaceImpulse(cellOrDir, toolId = 'default', radiusRad = 0.08, nowSec = monoSec()) {
  const d = resolveDir(cellOrDir);
  if (!d) return false;
  const slot = _cursor % MAX_IMPULSES;
  _cursor++;
  const off = slot * 4;
  _impDirT0[off] = d[0];
  _impDirT0[off + 1] = d[1];
  _impDirT0[off + 2] = d[2];
  _impDirT0[off + 3] = nowSec;
  const col = colorForTool(toolId);
  _impColRad[off] = col[0];
  _impColRad[off + 1] = col[1];
  _impColRad[off + 2] = col[2];
  _impColRad[off + 3] = clamp(Number.isFinite(radiusRad) ? radiusRad : 0.08, 0.02, 0.65);
  return true;
}

/** Update the live GPU brush preview decal (zero geometry rebuild). */
export function setBrushPreview(cellOrDir, radiusRad = 0.08, toolId = 'default', active = true) {
  if (!active || cellOrDir == null || (typeof cellOrDir === 'number' && cellOrDir < 0)) {
    _previewCol[3] = 0;
    return false;
  }
  const d = resolveDir(cellOrDir);
  if (!d) {
    _previewCol[3] = 0;
    return false;
  }
  const col = colorForTool(toolId);
  _previewDecal[0] = d[0];
  _previewDecal[1] = d[1];
  _previewDecal[2] = d[2];
  _previewDecal[3] = clamp(Number.isFinite(radiusRad) ? radiusRad : 0.08, 0.015, 0.6);
  _previewCol[0] = col[0];
  _previewCol[1] = col[1];
  _previewCol[2] = col[2];
  _previewCol[3] = 1;
  return true;
}

export function clearSurfaceImpulses() {
  _impDirT0.fill(0);
  _impColRad.fill(0);
  _packedPos.fill(0);
  _packedCol.fill(0);
  _previewDecal.fill(0);
  _previewCol.fill(0);
  _cursor = 0;
}

/** Zero-allocation uniform packer for WebGL2 drawScene(). */
export function packImpulseUniforms(nowSec = monoSec()) {
  let activeCount = 0;
  for (let i = 0; i < MAX_IMPULSES; i++) {
    const off = i * 4;
    const t0 = _impDirT0[off + 3];
    const age = t0 > 0 ? (nowSec - t0) / IMPULSE_DURATION_S : 2;
    if (age >= 0 && age < 1) {
      _packedPos[off] = _impDirT0[off];
      _packedPos[off + 1] = _impDirT0[off + 1];
      _packedPos[off + 2] = _impDirT0[off + 2];
      _packedPos[off + 3] = age;
      _packedCol[off] = _impColRad[off];
      _packedCol[off + 1] = _impColRad[off + 1];
      _packedCol[off + 2] = _impColRad[off + 2];
      _packedCol[off + 3] = _impColRad[off + 3];
      activeCount++;
    } else {
      _packedPos[off] = 0;
      _packedPos[off + 1] = 0;
      _packedPos[off + 2] = 0;
      _packedPos[off + 3] = 0;
      _packedCol[off + 3] = 0;
    }
  }
  return {
    pos: _packedPos,
    col: _packedCol,
    previewDecal: _previewDecal,
    previewCol: _previewCol,
    activeCount,
  };
}
