/** WebGL2 rendering: planet, atmosphere, clouds, extruded entities. */

import { m4, m4ident, m4mul, m4trs, m3fromM4rot, clamp, lerp, showErr } from './math.js';
import { N, NF, NC, warp, facePoint, dirToCell, sampleFaceField, cellAt, DIR, NBR, cellSizeKm } from './sphere.js';
import { W } from './world.js';
import { ENT } from './agents.js';
import { lifeRGB, oceanLifeRGB, GUILD_RGB, dominantGuildAt } from './sim/lifeColour.js';
import { GUILDS } from './sim/redox.js';
import { BIOMES } from './sim/ecology.js';
import { GROUND, presentTime, tidePhase, waterStage, hash01, wearAt } from './sim/present.js';
import { usesWhittakerCover } from './sim/planetKind.js';
import { getSpriteAtlas, ATLAS_COLS, morphAtlasDirty } from './sprites.js';
import { buildTransmittanceLUT, uploadScatterLUT, buildMultipleScatterLUT, updateScatterLUT } from './sim/scatter.js';
import { applyOverlay } from './sim/overlay.js';
import { fillFlowStreaks } from './sim/flowviz.js';
import { fillLifeMarks } from './sim/lifeFront.js';
import { isPinnedEarth } from './sim/ruleMode.js';
import { updateIsoline, fillRiverLines } from './sim/isoline.js';
import { flightArcPoints } from './sim/flightGeom.js';
import { BRUSH } from './sim/god/brush.js'; import { OPTICS_UNIFORMS_GLSL, CLOUD_SHADOW_AND_BEER_LAMBERT_GLSL, BRUSH_IMPULSE_DECAL_GLSL } from './glOptics.js'; import { packImpulseUniforms } from './sim/brushImpulse.js';
import { localSeaLevel, isSubmerged } from './sim/cellSurface.js';
import { wantsRings } from './sim/plevel.js';
import { meshForEntity } from './sim/mesh.js';
import { initGpgpu } from './sim/gpgpu/index.js';
import { slotWorldPos, tickTable } from './sim/orreryTable.js';
import { illuminantGain, starTeffOf, isSunTeff } from './sim/illum.js';
import { blackbodyRgb } from './sim/exophysics.js';

export let gl = null;
export let canvas = null;

import { compilePrograms } from './glPrograms.js';
import { bakeCellColours } from './planetPalette.js';
import { drawScenePass } from './scenePass.js';

function upload(b, arr, usage) {
  gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, arr, usage || gl.STATIC_DRAW);
}

/* ---------- geometry lattice (globe mesh can be finer than sim N) ---------- */
export const GLOBE_SUBD_ALLOWED = [1, 2, 3, 4];
/** Cap globe lattice edge. 768 → ~3.5M verts; RAM is fine, draw cost is the limit. */
export const MAX_GN = 768;
export let GLOBE_SUBD = 3;
let GN = N * GLOBE_SUBD;
let GNV = 6 * (GN + 1) * (GN + 1);
let GVPF = (GN + 1) * (GN + 1);
let _cellDat = new Uint8Array(NC * 4);
let vMix0, vMix1, vMix2, vMix3;
let vMixC0, vMixC1, vMixC2, vMixC3;

export function globeN() { return GN; }
export function globeVertexCount() { return GNV; }
export function effectiveGlobeSubd(n = N) {
  return Math.max(1, Math.round(Math.min(n * GLOBE_SUBD, MAX_GN) / n));
}

/** Clamp globe mesh when sim N × subd would exceed MAX_GN. */
export function recommendGlobeSubd(n = N) {
  if (n * 3 > MAX_GN) return n * 2 > MAX_GN ? 1 : 2;
  if (n >= 256) return 2;
  if (n >= 128) return 2;
  if (n >= 64) return 3;
  return 3;
}

export function setGlobeSubd(subd) {
  const s = GLOBE_SUBD_ALLOWED.includes(subd) ? subd : GLOBE_SUBD;
  if (s === GLOBE_SUBD) return s;
  GLOBE_SUBD = s;
  buildLatticeArrays();
  return s;
}

export let vDir = new Float32Array(GNV * 3);
export let vCell = new Int32Array(GNV);
export let vPos = new Float32Array(GNV * 3);
export let vNrm = new Float32Array(GNV * 3);
export let vDat = new Uint8Array(GNV * 4);
/** Per-vertex atlas UV into field textures (6N × N). Next backlog gbuf. */
export let vFieldUV = new Float32Array(GNV * 2);
let vFace = new Uint8Array(GNV);
let vGridI = new Uint16Array(GNV);
let vGridJ = new Uint16Array(GNV);
export let vIdx;

const GUILD_INDEX = Object.fromEntries(GUILDS.map((g, i) => [g.id, i]));
/** Guttered atlas: each face is (N+2)×(N+2) so LINEAR never blends across a seam. */
export let FACE_STRIDE = N + 2;
export let FIELD_W = 6 * FACE_STRIDE;
export let FIELD_H = N + 2;
let fieldTex0 = null, fieldTex1 = null, fieldTex2 = null;
let fieldPix0 = null, fieldPix1 = null, fieldPix2 = null;
let bufFieldUV = null;
let scatterTex = null;
let scatterMsTex = null;
let scatterLut = null;
export let overlayMode = 'none';
export function setOverlayMode(m) { overlayMode = m || 'none'; }

let _flowBuf = null;
let _lifeMarkBuf = null;
let FLOW_COUNT = 0;
let COAST_COUNT = 0;
let RIVER_LINE_COUNT = 0;
let FLIGHT_LINE_COUNT = 0;
let WARHEAD_PT_COUNT = 0;
let IX_HEAD_COUNT = 0;
let SPECTER_SEG_COUNT = 0;
let SPECTER_PT_COUNT = 0;
let ORIGIN_PT_COUNT = 0;
let _flightTrailRGB = [0.45, 0.92, 1.0];
let _isoBufTick = -1;
let _riverScratch = null;
let _warheadCells = null;
let _plumeCells = null;
let _reentryCells = null;
let _mushroomAmt = null;
let _mushroomCore = null;
let _bfsSeen = null;
let _bfsQ = null;

let weldGroups = [];

function u8round(x) {
  return x < 0 ? 0 : x > 255 ? 255 : (x + 0.5) | 0;
}

const BAYER4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

function ditherU8(x, k) {
  const d = (BAYER4[((vGridJ[k] & 3) << 2) | (vGridI[k] & 3)] + 0.5) / 16 - 0.5;
  return u8round(x + d);
}

