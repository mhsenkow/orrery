/** WebGL2 frame pass: sky, planet, atmosphere, clouds, overlays, entities, moons.
 *  Extracted from vr/render.js (#18). */

import { m4, m4ident, m4mul, m4trs, m3fromM4rot, clamp, lerp } from './math.js';
import { N, NC, DIR } from './sphere.js';
import { W } from './world.js';
import { ENT } from './agents.js';
import { ATLAS_COLS } from './sprites.js';
import { presentTime } from './sim/present.js';
import { fillFlowStreaks } from './sim/flowviz.js';
import { fillLifeMarks } from './sim/lifeFront.js';
import { isPinnedEarth } from './sim/ruleMode.js';
import { packImpulseUniforms } from './sim/brushImpulse.js';
import { wantsRings } from './sim/plevel.js';
import { slotWorldPos, tickTable } from './sim/orreryTable.js';
import { blackbodyRgb } from './sim/exophysics.js';
import { setCalmLights } from './planetPalette.js';

let _ctx = null;
let _exposure = 1;
let _flowBuf = null;
let _lifeMarkBuf = null;
let FLOW_COUNT = 0;
let ORIGIN_PT_COUNT = 0;
const MVP = m4(), MODEL = m4(), NRM = new Float32Array(9), TMP = m4();
const _TMP2 = m4(), _TMP3 = m4();
const _defaultSun = new Float32Array([1, 0, 0]);
// Calm lights for this frame (S.calmLights), read once in drawScenePass.
let _calm = false;

function atmoShellMul(R) {
  const k = R?.atmoStrength || 0;
  const soft = R?.look?.limbSoft;
  if (soft != null) {
    if (soft < 0.04 || R?.airless) return 1.002;
    if (W?.noSurface) return 1.002 + soft * 0.044;
    return 1.002 + soft * 0.024;
  }
  if (k < 0.12 || R?.airless) return 1.002;
  if (W?.noSurface) {
    const H = R.scaleHeightKm || 20;
    const rKm = Math.max(2000, (R.radiusEarth || 11) * 6371);
    return 1 + clamp((H * 10) / rKm, 0.014, 0.048);
  }
  if (k > 1.45) return 1.022;
  return 1.008;
}
function cloudShellMul(R) {
  const k = R?.atmoStrength || 0;
  if (k > 1.45) return 1.012;
  return 1.0045;
}

/** Visible host star(s) on a distant sky shell — not in the lunar orbit band. */
function drawHostLights(proj, view, camPos, sun, scale, inXR) {
  const { gl, buf, bodyProg, SPH_COUNT, disableAll } = _ctx;
  const lights = W.bodies?.lights || [];
  const skyLights = W.sky?.lights || [];
  if (!lights.length || !bodyProg) return;

  const px = MODEL[12];
  const py = MODEL[13];
  const pz = MODEL[14];
  const toCam = [camPos[0] - px, camPos[1] - py, camPos[2] - pz];
  const camL = Math.hypot(...toCam) || 1;
  toCam[0] /= camL; toCam[1] /= camL; toCam[2] /= camL;

  gl.enable(gl.DEPTH_TEST);
  for (let i = 0; i < lights.length; i++) {
    const body = lights[i];
    if (body.heating === 'none') continue;
    const pay = skyLights[i];
    const dir = pay?.dir || sun;
    // Sky shell — well outside the moon orbit band (~1.5–2.2 local units).
    const re = (inXR ? 11 : 14) * scale;
    const lx = dir[0] * re;
    const ly = dir[1] * re;
    const lz = dir[2] * re;
    const wx = MODEL[0] * lx + MODEL[4] * ly + MODEL[8] * lz + MODEL[12];
    const wy = MODEL[1] * lx + MODEL[5] * ly + MODEL[9] * lz + MODEL[13];
    const wz = MODEL[2] * lx + MODEL[6] * ly + MODEL[10] * lz + MODEL[14];
    const angRad = pay?.angRad > 0
      ? pay.angRad
      : (0.533 * Math.PI / 180) * (body.radius || 1) / Math.max(0.01, body.a || 1);
    // Physical disc radius — no moon-sized floor.
    const starR = clamp(angRad * re * 1.05, inXR ? 0.012 : 0.018, inXR ? 0.55 : 0.85);
    const teff = body.teff || 5772;
    const rgb = blackbodyRgb(teff);
    const lum = Math.max(0.02, body.lum || 1);
    const bloom = clamp(Math.pow(lum, 0.32) * 1.2, 0.35, 2.6);
    // Only draw when the star sits in the sky hemisphere toward the camera.
    const toStar = [wx - px, wy - py, wz - pz];
    const tsL = Math.hypot(...toStar) || 1;
    if ((toStar[0] * toCam[0] + toStar[1] * toCam[1] + toStar[2] * toCam[2]) / tsL < 0.08) continue;

    m4trs(TMP, [0, 0, 0, 1], wx, wy, wz, starR);
    gl.useProgram(bodyProg);
    gl.uniformMatrix4fv(bodyProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
    gl.uniformMatrix4fv(bodyProg.u.uModel, false, TMP);
    gl.uniform3fv(bodyProg.u.uSun, toCam);
    gl.uniform3fv(bodyProg.u.uCam, camPos);
    gl.uniform3fv(bodyProg.u.uCol, rgb);
    // Softened default glare (#32); Calm cuts another 40%.
    gl.uniform1f(bodyProg.u.uShine, bloom * 2.0 * (_calm ? 0.6 : 1));
    gl.uniform1f(bodyProg.u.uRough, 0.02);
    gl.uniform1f(bodyProg.u.uSeed, (teff % 17) + i * 0.3);
    gl.uniform1f(bodyProg.u.uExposure, _exposure * (1 + bloom * (_calm ? 0.08 : 0.12)));
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.sph);
    let l = gl.getAttribLocation(bodyProg, 'aPos');
    gl.enableVertexAttribArray(l);
    gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.sphIdx);
    gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);

    m4trs(TMP, [0, 0, 0, 1], wx, wy, wz, starR * 3.2);
    gl.uniformMatrix4fv(bodyProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.uniform1f(bodyProg.u.uShine, bloom * 0.28);
    gl.uniform3fv(bodyProg.u.uCol, [rgb[0] * 1.1, rgb[1] * 1.03, rgb[2] * 0.92]);
    gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
  disableAll();
}