function bindVertexMix() {
  vMix0 = new Float32Array(GNV);
  vMix1 = new Float32Array(GNV);
  vMix2 = new Float32Array(GNV);
  vMix3 = new Float32Array(GNV);
  vMixC0 = new Uint32Array(GNV);
  vMixC1 = new Uint32Array(GNV);
  vMixC2 = new Uint32Array(GNV);
  vMixC3 = new Uint32Array(GNV);
  for (let k = 0; k < GNV; k++) {
    const f = vFace[k], gi = vGridI[k], gj = vGridJ[k];
    const ci = (gi / GN) * N - 0.5;
    const cj = (gj / GN) * N - 0.5;
    const i0 = Math.floor(ci);
    const j0 = Math.floor(cj);
    const fu = ci - i0;
    const fv = cj - j0;
    vMixC0[k] = cellAt(f, i0, j0);
    vMixC1[k] = cellAt(f, i0 + 1, j0);
    vMixC2[k] = cellAt(f, i0, j0 + 1);
    vMixC3[k] = cellAt(f, i0 + 1, j0 + 1);
    vMix0[k] = (1 - fu) * (1 - fv);
    vMix1[k] = fu * (1 - fv);
    vMix2[k] = (1 - fu) * fv;
    vMix3[k] = fu * fv;
  }
}

function spreadVertexDat() {
  for (let k = 0; k < GNV; k++) {
    const o = k << 2;
    const b0 = vMixC0[k] << 2;
    const b1 = vMixC1[k] << 2;
    const b2 = vMixC2[k] << 2;
    const b3 = vMixC3[k] << 2;
    const w0 = vMix0[k], w1 = vMix1[k], w2 = vMix2[k], w3 = vMix3[k];
    vDat[o] = ditherU8(w0 * _cellDat[b0] + w1 * _cellDat[b1] + w2 * _cellDat[b2] + w3 * _cellDat[b3], k);
    vDat[o + 1] = ditherU8(w0 * _cellDat[b0 + 1] + w1 * _cellDat[b1 + 1] + w2 * _cellDat[b2 + 1] + w3 * _cellDat[b3 + 1], k);
    vDat[o + 2] = ditherU8(w0 * _cellDat[b0 + 2] + w1 * _cellDat[b1 + 2] + w2 * _cellDat[b2 + 2] + w3 * _cellDat[b3 + 2], k);
    vDat[o + 3] = ditherU8(w0 * _cellDat[b0 + 3] + w1 * _cellDat[b1 + 3] + w2 * _cellDat[b2 + 3] + w3 * _cellDat[b3 + 3], k);
  }
}

function buildLatticeArrays() {
  GN = Math.min(N * GLOBE_SUBD, MAX_GN);
  GNV = 6 * (GN + 1) * (GN + 1);
  GVPF = (GN + 1) * (GN + 1);
  _cellDat = new Uint8Array(NC * 4);
  vDir = new Float32Array(GNV * 3);
  vCell = new Int32Array(GNV);
  vPos = new Float32Array(GNV * 3);
  vNrm = new Float32Array(GNV * 3);
  vDat = new Uint8Array(GNV * 4);
  vFieldUV = new Float32Array(GNV * 2);
  vFace = new Uint8Array(GNV);
  vGridI = new Uint16Array(GNV);
  vGridJ = new Uint16Array(GNV);
  FIELD_W = 6 * (N + 2);
  FIELD_H = N + 2;
  FACE_STRIDE = N + 2;
  const p = [0, 0, 0];
  let k = 0;
  for (let f = 0; f < 6; f++) for (let j = 0; j <= GN; j++) for (let i = 0; i <= GN; i++, k++) {
    const s = i / GN * 2 - 1, t = j / GN * 2 - 1;
    facePoint(f, warp(s), warp(t), p);
    vDir[k * 3] = p[0]; vDir[k * 3 + 1] = p[1]; vDir[k * 3 + 2] = p[2];
    vFace[k] = f;
    vGridI[k] = i;
    vGridJ[k] = j;
    const c = dirToCell(p[0], p[1], p[2]);
    vCell[k] = c;
    const ci = (i / GN) * N;
    const cj = (j / GN) * N;
    vFieldUV[k * 2] = (f * FACE_STRIDE + 1 + ci) / FIELD_W;
    vFieldUV[k * 2 + 1] = (1 + cj) / FIELD_H;
  }
  const idx = new Uint32Array(6 * GN * GN * 6);
  let m = 0;
  for (let f = 0; f < 6; f++) {
    const o = f * GVPF;
    for (let j = 0; j < GN; j++) for (let i = 0; i < GN; i++) {
      const a = o + j * (GN + 1) + i, b = a + 1, c = a + (GN + 1), d = c + 1;
      idx[m++] = a; idx[m++] = b; idx[m++] = c;
      idx[m++] = b; idx[m++] = d; idx[m++] = c;
    }
  }
  vIdx = idx;
  // Weld groups
  const map = new Map(), out = [];
  for (let f = 0; f < 6; f++) for (let j = 0; j <= GN; j++) for (let i = 0; i <= GN; i++) {
    if (i !== 0 && i !== GN && j !== 0 && j !== GN) continue;
    const kk = f * GVPF + j * (GN + 1) + i;
    const key = Math.round(vDir[kk * 3] * 1e6) + ',' + Math.round(vDir[kk * 3 + 1] * 1e6) + ',' + Math.round(vDir[kk * 3 + 2] * 1e6);
    let a = map.get(key);
    if (!a) { a = []; map.set(key, a); }
    a.push(kk);
  }
  for (const a of map.values()) if (a.length > 1) out.push(a);
  weldGroups = out;
  bindVertexMix();
}

buildLatticeArrays();

/** Remesh planet after setResolution(N). Reallocates GPU buffers. */
export function remeshPlanet() {
  buildLatticeArrays();
  if (!gl || !buf) return;
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.idx);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, vIdx, gl.STATIC_DRAW);
  upload(buf.pos, vPos);
  upload(buf.nrm, vNrm);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.dat);
  gl.bufferData(gl.ARRAY_BUFFER, vDat.byteLength, gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.fieldUV);
  gl.bufferData(gl.ARRAY_BUFFER, vFieldUV, gl.STATIC_DRAW);
  fieldPix0 = new Uint8Array(FIELD_W * FIELD_H * 4);
  fieldPix1 = new Uint8Array(FIELD_W * FIELD_H * 4);
  fieldPix2 = new Uint8Array(FIELD_W * FIELD_H * 4);
  for (const tex of [fieldTex0, fieldTex1, fieldTex2]) {
    if (!tex) continue;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, FIELD_W, FIELD_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }
  buildCloudMesh();
  rebuildScatterLUTs();
  rebuildGeometry();
  refreshColours(1);
}

/** Rebuild transmittance / multi-scatter from current atmosphere knobs. */
export function rebuildScatterLUTs(opts = {}) {
  if (!gl) return;
  const pack = {
    size: 32,
    ozone: opts.ozone ?? (W.ozone || 0.3),
    aerosol: opts.aerosol ?? Math.min(1, (W.gases?.dust || 0) + (W.gases?.sulphate || 0) * 2),
    albedo: opts.albedo || [0.2, 0.22, 0.2],
  };
  scatterLut = buildTransmittanceLUT(pack);
  const ms = buildMultipleScatterLUT(pack);
  if (scatterTex) updateScatterLUT(gl, scatterTex, scatterLut);
  else scatterTex = uploadScatterLUT(gl, scatterLut);
  if (scatterMsTex) updateScatterLUT(gl, scatterMsTex, ms);
  else scatterMsTex = uploadScatterLUT(gl, ms);
}

/** Decay envelope for `W.climVisual` pulses from climate levers. */
function climVisualBoost(S) {
  const cv = W.climVisual;
  if (!cv || !cv.until) return { warm: 0, cool: 0 };
  const t = S?._t || (typeof performance !== 'undefined' ? performance.now() : 0);
  if (t >= cv.until) return { warm: 0, cool: 0 };
  const fade = clamp((cv.until - t) / 5500, 0, 1);
  const a = (cv.amt || 0.3) * fade;
  if (cv.warm < 0) return { warm: 0, cool: a };
  if (cv.warm > 0) return { warm: a, cool: 0 };
  return { warm: a * 0.45, cool: a * 0.25 };
}

/* ---------- sprites / atlas ---------- */
function buildAtlas() {
  return getSpriteAtlas();
}

/* ---------- programs / buffers ---------- */
let planetProg, atmoProg, cloudProg, entProg, meshProg, starProg, flatProg, healthProg, bodyProg;
let buf, atlasTex, SPH_COUNT = 0, GRID_COUNT = 0, CELL_GRID_COUNT = 0, NSTAR = 1400, CLOUD_COUNT = 0;
/** Shared exposure — the surface, the shell and the moon must agree or the
 *  limb clips to white where two differently-scaled images overlap. */
let _exposure = 1;
const MVP = m4(), MODEL = m4(), NRM = new Float32Array(9), TMP = m4();
const _TMP2 = m4(), _TMP3 = m4();
const _defaultSun = new Float32Array([1, 0, 0]);
let _cellGrid = null;
let _localRim = null;
let LOCAL_RIM_COUNT = 0;
let _localSet = null;
let _localDist = null;
let _localFocus = -1;
let _localHover = -1;
let _localWash = false;
let _localRimOn = false;
let _localKey = '';
let _guildHL = null;
const WASH_FEATHER_KM = 150;

function paintLocalDist(set) {
  if (!_localDist || _localDist.length !== NC) _localDist = new Float32Array(NC);
  _localDist.fill(1e6);
  if (!set || !set.size) return;
  const q = [];
  for (const c of set) {
    _localDist[c] = 0;
    q.push(c);
  }
  const km = cellSizeKm();
  const cap = WASH_FEATHER_KM + km;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi];
    const d = _localDist[c];
    if (d >= cap) continue;
    for (let k = 0; k < 4; k++) {
      const n = NBR[c * 4 + k];
      const nd = d + km;
      if (nd < _localDist[n]) {
        _localDist[n] = nd;
        q.push(n);
      }
    }
  }
}
let ORBIT_AXIS_COUNT = 0;
let ORBIT_EQ_COUNT = 0;
let ORBIT_ECL_COUNT = 0;
let _orbitOblKey = NaN;

/** Highlight cells dominated by a redox guild (Lab tower hover). */
export function setGuildHighlight(guildId) {
  _guildHL = guildId || null;
}

export function setLocalHover(cell) {
  _localHover = cell | 0;
}

/** Build spin-axis + equator + ecliptic line overlays for a given obliquity. */
function ensureOrbitGuides(obliquity) {
  const key = ((obliquity * 1000) | 0);
  if (key === _orbitOblKey && buf.orbitAxis) return;
  _orbitOblKey = key;
  const ε = obliquity || 0;
  // Spin axis (mesh poles = ±Y)
  const axis = new Float32Array([0, -1.42, 0, 0, 1.42, 0]);
  ORBIT_AXIS_COUNT = 2;
  // Equator in model XZ
  const N = 64;
  const eq = new Float32Array(N * 6);
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2;
    const a1 = ((i + 1) / N) * Math.PI * 2;
    const o = i * 6;
    const r = 1.06;
    eq[o] = Math.cos(a0) * r; eq[o + 1] = 0; eq[o + 2] = Math.sin(a0) * r;
    eq[o + 3] = Math.cos(a1) * r; eq[o + 4] = 0; eq[o + 5] = Math.sin(a1) * r;
  }
  ORBIT_EQ_COUNT = N * 2;
  // Ecliptic ring: plane whose normal is tilted by ε from spin axis
  // n = (sin ε, cos ε, 0); basis u = (-cos ε, sin ε, 0), v = (0,0,1)
  const s = Math.sin(ε), c = Math.cos(ε);
  const ux = -c, uy = s, uz = 0;
  const vx = 0, vy = 0, vz = 1;
  const ecl = new Float32Array(N * 6);
  const re = 1.12;
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2;
    const a1 = ((i + 1) / N) * Math.PI * 2;
    const o = i * 6;
    ecl[o] = (ux * Math.cos(a0) + vx * Math.sin(a0)) * re;
    ecl[o + 1] = (uy * Math.cos(a0) + vy * Math.sin(a0)) * re;
    ecl[o + 2] = (uz * Math.cos(a0) + vz * Math.sin(a0)) * re;
    ecl[o + 3] = (ux * Math.cos(a1) + vx * Math.sin(a1)) * re;
    ecl[o + 4] = (uy * Math.cos(a1) + vy * Math.sin(a1)) * re;
    ecl[o + 5] = (uz * Math.cos(a1) + vz * Math.sin(a1)) * re;
  }
  ORBIT_ECL_COUNT = N * 2;
  if (!buf.orbitAxis) {
    buf.orbitAxis = gl.createBuffer();
    buf.orbitEq = gl.createBuffer();
    buf.orbitEcl = gl.createBuffer();
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.orbitAxis);
  gl.bufferData(gl.ARRAY_BUFFER, axis, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.orbitEq);
  gl.bufferData(gl.ARRAY_BUFFER, eq, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.orbitEcl);
  gl.bufferData(gl.ARRAY_BUFFER, ecl, gl.STATIC_DRAW);
}