export function drawScenePass(ctx, proj, view, camPos, inXR, S, hands) {
  _calm = !!S.calmLights;
  setCalmLights(_calm);
  const {
    gl, buf, vIdx, FIELD_W, FIELD_H, fieldTex0, fieldTex1, fieldTex2,
    scatterTex, scatterMsTex, atlasTex, overlayMode,
    planetProg, atmoProg, cloudProg, entProg, meshProg, starProg, flatProg, healthProg, bodyProg,
    SPH_COUNT, GRID_COUNT, CELL_GRID_COUNT, NSTAR, CLOUD_COUNT,
    _flightTrailRGB, LOCAL_RIM_COUNT, _localFocus, _localRimOn,
    getCounts,
    climVisualBoost, ensureOrbitGuides, ensureRings, drawOrbitLines,
    syncIsolines, syncFlightArcs, drawEntityMeshes, disableAll, bindPlanetAttribs,
  } = ctx;
  _ctx = ctx;
  const R = W.rule;
  const originPlay = S?.originSketch && !S.originSketch.done;
  // Sun direction from unified ephemeris (sky.js)
  const sun = W._sunDir || _defaultSun;

  const scale = inXR ? S.scaleXR : 1;
  const px = inXR ? S.posXR[0] : (S.camPanX || 0);
  const py = inXR ? S.posXR[1] : (S.camPanY || 0);
  const pz = inXR ? S.posXR[2] : 0;
  m4trs(MODEL, S.q, px, py, pz, scale);
  m3fromM4rot(NRM, MODEL, 1 / scale);
  m4mul(TMP, view, MODEL); m4mul(MVP, proj, TMP);

  const dx = camPos[0] - px, dy = camPos[1] - py, dz = camPos[2] - pz;
  const qc = S.q, ix = -qc[0], iy = -qc[1], iz = -qc[2], iw = qc[3];
  const rot = (vx, vy, vz) => {
    const tx = 2 * (iy * vz - iz * vy), ty = 2 * (iz * vx - ix * vz), tz = 2 * (ix * vy - iy * vx);
    return [vx + iw * tx + (iy * tz - iz * ty), vy + iw * ty + (iz * tx - ix * tz), vz + iw * tz + (ix * ty - iy * tx)];
  };
  const camLocal = rot(dx / scale, dy / scale, dz / scale);

  /* stars */
  gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
  gl.useProgram(starProg);
  m4mul(TMP, proj, view); gl.uniformMatrix4fv(starProg.u.uVP, false, TMP);
  if (starProg.u.uTime) gl.uniform1f(starProg.u.uTime, (S._t || 0) * 0.001);
  if (starProg.u.uCalm) gl.uniform1f(starProg.u.uCalm, _calm ? 1 : 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.star);
  gl.enableVertexAttribArray(starProg.a.aPos); gl.vertexAttribPointer(starProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.starMag);
  gl.enableVertexAttribArray(starProg.a.aMag); gl.vertexAttribPointer(starProg.a.aMag, 1, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
  gl.drawArrays(gl.POINTS, 0, NSTAR);
  disableAll();
  gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);

  /* Origin formation sketch — soft cloud instead of the finished planet. */
  if (originPlay && S.originSketch?.pos && buf.originPts) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.originPts);
    gl.bufferData(gl.ARRAY_BUFFER, S.originSketch.pos, gl.DYNAMIC_DRAW);
    ORIGIN_PT_COUNT = S.originSketch.n | 0;
    gl.useProgram(flatProg);
    gl.uniformMatrix4fv(flatProg.u.uMVP, false, MVP);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.enableVertexAttribArray(flatProg.a.aPos);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.originPts);
    gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
    const ph = S.originSketch.phase;
    if (ph === 'theia') gl.uniform4f(flatProg.u.uCol, 1.0, 0.75, 0.45, 0.95);
    else if (ph === 'freeze') gl.uniform4f(flatProg.u.uCol, 0.85, 0.7, 0.55, 0.9);
    else gl.uniform4f(flatProg.u.uCol, 0.75, 0.82, 1.0, 0.85);
    gl.drawArrays(gl.POINTS, 0, ORIGIN_PT_COUNT);
    gl.uniform4f(flatProg.u.uCol, 1.0, 0.95, 0.85, 0.35);
    gl.drawArrays(gl.POINTS, 0, ORIGIN_PT_COUNT);
    gl.depthMask(true); gl.disable(gl.BLEND);
    disableAll();
    return; // ceremony owns the frame
  }

  if (inXR) {
    gl.useProgram(flatProg);
    m4ident(TMP); gl.uniformMatrix4fv(flatProg.u.uMVP, false, m4mul(_TMP2, proj, view));
    gl.uniform4f(flatProg.u.uCol, 0.28, 0.36, 0.55, 1.0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.grid);
    gl.enableVertexAttribArray(flatProg.a.aPos); gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.drawArrays(gl.LINES, 0, GRID_COUNT);
    gl.disable(gl.BLEND); disableAll();
  }

  /* interior core + mantle — only when X-ray cutaway is active */
  const xray = S.xray || 0;
  const opacity = S.opacity != null ? S.opacity : 1;
  if (xray > 0.01) {
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.sph);
    const healthAPos = healthProg.a.aPos;
    if (W._iceShell) {
      // Ice-shell stack: mantle → ocean → lid
      const layers = [
        { s: 0.55, c: [0.55, 0.22, 0.1] },
        { s: 0.72, c: [0.12, 0.35, 0.55] },
        { s: 0.88, c: [0.75, 0.85, 0.95] },
      ];
      for (const ly of layers) {
        m4trs(TMP, S.q, px, py, pz, scale * ly.s);
        gl.useProgram(healthProg);
        gl.uniformMatrix4fv(healthProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
        gl.uniform1f(healthProg.u.uScale, 1);
        gl.uniform3fv(healthProg.u.uCol, ly.c);
        gl.enableVertexAttribArray(healthAPos); gl.vertexAttribPointer(healthAPos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.sphIdx);
        gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
      }
    } else {
      m4trs(TMP, S.q, px, py, pz, scale * 0.72);
      gl.useProgram(healthProg);
      gl.uniformMatrix4fv(healthProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
      gl.uniform1f(healthProg.u.uScale, 1);
      gl.uniform3fv(healthProg.u.uCol, [0.55, 0.22, 0.08]);
      gl.enableVertexAttribArray(healthAPos); gl.vertexAttribPointer(healthAPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.sphIdx);
      gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
      m4trs(TMP, S.q, px, py, pz, scale * 0.32);
      gl.uniformMatrix4fv(healthProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
      gl.uniform3fv(healthProg.u.uCol, [0.95, 0.45, 0.12]);
      gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
    }
    disableAll();
  }

  /* planet */
  gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
  gl.useProgram(planetProg);
  bindPlanetAttribs(planetProg);
  gl.uniformMatrix4fv(planetProg.u.uMVP, false, MVP);
  gl.uniformMatrix4fv(planetProg.u.uModel, false, MODEL);
  gl.uniformMatrix3fv(planetProg.u.uNrmMat, false, NRM);
  gl.uniform3fv(planetProg.u.uSun, sun);
  gl.uniform3fv(planetProg.u.uCam, camPos);
  gl.uniform3fv(planetProg.u.uAtmo, R.atmo);
  gl.uniform1f(planetProg.u.uAtmoK, R.atmoStrength * (1 + (W.gases.dust || 0)));
  gl.uniform1f(planetProg.u.uDetail, S.detail);
  // Night lights: settlements + living biosphere readable from orbit (NEXT picture-over-dock).
  // Thresholds kept low so thrive/demo Earth shows green-night and city glints without Lab.
  gl.uniform1f(planetProg.u.uNight, Math.max(
    W.meanLife > 0.06 ? Math.min(1.35, W.meanLife * 1.55) : 0,
    (W.build && W.meanLife > 0.04) ? 0.22 : 0,
    (W._cityLights || 0) * 1.35,
    (W.iceFrac > 0.03 && W.meanLife > 0.05) ? 0.08 : 0, // snow-line presence cue
  ));
  if (planetProg.u.uMoon) {
    let moonLit = 0;
    for (let i = 0; i < (W.bodies?.sats?.length || 0); i++) {
      const s = W.bodies.sats[i];
      if ((s?.mass || 0) < 0.05) continue;
      moonLit = Math.max(moonLit, W.sky?.sats?.[i]?.illum ?? 0);
    }
    if (!moonLit && W.moon && W.moon.mass > 0.05) moonLit = W.moonIllum ?? 0;
    gl.uniform1f(planetProg.u.uMoon, clamp(moonLit, 0, 1));
  }
  gl.uniform1f(planetProg.u.uDaisy, R.daisyworld ? 1 : 0);
  gl.uniform1f(planetProg.u.uEarth, R.earthLike ? 1 : 0);
  if (planetProg.u.uLook) gl.uniform1f(planetProg.u.uLook, S.lookMode === 'diagram' ? 1 : 0);
  if (planetProg.u.uCloudFree) gl.uniform1f(planetProg.u.uCloudFree, S.cloudFree ? 1 : 0);
  gl.uniform1f(planetProg.u.uOpacity, opacity);
  gl.uniform1f(planetProg.u.uXRay, xray);
  if (planetProg.u.uOzone) gl.uniform1f(planetProg.u.uOzone, W.ozone || 0);
  if (planetProg.u.uAerosol) {
    const cv = climVisualBoost(S);
    gl.uniform1f(planetProg.u.uAerosol, clamp(
      (W.gases.dust || 0) + (W.gases.sulphate || 0) * 2 + cv.warm, 0, 1));
  }
  if (planetProg.u.uMag) {
    const mag = (R.magnetosphere || 0) * (R.earthLike && !R.deepTime ? 0.22 : 1);
    gl.uniform1f(planetProg.u.uMag, mag);
  }
  if (planetProg.u.uTime) gl.uniform1f(planetProg.u.uTime, (S._t || 0) * 0.001);
  if (planetProg.u.uCalm) gl.uniform1f(planetProg.u.uCalm, _calm ? 1 : 0);
  if (planetProg.u.uHaze) {
    const cv = climVisualBoost(S);
    const haze = Math.max(W.hazeAntiGreenhouse || 0, R.look?.haze || 0) + cv.cool;
    gl.uniform1f(planetProg.u.uHaze, clamp(haze, 0, 1));
  }
  // Photographic exposure: stop down under a bright sun, open up in the dark.
  // The 0.05 floor used to flatten Mercury and Pluto onto the same curve.
  const ev = Math.log2(Math.max(1e-4, W.solar || 1));
  const phys = clamp(0.92 - ev * 0.11 + (R.look?.exposureBias || 0), 0.36, 1.75);
  const adapt = S.exposure != null ? S.exposure : phys;
  _exposure = adapt * (R.earthLike ? 1.28 : 1.12);
  if (planetProg.u.uExposure) gl.uniform1f(planetProg.u.uExposure, _exposure);
  // Sub-cell surface grain: off in XR (fill-rate) and off when the user has
  // asked for reduced motion, since the fine octave shimmers on a spinning globe.
  if (planetProg.u.uGrain) {
    const reduce = _calm || (typeof matchMedia === 'function'
      && matchMedia('(prefers-reduced-motion: reduce)').matches);
    const base = inXR ? 0.55 : (S.grain != null ? S.grain : 1);
    gl.uniform1f(planetProg.u.uGrain, reduce ? 0 : base);
  }
  // Storm + cloud shadow uniforms — count convective cells
  let storm = 0, cloudMean = 0, cn = 0;
  if (W.clouds && W.precip) {
    for (let c = 0; c < NC; c += 17) {
      cloudMean += W.clouds[c];
      const convective = (W.converg?.[c] || 0) > 0.12;
      if (W.clouds[c] > 0.5 && ((W.precip[c] || 0) > 0.28 || convective)) storm += 1;
      cn++;
    }
    cloudMean /= Math.max(1, cn);
    storm = clamp(storm / Math.max(1, cn * 0.12), 0, 1);
  }
  if (planetProg.u.uStorm) gl.uniform1f(planetProg.u.uStorm, storm);
  if (planetProg.u.uCloudShadow) gl.uniform1f(planetProg.u.uCloudShadow, cloudMean);
  if (planetProg.u.uImpulsePos) { const imp = packImpulseUniforms(); gl.uniform4fv(planetProg.u.uImpulsePos, imp.pos); gl.uniform4fv(planetProg.u.uImpulseCol, imp.col); gl.uniform4fv(planetProg.u.uBrushDecal, imp.previewDecal); gl.uniform4fv(planetProg.u.uBrushCol, imp.previewCol); }
  if (planetProg.u.uMagTilt) {
    gl.uniform1f(planetProg.u.uMagTilt, (W.obliquity || 0) * 0.35 + (W.magTilt || 0.12));
  }
  if (planetProg.u.uField0 && fieldTex0) {
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, fieldTex0);
    gl.uniform1i(planetProg.u.uField0, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, fieldTex1);
    gl.uniform1i(planetProg.u.uField1, 2);
    if (planetProg.u.uAtlasSize) gl.uniform2f(planetProg.u.uAtlasSize, FIELD_W, FIELD_H);
    if (planetProg.u.uScatter && scatterTex) {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, scatterTex);
      gl.uniform1i(planetProg.u.uScatter, 3);
    }
    if (planetProg.u.uScatterMs && scatterMsTex) {
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, scatterMsTex);
      gl.uniform1i(planetProg.u.uScatterMs, 4);
    }
    if (planetProg.u.uField2 && fieldTex2) {
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, fieldTex2);
      gl.uniform1i(planetProg.u.uField2, 5);
    }
    gl.activeTexture(gl.TEXTURE0);
  }
  // Only alpha-blend when surface is intentionally translucent — X-ray uses discard, not blend
  const translucent = opacity < 0.999;
  if (translucent) {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.idx);
  gl.drawElements(gl.TRIANGLES, vIdx.length, gl.UNSIGNED_INT, 0);
  if (translucent) {
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
  disableAll();

  /* cell grid overlay */
  const gridAmt = S.grid || 0;
  if (gridAmt > 0.01 && CELL_GRID_COUNT > 0) {
    gl.useProgram(flatProg);
    gl.uniformMatrix4fv(flatProg.u.uMVP, false, MVP);
    const a = 0.15 + gridAmt * 0.75;
    gl.uniform4f(flatProg.u.uCol, 0.55, 0.78, 1.0, a);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.cellGrid);
    gl.enableVertexAttribArray(flatProg.a.aPos); gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.drawArrays(gl.LINES, 0, CELL_GRID_COUNT);
    gl.depthMask(true); gl.disable(gl.BLEND);
    disableAll();
  }

  /* sea-level isoline + drain-tree rivers */
  syncIsolines();
  const { COAST_COUNT, RIVER_LINE_COUNT } = getCounts();
  if (COAST_COUNT > 0 || RIVER_LINE_COUNT > 0) {
    gl.useProgram(flatProg);
    gl.uniformMatrix4fv(flatProg.u.uMVP, false, MVP);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.enableVertexAttribArray(flatProg.a.aPos);
    if (COAST_COUNT > 0) {
      gl.uniform4f(flatProg.u.uCol, 0.06, 0.12, 0.20, 0.55);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.coastLine);
      gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.lineWidth?.(1.4);
      gl.drawArrays(gl.LINES, 0, COAST_COUNT);
    }
    if (RIVER_LINE_COUNT > 0) {
      gl.uniform4f(flatProg.u.uCol, 0.14, 0.28, 0.42, 0.42);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.riverLine);
      gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.lineWidth?.(1.2);
      gl.drawArrays(gl.LINES, 0, RIVER_LINE_COUNT);
    }
    gl.depthMask(true); gl.disable(gl.BLEND);
    disableAll();
  }

  /* ballistic / interceptor arcs + elevated spectacle (mushroom / EMP / ix) */
  syncFlightArcs();
  const {
    FLIGHT_LINE_COUNT, WARHEAD_PT_COUNT, IX_HEAD_COUNT, SPECTER_SEG_COUNT, SPECTER_PT_COUNT,
  } = getCounts();
  if (FLIGHT_LINE_COUNT > 0 || WARHEAD_PT_COUNT > 0 || IX_HEAD_COUNT > 0
      || SPECTER_SEG_COUNT > 0 || SPECTER_PT_COUNT > 0) {
    gl.useProgram(flatProg);
    gl.uniformMatrix4fv(flatProg.u.uMVP, false, MVP);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.enableVertexAttribArray(flatProg.a.aPos);
    if (FLIGHT_LINE_COUNT > 0) {
      const [tr, tg, tb] = _flightTrailRGB;
      gl.uniform4f(flatProg.u.uCol, tr, tg, tb, 0.9);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.flightLine);
      gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.lineWidth?.(2.4);
      gl.drawArrays(gl.LINES, 0, FLIGHT_LINE_COUNT);
    }
    if (SPECTER_SEG_COUNT > 0 && buf.specterLine) {
      gl.uniform4f(flatProg.u.uCol, 1.0, 0.55, 0.18, 0.55);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.specterLine);
      gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.lineWidth?.(1.8);
      gl.drawArrays(gl.LINES, 0, SPECTER_SEG_COUNT);
    }
    if (WARHEAD_PT_COUNT > 0) {
      gl.uniform4f(flatProg.u.uCol, 1.0, 0.95, 0.7, 1.0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.warheadPts);
      gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.POINTS, 0, WARHEAD_PT_COUNT);
      gl.uniform4f(flatProg.u.uCol, 1.0, 1.0, 1.0, 0.5);
      gl.drawArrays(gl.POINTS, 0, WARHEAD_PT_COUNT);
    }
    if (IX_HEAD_COUNT > 0 && buf.ixHeads) {
      gl.uniform4f(flatProg.u.uCol, 1.0, 0.45, 0.15, 1.0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.ixHeads);
      gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.POINTS, 0, IX_HEAD_COUNT);
    }
    if (SPECTER_PT_COUNT > 0 && buf.specterPts) {
      gl.uniform4f(flatProg.u.uCol, 1.0, 0.7, 0.25, 0.85);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.specterPts);
      gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.POINTS, 0, SPECTER_PT_COUNT);
    }
    gl.depthMask(true); gl.disable(gl.BLEND);
    disableAll();
  }

  /* local patch rim on globe */
  if (_localRimOn && LOCAL_RIM_COUNT > 0) {
    gl.useProgram(flatProg);
    gl.uniformMatrix4fv(flatProg.u.uMVP, false, MVP);
    const act = Math.min(1,
      (W.life[_localFocus] || 0) + (W.ash?.[_localFocus] || 0) + (W.build?.[_localFocus] || 0));
    const pulse = _calm ? 0.88 : (0.82 + Math.sin(presentTime() * 2.15) * 0.16 * (0.35 + act));
    gl.uniform4f(flatProg.u.uCol, 1.0, 0.82 + pulse * 0.08, 0.32 + pulse * 0.08, 0.62 + pulse * 0.32);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.localRim);
    gl.enableVertexAttribArray(flatProg.a.aPos); gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.lineWidth?.(2);
    gl.drawArrays(gl.LINES, 0, LOCAL_RIM_COUNT);
    gl.depthMask(true); gl.disable(gl.BLEND);
    disableAll();
  }

  /* current and wind streaks — the fluids as motion */
  {
    if (!_flowBuf) _flowBuf = new Float32Array(1600 * 6);
    const want = overlayMode === 'wind' ? 'wind'
      : overlayMode === 'current' || overlayMode === 'upwell' ? 'ocean'
      : 'all';
    FLOW_COUNT = fillFlowStreaks(_flowBuf, want === 'all' ? 'ocean' : want);
    if (FLOW_COUNT > 0) {
      gl.useProgram(flatProg);
      gl.uniformMatrix4fv(flatProg.u.uMVP, false, MVP);
      const oceanish = want !== 'wind';
      /* Calm: normal alpha (not additive) + lower opacity — additive streaks on
         currents pitch were the remaining >3 flashes/s source under Calm. */
      const curA = _calm
        ? (overlayMode === 'current' ? 0.34 : 0.14)
        : (overlayMode === 'current' ? 0.72 : 0.28);
      if (oceanish) gl.uniform4f(flatProg.u.uCol, 0.45, 0.88, 0.95, curA);
      else gl.uniform4f(flatProg.u.uCol, 0.92, 0.96, 1.0, _calm ? 0.22 : 0.38);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.flowStreaks);
      gl.bufferData(gl.ARRAY_BUFFER, _flowBuf.subarray(0, FLOW_COUNT * 3), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(flatProg.a.aPos); gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, _calm ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
      gl.depthMask(false);
      gl.drawArrays(gl.LINES, 0, FLOW_COUNT);
      gl.depthMask(true); gl.disable(gl.BLEND);
      disableAll();
    }
    if (want === 'all' || want === 'wind') {
      const nW = fillFlowStreaks(_flowBuf, 'wind');
      if (nW > 0 && overlayMode === 'wind') {
        gl.useProgram(flatProg);
        gl.uniformMatrix4fv(flatProg.u.uMVP, false, MVP);
        gl.uniform4f(flatProg.u.uCol, 0.95, 0.97, 1.0, _calm ? 0.24 : 0.42);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf.flowStreaks);
        gl.bufferData(gl.ARRAY_BUFFER, _flowBuf.subarray(0, nW * 3), gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(flatProg.a.aPos); gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, _calm ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
        gl.depthMask(false);
        gl.drawArrays(gl.LINES, 0, nW);
        gl.depthMask(true); gl.disable(gl.BLEND);
        disableAll();
      }
    }
  }

  /* herds / carcass marks — biology that moves from orbit */
  {
    if (!_lifeMarkBuf) _lifeMarkBuf = new Float32Array(800 * 3);
    const lifeN = fillLifeMarks(_lifeMarkBuf, W);
    if (lifeN > 0 && !isPinnedEarth(W.rule)) {
      gl.useProgram(flatProg);
      gl.uniformMatrix4fv(flatProg.u.uMVP, false, MVP);
      const pulse = _calm ? 0.7 : (0.62 + Math.sin(presentTime() * 2.4) * 0.22);
      gl.uniform4f(flatProg.u.uCol, 0.42 + pulse * 0.25, 1.0, 0.38 + pulse * 0.15, 0.55 + pulse * 0.28);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.flowStreaks);
      gl.bufferData(gl.ARRAY_BUFFER, _lifeMarkBuf.subarray(0, lifeN * 3), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(flatProg.a.aPos); gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.depthMask(false);
      gl.drawArrays(gl.LINES, 0, lifeN);
      gl.depthMask(true); gl.disable(gl.BLEND);
      disableAll();
    }
  }

  /* clouds */
  if (R.atmoStrength > 0.2 && !S.cloudFree) {
    m4trs(TMP, S.q, px, py, pz, scale * cloudShellMul(R));
    const mv = m4mul(_TMP2, view, TMP), mvp = m4mul(_TMP3, proj, mv);
    gl.useProgram(cloudProg);
    gl.uniformMatrix4fv(cloudProg.u.uMVP, false, mvp);
    gl.uniformMatrix4fv(cloudProg.u.uModel, false, TMP);
    gl.uniform3fv(cloudProg.u.uSun, sun);
    gl.uniform3fv(cloudProg.u.uCam, camPos);
    if (cloudProg.u.uTime) gl.uniform1f(cloudProg.u.uTime, (S._t || 0) * 0.001);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.cloud);
    gl.enableVertexAttribArray(cloudProg.a.aPos); gl.vertexAttribPointer(cloudProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.cloudCov);
    gl.enableVertexAttribArray(cloudProg.a.aCov); gl.vertexAttribPointer(cloudProg.a.aCov, 1, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.cloudIdx);
    gl.drawElements(gl.TRIANGLES, CLOUD_COUNT, gl.UNSIGNED_INT, 0);
    gl.depthMask(true); gl.disable(gl.BLEND);
    disableAll();
  }

  /* entities */
  if (S.entFade > 0.01 && ENT.n > 0) {
    gl.useProgram(entProg);
    gl.uniformMatrix4fv(entProg.u.uMVP, false, MVP);
    gl.uniform3fv(entProg.u.uCamLocal, camLocal);
    gl.uniform3fv(entProg.u.uSun, sun);
    gl.uniform1f(entProg.u.uFade, S.entFade);
    if (entProg.u.uEntGain) gl.uniform1f(entProg.u.uEntGain, S.entGain ?? 1);
    gl.uniform1f(entProg.u.uCols, ATLAS_COLS);
    gl.uniform1f(entProg.u.uXRay, xray);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.uniform1i(entProg.u.uTex, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.quad);
    const ac = gl.getAttribLocation(entProg, 'aCorner');
    gl.enableVertexAttribArray(ac); gl.vertexAttribPointer(ac, 3, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(ac, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.inst);
    const defs = [['iPos', 3, 0], ['iScale', 1, 12], ['iTile', 1, 16], ['iTint', 3, 20]];
    for (const [nm, sz, off] of defs) {
      const li = gl.getAttribLocation(entProg, nm);
      gl.enableVertexAttribArray(li); gl.vertexAttribPointer(li, sz, gl.FLOAT, false, 32, off); gl.vertexAttribDivisor(li, 1);
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 12, ENT.n);
    gl.enable(gl.CULL_FACE); gl.disable(gl.BLEND);
    for (const [nm] of defs) { const li = gl.getAttribLocation(entProg, nm); gl.vertexAttribDivisor(li, 0); }
    disableAll();

    // Local LOD — low-poly meshes for entities with body plans (retire pure billboards close-in)
    if (S.entFade > 0.45 && meshProg) {
      drawEntityMeshes(MVP, sun, S.entFade);
    }
  }

  /* atmosphere */
  if (R.atmoStrength > 0.05) {
    const atmoMul = atmoShellMul(R);
    m4trs(TMP, S.q, px, py, pz, scale * atmoMul);
    m3fromM4rot(NRM, TMP, 1 / (scale * atmoMul));
    const mv = m4mul(_TMP2, view, TMP), mvp = m4mul(_TMP3, proj, mv);
    gl.useProgram(atmoProg);
    gl.uniformMatrix4fv(atmoProg.u.uMVP, false, mvp);
    gl.uniformMatrix4fv(atmoProg.u.uModel, false, TMP);
    gl.uniformMatrix3fv(atmoProg.u.uNrmMat, false, NRM);
    gl.uniform3fv(atmoProg.u.uSun, sun);
    gl.uniform3fv(atmoProg.u.uCam, camPos);
    gl.uniform3fv(atmoProg.u.uAtmo, R.atmo);
    gl.uniform1f(atmoProg.u.uAtmoK, R.atmoStrength * (1.05 + (W.gases.dust || 0) * 0.5));
    if (atmoProg.u.uOzone) gl.uniform1f(atmoProg.u.uOzone, W.ozone || 0);
    if (atmoProg.u.uAerosol) {
      const cv = climVisualBoost(S);
      gl.uniform1f(atmoProg.u.uAerosol, clamp(
        (W.gases.dust || 0) + (W.gases.sulphate || 0) * 2 + cv.warm, 0, 1));
    }
    if (atmoProg.u.uMag) {
      const mag = (R.magnetosphere || 0) * (R.earthLike && !R.deepTime ? 0.22 : 1);
      gl.uniform1f(atmoProg.u.uMag, mag);
    }
    if (atmoProg.u.uTime) gl.uniform1f(atmoProg.u.uTime, (S._t || 0) * 0.001);
    if (atmoProg.u.uCalm) gl.uniform1f(atmoProg.u.uCalm, _calm ? 1 : 0);
    if (atmoProg.u.uExposure) gl.uniform1f(atmoProg.u.uExposure, _exposure);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.sph);
    gl.enableVertexAttribArray(atmoProg.a.aPos); gl.vertexAttribPointer(atmoProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.sphIdx);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false); gl.cullFace(gl.FRONT);
    gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
    gl.cullFace(gl.BACK); gl.depthMask(true); gl.disable(gl.BLEND);
    disableAll();
  }

  /* diegetic health orb — pinned to the spin pole, not in lunar orbit */
  if (!inXR) {
    const upX = MODEL[1];
    const upY = MODEL[5];
    const upZ = MODEL[9];
    const pole = Math.hypot(upX, upY, upZ) || 1;
    const hx = px + (upX / pole) * 1.05 * scale;
    const hy = py + (upY / pole) * 1.05 * scale;
    const hz = pz + (upZ / pole) * 1.05 * scale;
    m4trs(TMP, [0, 0, 0, 1], hx, hy, hz, 0.028 * scale);
    const hCol = [
      lerp(0.8, 0.2, W.health),
      lerp(0.2, 0.75, W.health),
      lerp(0.25, 0.55, W.health),
    ];
    if (W.state === 'snowball') { hCol[0] = 0.7; hCol[1] = 0.85; hCol[2] = 1; }
    if (W.state === 'moist-greenhouse') { hCol[0] = 1; hCol[1] = 0.4; hCol[2] = 0.1; }
    gl.useProgram(healthProg);
    gl.uniformMatrix4fv(healthProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
    gl.uniform1f(healthProg.u.uScale, 1);
    gl.uniform3fv(healthProg.u.uCol, hCol);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.sph);
    gl.enableVertexAttribArray(healthProg.a.aPos); gl.vertexAttribPointer(healthProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.sphIdx);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
    gl.disable(gl.BLEND); disableAll();
  } else {
    const hx = px + 0.28, hy = py + 0.15, hz = pz - 0.1;
    m4trs(TMP, [0, 0, 0, 1], hx, hy, hz, 0.025);
    const hCol = [
      lerp(0.8, 0.2, W.health),
      lerp(0.2, 0.75, W.health),
      lerp(0.25, 0.55, W.health),
    ];
    if (W.state === 'snowball') { hCol[0] = 0.7; hCol[1] = 0.85; hCol[2] = 1; }
    if (W.state === 'moist-greenhouse') { hCol[0] = 1; hCol[1] = 0.4; hCol[2] = 0.1; }
    gl.useProgram(healthProg);
    gl.uniformMatrix4fv(healthProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
    gl.uniform1f(healthProg.u.uScale, 1);
    gl.uniform3fv(healthProg.u.uCol, hCol);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.sph);
    gl.enableVertexAttribArray(healthProg.a.aPos); gl.vertexAttribPointer(healthProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.sphIdx);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
    gl.disable(gl.BLEND); disableAll();
  }

  /* orbit guides — spin axis, equator, ecliptic (tilt becomes visible) */
  {
    const climTools = S.orbitGuides || S.orbitFlash > (S._t || 0)
      || ['tilt', 'spin', 'moon', 'solar', 'shade', 'co2', 'o2', 'aerosol'].includes(S.activeTool || '');
    const flash = S.orbitFlash > (S._t || 0);
    const show = climTools || flash || S.orbitGuides;
    if (show) {
      ensureOrbitGuides(W.obliquity || 0);
      const { ORBIT_AXIS_COUNT, ORBIT_EQ_COUNT, ORBIT_ECL_COUNT } = getCounts();
      const a = flash ? 0.95 : (climTools ? 0.7 : 0.32);
      gl.useProgram(flatProg);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.depthMask(false);
      // Axis (cyan) — day spin poles
      drawOrbitLines(flatProg, MVP, buf.orbitAxis, ORBIT_AXIS_COUNT, [0.45, 0.85, 1.0, a]);
      // Equator (soft white)
      drawOrbitLines(flatProg, MVP, buf.orbitEq, ORBIT_EQ_COUNT, [0.85, 0.9, 1.0, a * 0.45]);
      // Ecliptic (gold) — orbital plane; angle from equator = obliquity
      drawOrbitLines(flatProg, MVP, buf.orbitEcl, ORBIT_ECL_COUNT, [1.0, 0.78, 0.32, a * 0.85]);
      gl.depthMask(true); gl.disable(gl.BLEND); disableAll();
    }
  }

  /* Saturn rings — equatorial annulus with a Cassini gap. */
  if (wantsRings(R)) {
    ensureRings(true);
    const { RING_COUNT } = getCounts();
    if (RING_COUNT && buf.rings) {
      gl.useProgram(flatProg);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.depthMask(false);
      drawOrbitLines(flatProg, MVP, buf.rings, RING_COUNT, [0.92, 0.84, 0.62, 0.42]);
      gl.depthMask(true); gl.disable(gl.BLEND); disableAll();
    }
  } else if (getCounts()._ringsOn) {
    ensureRings(false);
  }

  /* Host star(s) on the sky shell — before moons so satellites stay foreground */
  drawHostLights(proj, view, camPos, sun, scale, inXR);

  /* Moons — one mesh per satellite, position/phase from sky ephemeris */
  const sats = W.bodies?.sats || [];
  const skySats = W.sky?.sats || [];
  for (let si = 0; si < sats.length; si++) {
    const sat = sats[si];
    if (!sat || (sat.mass || 0) < 0.05) continue;
    const pay = skySats[si];
    const dir = pay?.dir || W._moonDir || [1, 0, 0];
    const dist = Math.max(0.35, sat.a || 1);
    const mass = Math.max(0.05, Math.min(3, sat.mass || 1));
    const rad = Math.max(0.25, Math.min(2.5, sat.radius || 1));
    const re = 1.52 + dist * 0.42 + si * 0.08;
    const lx = dir[0] * re;
    const ly = dir[1] * re;
    const lz = dir[2] * re;
    const wx = MODEL[0] * lx + MODEL[4] * ly + MODEL[8] * lz + MODEL[12];
    const wy = MODEL[1] * lx + MODEL[5] * ly + MODEL[9] * lz + MODEL[13];
    const wz = MODEL[2] * lx + MODEL[6] * ly + MODEL[10] * lz + MODEL[14];
    let moonR = (inXR ? 0.018 : 0.055) * Math.cbrt(mass) * (rad * 1.12 / dist) * scale;
    if (pay?.angRad > 0) moonR *= clamp(pay.angRad / 0.009, 0.55, 1.85);
    if (sats.length > 1) moonR *= 1.1 + si * 0.12;
    moonR = Math.max(moonR, (inXR ? 0.016 : 0.038) * scale);
    m4trs(TMP, [0, 0, 0, 1], wx, wy, wz, moonR);
    const toMoon = [wx - px, wy - py, wz - pz];
    const ml = Math.hypot(...toMoon) || 1;
    const mdir = [toMoon[0] / ml, toMoon[1] / ml, toMoon[2] / ml];
    const lit = pay?.illum != null
      ? clamp(pay.illum, 0.06, 1)
      : clamp(0.5 + 0.5 * (mdir[0] * sun[0] + mdir[1] * sun[1] + mdir[2] * sun[2]), 0.06, 1);
    const earthshine = 0.1 + (W.iceFrac || 0) * 0.08 + (W.meanLife || 0) * 0.04;
    const warm = lit < 0.35 ? 1.08 : 1;
    const alb = sat.albedo != null ? clamp(sat.albedo * 5.5, 0.35, 1.6) : 1;
    const hue = si === 0 ? [0.70, 0.665, 0.60] : [0.74, 0.68, 0.64];
    let seed = sat.seed;
    if (seed == null) {
      seed = 3.7;
      for (let k = 0; k < (sat.id || '').length; k++) seed = (seed + (sat.id.charCodeAt(k) % 17)) % 17;
    }
    gl.useProgram(bodyProg);
    gl.uniformMatrix4fv(bodyProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
    gl.uniformMatrix4fv(bodyProg.u.uModel, false, TMP);
    gl.uniform3fv(bodyProg.u.uSun, sun);
    gl.uniform3fv(bodyProg.u.uCam, camPos);
    gl.uniform3fv(bodyProg.u.uCol, [hue[0] * warm, hue[1] * warm, hue[2]]);
    gl.uniform1f(bodyProg.u.uShine, (0.88 + earthshine * (1 - si * 0.15)) * alb * lit);
    gl.uniform1f(bodyProg.u.uRough, 0.25);
    gl.uniform1f(bodyProg.u.uSeed, seed % 17);
    gl.uniform1f(bodyProg.u.uExposure, _exposure);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.sph);
    gl.enableVertexAttribArray(bodyProg.a.aPos); gl.vertexAttribPointer(bodyProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.sphIdx);
    gl.enable(gl.DEPTH_TEST);
    gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
    disableAll();
  }

  /* L1 solar shade — dark disc between sun and planet */
  if ((W.solarShade || 0) > 0.002) {
    const d = 1.85 * scale;
    const sx = px - sun[0] * d, sy = py - sun[1] * d, sz = pz - sun[2] * d;
    const shadeR = (0.04 + W.solarShade * 0.12) * scale * (inXR ? 0.5 : 1);
    m4trs(TMP, [0, 0, 0, 1], sx, sy, sz, shadeR);
    gl.useProgram(healthProg);
    gl.uniformMatrix4fv(healthProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
    gl.uniform1f(healthProg.u.uScale, 1);
    gl.uniform3fv(healthProg.u.uCol, [0.08, 0.09, 0.12]);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.sph);
    gl.enableVertexAttribArray(healthProg.a.aPos); gl.vertexAttribPointer(healthProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.sphIdx);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
    gl.disable(gl.BLEND); disableAll();
  }

  if (inXR && hands) {
    gl.useProgram(flatProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.sph);
    gl.enableVertexAttribArray(flatProg.a.aPos); gl.vertexAttribPointer(flatProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.sphIdx);
    for (const h of hands) {
      if (!h.active) continue;
      m4trs(TMP, [0, 0, 0, 1], h.pos[0], h.pos[1], h.pos[2], h.grab ? 0.017 : 0.011);
      gl.uniformMatrix4fv(flatProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
      if (h.grab) gl.uniform4f(flatProg.u.uCol, 0.55, 0.78, 1.0, 1.0);
      else if (h.gesture === 'pinch') gl.uniform4f(flatProg.u.uCol, 0.9, 0.7, 0.3, 1.0);
      else gl.uniform4f(flatProg.u.uCol, 0.30, 0.36, 0.48, 1.0);
      gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
    }
    disableAll();
  }

  /* Orrery table — shelf worlds as tinted mini spheres around a star */
  if (S.table?.enabled && S.table.slots?.length) {
    tickTable(S.table, 0.016);
    const origin = inXR ? [0, 0, 0] : [0, -1.15, 0];
    const th = S.table.height || 0.92;
    const xz = inXR ? 1 : 0.38;
    gl.useProgram(healthProg);
    m4trs(TMP, [0, 0, 0, 1], origin[0], origin[1] + th - 0.04, origin[2], (S.table.radius || 0.55) * xz);
    gl.uniformMatrix4fv(healthProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
    gl.uniform1f(healthProg.u.uScale, 1);
    gl.uniform3fv(healthProg.u.uCol, [0.16, 0.14, 0.12]);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.sph);
    gl.enableVertexAttribArray(healthProg.a.aPos); gl.vertexAttribPointer(healthProg.a.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.sphIdx);
    gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
    const starR = (S.table.starScale || 0.04) * (inXR ? 1 : 0.4);
    m4trs(TMP, [0, 0, 0, 1], origin[0], origin[1] + th + 0.05, origin[2], starR);
    gl.uniformMatrix4fv(healthProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
    gl.uniform3fv(healthProg.u.uCol, [1.0, 0.85, 0.45]);
    gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
    for (const sl of S.table.slots) {
      if (sl.live) continue;
      const p = slotWorldPos(S.table, sl, origin, xz);
      const sc = (sl.scale || 0.055) * (inXR ? 1 : 0.5);
      const active = S.table.activeId === sl.id;
      m4trs(TMP, [0, 0, 0, 1], p[0], p[1], p[2], sc * (active ? 1.15 : 1));
      gl.uniformMatrix4fv(healthProg.u.uMVP, false, m4mul(_TMP2, m4mul(_TMP3, proj, view), TMP));
      const tint = sl.tint || [0.35, 0.55, 0.75];
      gl.uniform3fv(healthProg.u.uCol, active
        ? [Math.min(1, tint[0] + 0.25), Math.min(1, tint[1] + 0.2), Math.min(1, tint[2] + 0.15)]
        : tint);
      gl.drawElements(gl.TRIANGLES, SPH_COUNT, gl.UNSIGNED_INT, 0);
    }
    disableAll();
  }
}