let RING_COUNT = 0;
let _ringsOn = false;

/** Equatorial line annulus — Cassini gap as a missing band. Cheap, Saturn only. */
function ensureRings(on) {
  if (on === _ringsOn && buf.rings) return;
  _ringsOn = on;
  if (!on) { RING_COUNT = 0; return; }
  const N = 96;
  const bands = [[1.22, 1.52], [1.58, 1.92]];
  const segs = bands.length * N * 4;
  const ring = new Float32Array(segs * 6);
  let w = 0;
  for (const [r0, r1] of bands) {
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * Math.PI * 2;
      const a1 = ((i + 1) / N) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      ring[w++] = c0 * r0; ring[w++] = 0; ring[w++] = s0 * r0;
      ring[w++] = c1 * r0; ring[w++] = 0; ring[w++] = s1 * r0;
      ring[w++] = c0 * r1; ring[w++] = 0; ring[w++] = s0 * r1;
      ring[w++] = c1 * r1; ring[w++] = 0; ring[w++] = s1 * r1;
      const t = 0.35;
      const rm = r0 + (r1 - r0) * t;
      const rn = r0 + (r1 - r0) * (1 - t);
      ring[w++] = c0 * rm; ring[w++] = 0; ring[w++] = s0 * rm;
      ring[w++] = c1 * rm; ring[w++] = 0; ring[w++] = s1 * rm;
      ring[w++] = c0 * rn; ring[w++] = 0; ring[w++] = s0 * rn;
      ring[w++] = c1 * rn; ring[w++] = 0; ring[w++] = s1 * rn;
    }
  }
  RING_COUNT = (w / 3) | 0;
  if (!buf.rings) buf.rings = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.rings);
  gl.bufferData(gl.ARRAY_BUFFER, ring.subarray(0, w), gl.STATIC_DRAW);
}

function drawOrbitLines(prog, mvp, buffer, count, rgba) {
  if (!count) return;
  gl.uniformMatrix4fv(prog.u.uMVP, false, mvp);
  gl.uniform4f(prog.u.uCol, rgba[0], rgba[1], rgba[2], rgba[3]);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  const l = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(l);
  gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 0, 0);
  gl.drawArrays(gl.LINES, 0, count);
}

export function initGL(cvs) {
  canvas = cvs;
  gl = canvas.getContext('webgl2', { xrCompatible: true, antialias: true, alpha: false, depth: true });
  if (!gl) { showErr('WebGL2 is not available.'); throw new Error('no webgl2'); }

  ({ planetProg, atmoProg, cloudProg, entProg, meshProg, starProg, flatProg, healthProg, bodyProg } = compilePrograms(gl));

  buf = {
    pos: gl.createBuffer(), nrm: gl.createBuffer(), dat: gl.createBuffer(), idx: gl.createBuffer(),
    fieldUV: gl.createBuffer(),
    inst: gl.createBuffer(), quad: gl.createBuffer(),
    star: gl.createBuffer(), starMag: gl.createBuffer(),
    sph: gl.createBuffer(), sphIdx: gl.createBuffer(), grid: gl.createBuffer(),
    cloudIdx: gl.createBuffer(),
    cellGrid: gl.createBuffer(),
    localRim: gl.createBuffer(),
    coastLine: gl.createBuffer(),
    riverLine: gl.createBuffer(),
    flightLine: gl.createBuffer(),
    warheadPts: gl.createBuffer(),
    ixHeads: gl.createBuffer(),
    specterLine: gl.createBuffer(),
    specterPts: gl.createBuffer(),
    originPts: gl.createBuffer(),
    flowStreaks: gl.createBuffer(),
    cloud: gl.createBuffer(), cloudCov: gl.createBuffer(),
  };
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.idx);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, vIdx, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.dat);
  gl.bufferData(gl.ARRAY_BUFFER, vDat.byteLength, gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.fieldUV);
  gl.bufferData(gl.ARRAY_BUFFER, vFieldUV, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.inst);
  gl.bufferData(gl.ARRAY_BUFFER, ENT.data.byteLength, gl.DYNAMIC_DRAW);

  // gbuf field atlases: 6×(N+2) × (N+2) RGBA8, one-texel gutters per face
  fieldPix0 = new Uint8Array(FIELD_W * FIELD_H * 4);
  fieldPix1 = new Uint8Array(FIELD_W * FIELD_H * 4);
  fieldPix2 = new Uint8Array(FIELD_W * FIELD_H * 4);
  fieldTex0 = gl.createTexture();
  fieldTex1 = gl.createTexture();
  fieldTex2 = gl.createTexture();
  for (const tex of [fieldTex0, fieldTex1, fieldTex2]) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, FIELD_W, FIELD_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  scatterLut = buildTransmittanceLUT({ size: 32 });
  scatterTex = uploadScatterLUT(gl, scatterLut);
  scatterMsTex = uploadScatterLUT(gl, buildMultipleScatterLUT({ size: 24 }));
  try {
    initGpgpu(gl, { maxSlots: 8, enabled: true });
  } catch (e) {
    console.warn('[gpgpu]', e);
  }

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    showErr('GPU context lost — reload the page to restore');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    showErr('GPU context restored — please reload');
  });

  // Extruded quad: 2 slabs × 2 tris — corners as vec3
  const corners = [];
  const zvals = [-0.5, 0.5];
  for (const z of zvals) {
    corners.push(-0.5, 0, z, 0.5, 0, z, -0.5, 1, z);
    corners.push(0.5, 0, z, 0.5, 1, z, -0.5, 1, z);
  }
  upload(buf.quad, new Float32Array(corners));

  // sphere shell
  (function () {
    const M = 16, vp = [], ix = [], p = [0, 0, 0];
    for (let f = 0; f < 6; f++) for (let j = 0; j <= M; j++) for (let i = 0; i <= M; i++) {
      facePoint(f, warp(i / M * 2 - 1), warp(j / M * 2 - 1), p);
      vp.push(p[0], p[1], p[2]);
    }
    const per = (M + 1) * (M + 1);
    for (let f = 0; f < 6; f++) {
      const o = f * per;
      for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
        const a = o + j * (M + 1) + i, b = a + 1, c = a + (M + 1), d = c + 1;
        ix.push(a, c, b, b, c, d);
      }
    }
    upload(buf.sph, new Float32Array(vp));
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.sphIdx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(ix), gl.STATIC_DRAW);
    SPH_COUNT = ix.length;
  })();

  buildCloudMesh();

  (function () {
    // Deterministic starfield (seeded) — next backlog det
    let s = 0xC0FFEE ^ 0x9e3779b9;
    const rnd = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const sp = new Float32Array(NSTAR * 3), mg = new Float32Array(NSTAR);
    for (let i = 0; i < NSTAR; i++) {
      const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u);
      sp[i * 3] = r * Math.cos(th) * 260; sp[i * 3 + 1] = u * 260; sp[i * 3 + 2] = r * Math.sin(th) * 260;
      mg[i] = 0.25 + Math.pow(rnd(), 2.6) * 0.95;
    }
    upload(buf.star, sp); upload(buf.starMag, mg);
  })();

  (function () {
    const v = [], R = 4.0, S = 0.25;
    for (let x = -R; x <= R + 1e-6; x += S) { v.push(x, 0, -R, x, 0, R); v.push(-R, 0, x, R, 0, x); }
    upload(buf.grid, new Float32Array(v)); GRID_COUNT = v.length / 3;
  })();

  atlasTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, atlasTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, buildAtlas());
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  rebuildGeometry();
  return gl;
}

export function rebuildGeometry() {
  const earth = !!W.rule.earthLike;
  // Earth: visible relief without needle peaks. Build towers stay tiny.
  const relief = earth ? Math.min(W.rule.relief || 0.05, 0.028) : (W.rule.relief || 0.05);
  const buildAmp = earth ? 0.0035 : 0.012;

  function heightAtVertex(k) {
    return sampleFaceField(W.h, vFace[k], vGridI[k], vGridJ[k], GN);
  }

  for (let k = 0; k < GNV; k++) {
    const c = vCell[k];
    const sea = localSeaLevel(W, c);
    let e = Math.max(heightAtVertex(k), sea);
    // Soften cell-to-cell cliffs so land reads as plates, not blocky quads
    if (earth) {
      let s = e;
      for (let i = 0; i < 4; i++) s += Math.max(W.h[NBR[c * 4 + i]], localSeaLevel(W, NBR[c * 4 + i]));
      e = e * 0.4 + (s / 5) * 0.6;
    }
    const build = Math.min(1, W.build?.[c] || 0);
    const r = 1 + (e - sea) * relief + build * buildAmp;
    vPos[k * 3] = vDir[k * 3] * r;
    vPos[k * 3 + 1] = vDir[k * 3 + 1] * r;
    vPos[k * 3 + 2] = vDir[k * 3 + 2] * r;
  }
  vNrm.fill(0);
  for (let t = 0; t < vIdx.length; t += 3) {
    const a = vIdx[t] * 3, b = vIdx[t + 1] * 3, c = vIdx[t + 2] * 3;
    const ux = vPos[b] - vPos[a], uy = vPos[b + 1] - vPos[a + 1], uz = vPos[b + 2] - vPos[a + 2];
    const wx = vPos[c] - vPos[a], wy = vPos[c + 1] - vPos[a + 1], wz = vPos[c + 2] - vPos[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    vNrm[a] += nx; vNrm[a + 1] += ny; vNrm[a + 2] += nz;
    vNrm[b] += nx; vNrm[b + 1] += ny; vNrm[b + 2] += nz;
    vNrm[c] += nx; vNrm[c + 1] += ny; vNrm[c + 2] += nz;
  }
  for (const g of weldGroups) {
    let nx = 0, ny = 0, nz = 0;
    for (const k of g) { nx += vNrm[k * 3]; ny += vNrm[k * 3 + 1]; nz += vNrm[k * 3 + 2]; }
    for (const k of g) { vNrm[k * 3] = nx; vNrm[k * 3 + 1] = ny; vNrm[k * 3 + 2] = nz; }
  }
  for (let k = 0; k < GNV; k++) {
    const o = k * 3, l = Math.hypot(vNrm[o], vNrm[o + 1], vNrm[o + 2]) || 1;
    vNrm[o] /= l; vNrm[o + 1] /= l; vNrm[o + 2] /= l;
  }
  if (gl) { upload(buf.pos, vPos); upload(buf.nrm, vNrm); }
  uploadCellGrid();
}

/** Cell-edge wireframe following terrain relief — for View → Grid. */
function uploadCellGrid() {
  // 6 faces × (N rows of N segs horiz + N cols of N segs vert) × 2 verts × 3 floats
  const segs = 6 * (N * (N + 1) + N * (N + 1));
  if (!_cellGrid || _cellGrid.length < segs * 6) _cellGrid = new Float32Array(segs * 6);
  const out = _cellGrid;
  let m = 0;
  const lift = 1.003; // sit slightly above the surface to avoid z-fighting
  const step = GLOBE_SUBD;
  for (let f = 0; f < 6; f++) {
    const o = f * GVPF;
    for (let j = 0; j <= N; j++) {
      const gj = j * step;
      for (let i = 0; i < N; i++) {
        const gi = i * step;
        const a = (o + gj * (GN + 1) + gi) * 3;
        const b = a + step * 3;
        out[m++] = vPos[a] * lift; out[m++] = vPos[a + 1] * lift; out[m++] = vPos[a + 2] * lift;
        out[m++] = vPos[b] * lift; out[m++] = vPos[b + 1] * lift; out[m++] = vPos[b + 2] * lift;
      }
    }
    for (let j = 0; j < N; j++) {
      const gj = j * step;
      for (let i = 0; i <= N; i++) {
        const gi = i * step;
        const a = (o + gj * (GN + 1) + gi) * 3;
        const c = a + step * (GN + 1) * 3;
        out[m++] = vPos[a] * lift; out[m++] = vPos[a + 1] * lift; out[m++] = vPos[a + 2] * lift;
        out[m++] = vPos[c] * lift; out[m++] = vPos[c + 1] * lift; out[m++] = vPos[c + 2] * lift;
      }
    }
  }
  CELL_GRID_COUNT = m / 3;
  if (gl) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.cellGrid);
    gl.bufferData(gl.ARRAY_BUFFER, out.subarray(0, m), gl.DYNAMIC_DRAW);
  }
}

function buildLiftAmt(c) {
  return (W.build[c] || 0) * (W.rule?.earthLike ? 0.0035 : 0.012);
}

function cellSurfPos(c, lift = 1.005) {
  const rel = W.rule.earthLike ? Math.min(W.rule.relief || 0.028, 0.028) : (W.rule.relief || 0.05);
  const rr = (1 + (Math.max(W.h[c], W.seaLevel) - W.seaLevel) * rel + buildLiftAmt(c)) * lift;
  return [DIR[c * 3] * rr, DIR[c * 3 + 1] * rr, DIR[c * 3 + 2] * rr];
}

/**
 * Sync local-window highlight on the globe.
 * mode: 'off' | 'rim' | 'wash' | 'both'
 * patch: { focus, cells, side, radius, cellSet } from unwrapPatch / drawLocalView
 */
export function updateLocalHighlight(patch, mode = 'off') {
  const wantWash = mode === 'wash' || mode === 'both';
  const wantRim = mode === 'rim' || mode === 'both';
  _localWash = wantWash;
  _localRimOn = wantRim;
  _localSet = wantWash || wantRim ? (patch?.cellSet || null) : null;
  if (_localSet) paintLocalDist(_localSet);
  else if (_localDist) _localDist.fill(1e6);
  _localFocus = patch?.focus ?? -1;
  if (patch?.hoverCell != null) _localHover = patch.hoverCell | 0;

  if (!wantRim || !patch?.cells) {
    LOCAL_RIM_COUNT = 0;
    _localKey = '';
    return;
  }

  const key = `${patch.focus}:${patch.radius}:${mode}:${((W.build?.[patch.focus] || 0) * 20) | 0}`;
  if (key === _localKey && LOCAL_RIM_COUNT > 0) return;
  const { cells, side, focus } = patch;
  const maxSegs = side * 4 + 8; // perimeter + focus cross
  if (!_localRim || _localRim.length < maxSegs * 6) _localRim = new Float32Array(maxSegs * 6);
  const out = _localRim;
  let m = 0;
  const emit = (a, b) => {
    out[m++] = a[0]; out[m++] = a[1]; out[m++] = a[2];
    out[m++] = b[0]; out[m++] = b[1]; out[m++] = b[2];
  };

  // Square perimeter in unwrap space (outer ring of cells)
  const ring = [];
  for (let i = 0; i < side; i++) ring.push(cells[0 * side + i]);
  for (let j = 1; j < side; j++) ring.push(cells[j * side + (side - 1)]);
  for (let i = side - 2; i >= 0; i--) ring.push(cells[(side - 1) * side + i]);
  for (let j = side - 2; j >= 1; j--) ring.push(cells[j * side + 0]);
  const pts = ring.filter((c) => c >= 0).map((c) => cellSurfPos(c, 1.008));
  for (let i = 0; i < pts.length; i++) {
    emit(pts[i], pts[(i + 1) % pts.length]);
  }

  // Focus crosshair on globe
  if (focus >= 0) {
    const f = cellSurfPos(focus, 1.008);
    const arms = [];
    for (let k = 0; k < 4; k++) {
      const n = NBR[focus * 4 + k];
      if (n >= 0) arms.push(cellSurfPos(n, 1.008));
    }
    for (const a of arms) emit(f, a);
  }

  LOCAL_RIM_COUNT = m / 3;
  _localKey = key;
  if (gl && buf?.localRim) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.localRim);
    gl.bufferData(gl.ARRAY_BUFFER, out.subarray(0, m), gl.DYNAMIC_DRAW);
  }
}

function syncIsolines() {
  if (!gl || !buf?.coastLine) return;
  if (!W.coastLine && W.h && W.seaLevel != null) updateIsoline(W);
  const tick = W._isoTick ?? 0;
  if (tick !== _isoBufTick) {
    COAST_COUNT = W.coastCount || 0;
    if (COAST_COUNT > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.coastLine);
      gl.bufferData(gl.ARRAY_BUFFER, W.coastLine.subarray(0, COAST_COUNT * 3), gl.DYNAMIC_DRAW);
    }
    if (!_riverScratch) _riverScratch = new Float32Array(4000 * 6);
    RIVER_LINE_COUNT = fillRiverLines(W, _riverScratch, 3500);
    if (RIVER_LINE_COUNT > 0 && buf.riverLine) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.riverLine);
      gl.bufferData(gl.ARRAY_BUFFER, _riverScratch.subarray(0, RIVER_LINE_COUNT * 3), gl.DYNAMIC_DRAW);
    }
    _isoBufTick = tick;
  }
}

/** Elevated flight / interceptor arcs + warhead points + spectacle (§82, 321–330). */
function syncFlightArcs() {
  FLIGHT_LINE_COUNT = 0;
  WARHEAD_PT_COUNT = 0;
  IX_HEAD_COUNT = 0;
  SPECTER_SEG_COUNT = 0;
  SPECTER_PT_COUNT = 0;
  if (!gl || !buf?.flightLine) return;
  const live = (W.flight?.length || 0) + (W.interceptors?.length || 0)
    + (W.mushrooms?.length || 0) + (W._empRings?.length || 0) + (W._ixBursts?.length || 0);
  if (!live) return;
  const pack = flightArcPoints(W);
  _flightTrailRGB = pack.trailRGB || _flightTrailRGB;
  if (pack.segments.length) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.flightLine);
    gl.bufferData(gl.ARRAY_BUFFER, pack.segments, gl.DYNAMIC_DRAW);
    FLIGHT_LINE_COUNT = pack.segments.length / 3;
  }
  if (pack.warheads.length && buf.warheadPts) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.warheadPts);
    gl.bufferData(gl.ARRAY_BUFFER, pack.warheads, gl.DYNAMIC_DRAW);
    WARHEAD_PT_COUNT = pack.warheads.length / 3;
  }
  if (pack.ixHeads?.length && buf.ixHeads) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.ixHeads);
    gl.bufferData(gl.ARRAY_BUFFER, pack.ixHeads, gl.DYNAMIC_DRAW);
    IX_HEAD_COUNT = pack.ixHeads.length / 3;
  }
  if (pack.specterSegs?.length && buf.specterLine) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.specterLine);
    gl.bufferData(gl.ARRAY_BUFFER, pack.specterSegs, gl.DYNAMIC_DRAW);
    SPECTER_SEG_COUNT = pack.specterSegs.length / 3;
  }
  if (pack.specterPts?.length && buf.specterPts) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.specterPts);
    gl.bufferData(gl.ARRAY_BUFFER, pack.specterPts, gl.DYNAMIC_DRAW);
    SPECTER_PT_COUNT = pack.specterPts.length / 3;
  }
}

/** Optical-ish two-scale depth so the abyss keeps a gradient past the shelf. */

export function refreshColours(alpha = 1) {
  const t0 = (typeof performance !== 'undefined') ? performance.now() : 0;
  bakeCellColours(_cellDat, {
    alpha,
    overlayMode,
    localWash: _localWash,
    localDist: _localDist,
    localFocus: _localFocus,
    localHover: _localHover,
    guildHL: _guildHL,
  });
  spreadVertexDat();
  if (gl) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.dat);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vDat);
    uploadFieldTextures(alpha);
  }
  if (buf._cloudCov) {
    /* Coverage was read with dirToCell — nearest neighbour, on a shell only a
     * quarter of the grid's resolution — so a latitudinal cloud band became a
     * staircase of hard terraces with a visible silhouette ledge wherever the
     * radial lift stepped. Bilinear on a matched-resolution lattice instead. */
    const cov = buf._cloudCov, f = buf._cloudFace, gi = buf._cloudGI, gj = buf._cloudGJ;
    const gn = buf._cloudGN;
    for (let i = 0; i < cov.length; i++) {
      cov[i] = sampleFaceField(W.clouds, f[i], gi[i], gj[i], gn);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.cloudCov);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, cov);
  }
  if (typeof performance !== 'undefined') W._msColour = performance.now() - t0;
}

/** Cloud shell lattice — its own mesh so the cheap sphere stays cheap. */
function buildCloudMesh() {
  const M = Math.max(16, Math.min(96, N));
  const vp = [], ix = [], p = [0, 0, 0];
  const face = [], gi = [], gj = [];
  for (let f = 0; f < 6; f++) for (let j = 0; j <= M; j++) for (let i = 0; i <= M; i++) {
    facePoint(f, warp(i / M * 2 - 1), warp(j / M * 2 - 1), p);
    vp.push(p[0], p[1], p[2]);
    face.push(f); gi.push(i); gj.push(j);
  }
  const per = (M + 1) * (M + 1);
  for (let f = 0; f < 6; f++) {
    const o = f * per;
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
      const a = o + j * (M + 1) + i, b = a + 1, c = a + (M + 1), d = c + 1;
      ix.push(a, c, b, b, c, d);
    }
  }
  upload(buf.cloud, new Float32Array(vp));
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.cloudIdx);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(ix), gl.STATIC_DRAW);
  CLOUD_COUNT = ix.length;
  const cov = new Float32Array(vp.length / 3);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.cloudCov);
  gl.bufferData(gl.ARRAY_BUFFER, cov.byteLength, gl.DYNAMIC_DRAW);
  buf._cloudCov = cov;
  buf._cloudFace = Uint8Array.from(face);
  buf._cloudGI = Uint16Array.from(gi);
  buf._cloudGJ = Uint16Array.from(gj);
  buf._cloudGN = M;
}

export function uploadEntities() {
  if (!gl) return;
  if (morphAtlasDirty() && atlasTex) {
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, getSpriteAtlas());
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.inst);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, ENT.data.subarray(0, ENT.n * 8));
}

const _meshGPU = new Map();
function gpuMesh(key, mesh) {
  let g = _meshGPU.get(key);
  if (g) return g;
  const pos = gl.createBuffer();
  const idx = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, pos);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  g = { pos, idx, count: mesh.indices.length };
  _meshGPU.set(key, g);
  return g;
}

function drawEntityMeshes(MVP, sun, fade) {
  if (!meshProg || fade < 0.45) return;
  const lim = Math.min(ENT.n, fade > 0.85 ? 48 : 24);
  gl.useProgram(meshProg);
  gl.uniformMatrix4fv(meshProg.u.uMVP, false, MVP);
  gl.uniform3fv(meshProg.u.uSun, sun);
  gl.enable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  let drawn = 0;
  for (let i = 0; i < ENT.n && drawn < lim; i++) {
    const m = ENT.meta[i];
    if (!m?.plan) continue;
    const o = i * 8;
    const ox = ENT.data[o], oy = ENT.data[o + 1], oz = ENT.data[o + 2];
    const sc = ENT.data[o + 3] * 2.8;
    const mesh = meshForEntity(m);
    const key = `${m.plan.limbs}-${m.plan.segments}-${m.plan.appendage}`;
    const g = gpuMesh(key, mesh);
    const up = [ox, oy, oz];
    const len = Math.hypot(up[0], up[1], up[2]) || 1;
    up[0] /= len; up[1] /= len; up[2] /= len;
    let right = [-up[2], 0, up[0]];
    let rl = Math.hypot(right[0], right[1], right[2]);
    if (rl < 1e-5) right = [1, 0, 0];
    else { right[0] /= rl; right[2] /= rl; }
    const fwd = [
      up[1] * right[2] - up[2] * right[1],
      up[2] * right[0] - up[0] * right[2],
      up[0] * right[1] - up[1] * right[0],
    ];
    gl.uniform3fv(meshProg.u.uOrigin, [ox, oy, oz]);
    gl.uniform1f(meshProg.u.uScale, sc);
    gl.uniform3fv(meshProg.u.uUp, up);
    gl.uniform3fv(meshProg.u.uRight, right);
    gl.uniform3fv(meshProg.u.uFwd, fwd);
    gl.uniform3fv(meshProg.u.uTint, [ENT.data[o + 5], ENT.data[o + 6], ENT.data[o + 7]]);
    gl.bindBuffer(gl.ARRAY_BUFFER, g.pos);
    const ap = gl.getAttribLocation(meshProg, 'aPos');
    gl.enableVertexAttribArray(ap);
    gl.vertexAttribPointer(ap, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.idx);
    gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_SHORT, 0);
    drawn++;
  }
  disableAll();
}

function disableAll() { for (let i = 0; i < 8; i++) gl.disableVertexAttribArray(i); }

function bindPlanetAttribs(p) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.pos);
  const a0 = gl.getAttribLocation(p, 'aPos');
  gl.enableVertexAttribArray(a0); gl.vertexAttribPointer(a0, 3, gl.FLOAT, false, 0, 0);
  const a1 = gl.getAttribLocation(p, 'aNrm');
  if (a1 >= 0) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.nrm);
    gl.enableVertexAttribArray(a1); gl.vertexAttribPointer(a1, 3, gl.FLOAT, false, 0, 0);
  }
  const a2 = gl.getAttribLocation(p, 'aDat');
  if (a2 >= 0) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.dat);
    gl.enableVertexAttribArray(a2); gl.vertexAttribPointer(a2, 4, gl.UNSIGNED_BYTE, true, 0, 0);
  }
  const a3 = gl.getAttribLocation(p, 'aFieldUV');
  if (a3 >= 0) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.fieldUV);
    gl.enableVertexAttribArray(a3); gl.vertexAttribPointer(a3, 2, gl.FLOAT, false, 0, 0);
  }
}

/** Atlas texel for face f, cell (i,j). i/j in [-1, N] include the 1-texel gutter. */
function atlasOffset(f, i, j) {
  return ((j + 1) * FIELD_W + f * FACE_STRIDE + (i + 1)) * 4;
}

function fillAtlasGutters(pix) {
  for (let f = 0; f < 6; f++) {
    for (let j = -1; j <= N; j++) {
      for (let i = -1; i <= N; i++) {
        if (i >= 0 && i < N && j >= 0 && j < N) continue;
        const src = cellAt(f, i, j);
        const sf = (src / NF) | 0;
        const rem = src - sf * NF;
        const sj = (rem / N) | 0;
        const si = rem - sj * N;
        const dst = atlasOffset(f, i, j);
        const spx = atlasOffset(sf, si, sj);
        pix[dst] = pix[spx];
        pix[dst + 1] = pix[spx + 1];
        pix[dst + 2] = pix[spx + 2];
        pix[dst + 3] = pix[spx + 3];
      }
    }
  }
}

/** Pack sim fields into GPU atlases.
 *  tex0: life, ice, moist, cloud
 *  tex1: npp, guild-index (nearest in shader), height, sea-state
 *  tex2: sediment, intertidal, precip×18, log-discharge
 *  Each face is padded by 1 texel of true neighbours so LINEAR does not blend
 *  the last column of face f with the first of face f+1. */
export function uploadFieldTextures(alpha = 1) {
  if (!gl || !fieldTex0 || !fieldPix0) return;
  // Discharge is heavy-tailed. Log-compress so trunks read and headwaters do not.
  const flowNorm = 1 / Math.log1p(18);
  for (let c = 0; c < NC; c++) {
    const f = (c / NF) | 0;
    const rem = c - f * NF;
    const j = (rem / N) | 0;
    const i = rem - j * N;
    const px = atlasOffset(f, i, j);
    const life = lerp(W.prevLife[c], W.life[c], alpha);
    const ice = lerp(W.prevIce[c], W.ice[c], alpha);
    fieldPix0[px] = clamp(life, 0, 1) * 255;
    fieldPix0[px + 1] = clamp(ice, 0, 1) * 255;
    fieldPix0[px + 2] = clamp(W.moist[c] || 0, 0, 1) * 255;
    fieldPix0[px + 3] = clamp(W.clouds?.[c] || 0, 0, 1) * 255;
    fieldPix2[px] = clamp(W.sediment?.[c] || 0, 0, 1) * 255;
    fieldPix2[px + 1] = clamp(W.intertidal?.[c] || 0, 0, 1) * 255;
    fieldPix2[px + 2] = clamp((W.precip?.[c] || 0) * 18, 0, 1) * 255;
    fieldPix2[px + 3] = clamp(Math.log1p(W.flow?.[c] || 0) * flowNorm, 0, 1) * 255;

    const guild = dominantGuildAt(W, c);
    const gi = guild != null ? (GUILD_INDEX[guild] ?? 0) : 0;
    const localSea = localSeaLevel(W, c);
    const hs = clamp(0.5 + (W.h[c] - localSea) * 2.2, 0, 1);
    const wind = Math.hypot(W.windU?.[c] || 0, W.windV?.[c] || 0);
    const seaState = Math.max(wind, W.waveHt?.[c] || 0);
    fieldPix1[px] = clamp(W.npp?.[c] || 0, 0, 1) * 255;
    fieldPix1[px + 1] = (gi / Math.max(1, GUILDS.length - 1)) * 255;
    fieldPix1[px + 2] = hs * 255;
    fieldPix1[px + 3] = clamp(seaState, 0, 1) * 255;
  }
  fillAtlasGutters(fieldPix0);
  fillAtlasGutters(fieldPix1);
  fillAtlasGutters(fieldPix2);
  gl.bindTexture(gl.TEXTURE_2D, fieldTex0);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FIELD_W, FIELD_H, gl.RGBA, gl.UNSIGNED_BYTE, fieldPix0);
  gl.bindTexture(gl.TEXTURE_2D, fieldTex1);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FIELD_W, FIELD_H, gl.RGBA, gl.UNSIGNED_BYTE, fieldPix1);
  gl.bindTexture(gl.TEXTURE_2D, fieldTex2);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, FIELD_W, FIELD_H, gl.RGBA, gl.UNSIGNED_BYTE, fieldPix2);
}

/** Atmosphere shell in planet-radii. Earth scale height / radius is ~0.0013;
 *  a visible limb is a few scale heights. Giants get a fatter H/He envelope. */

export function drawScene(proj, view, camPos, inXR, S, hands) {
  drawScenePass({
    gl, buf, vIdx, FIELD_W, FIELD_H, fieldTex0, fieldTex1, fieldTex2,
    scatterTex, scatterMsTex, atlasTex, overlayMode,
    planetProg, atmoProg, cloudProg, entProg, meshProg, starProg, flatProg, healthProg, bodyProg,
    SPH_COUNT, GRID_COUNT, CELL_GRID_COUNT, NSTAR, CLOUD_COUNT,
    _flightTrailRGB, LOCAL_RIM_COUNT, _localFocus, _localRimOn,
    getCounts: () => ({
      COAST_COUNT, RIVER_LINE_COUNT, FLIGHT_LINE_COUNT, WARHEAD_PT_COUNT,
      IX_HEAD_COUNT, SPECTER_SEG_COUNT, SPECTER_PT_COUNT,
      ORBIT_AXIS_COUNT, ORBIT_EQ_COUNT, ORBIT_ECL_COUNT, RING_COUNT, _ringsOn,
    }),
    climVisualBoost, ensureOrbitGuides, ensureRings, drawOrbitLines,
    syncIsolines, syncFlightArcs, drawEntityMeshes, disableAll, bindPlanetAttribs,
  }, proj, view, camPos, inXR, S, hands);
}

export { vIdx as planetIndexCount };
