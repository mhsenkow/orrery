/** Per-cell terrain, biosphere, transient, and overlay colour baker.
 *  Extracted from vr/render.js (#18). */

import { clamp, lerp } from './math.js';
import { NC, DIR, NBR } from './sphere.js';
import { W } from './world.js';
import { lifeRGB, oceanLifeRGB, GUILD_RGB } from './sim/lifeColour.js';
import { BIOMES } from './sim/ecology.js';
import { GROUND, presentTime, tidePhase, waterStage, hash01, wearAt } from './sim/present.js';
import { usesWhittakerCover } from './sim/planetKind.js';
import { applyOverlay } from './sim/overlay.js';
import { BRUSH } from './sim/god/brush.js';
import { localSeaLevel, isSubmerged } from './sim/cellSurface.js';
import { illuminantGain, starTeffOf, isSunTeff } from './sim/illum.js';

/* Render-side easing for lightning and the flare wash. The sim keeps its own
   values (fire ignition and darkOrbit read them); these only smooth what is
   painted, so the picture never snaps and no bright flash exceeds FLASH_PEAK. */
const FLASH_TAU_MS = 300;
const FLASH_PEAK = 0.6;
const FLARE_TAU_MS = 1000;
const FLARE_PEAK_K = 0.15; // flare clamp 1.2 × 0.15 = 0.18 at most
let _flashShown = new Float32Array(0);
let _flareShown = 0;
let _easeLastMs = 0;
let _calmLights = false;

/** Calm lights: no bolt flashes; flare wash still eases in, just dimmer. */
export function setCalmLights(on) { _calmLights = !!on; }
/** Read current Calm lights flag (for localview / flowviz / agents). */
export function isCalmLights() { return _calmLights; }

const WASH_FEATHER_KM = 150;
let _warheadCells = null;
let _plumeCells = null;
let _reentryCells = null;
let _mushroomAmt = null;
let _mushroomCore = null;
let _bfsSeen = null;
let _bfsQ = null;
let _localDist = null;
let _localFocus = -1;
let _localHover = -1;
let _localWash = false;
let _guildHL = null;

function u8round(x) {
  return Math.max(0, Math.min(255, Math.round(x)));
}

function oceanDepth01(depth) {
  const z = Math.max(0, depth);
  const shelf = 1 - Math.exp(-z * 6.5);
  const deep = Math.log1p(z * 4.2) / Math.log1p(5.04);
  return clamp(shelf * 0.62 + deep * 0.38, 0, 1);
}

/** Overlay ink composites over terrain colour. Never mutates the rest of the globe. */
function applyInk(dat, previewSet, strokeFade) {
  const wantWash = _localWash && _localDist;
  const wantHover = _localHover >= 0;
  const wantGuild = !!( _guildHL && W.guildDens?.[_guildHL]);
  const wantPreview = !!(BRUSH.previewCenter >= 0 || previewSet);
  if (!wantWash && !wantHover && !wantGuild && !wantPreview && !W.strokeMark) return;
  for (let c = 0; c < NC; c++) {
    const o = c << 2;
    let r = dat[o], g = dat[o + 1], b = dat[o + 2];
    if (wantWash) {
      const d = _localDist[c];
      let k = 0;
      if (d <= 0) k = c === _localFocus ? 0.14 : 0.07;
      else if (d < WASH_FEATHER_KM) k = 0.07 * (1 - d / WASH_FEATHER_KM);
      if (k > 0.002) {
        r = lerp(r, 255, k);
        g = lerp(g, 248, k);
        b = lerp(b, 236, k * 0.8);
      }
    }
    if (wantHover && c === _localHover) {
      r = lerp(r, 255, 0.38);
      g = lerp(g, 236, 0.28);
      b = lerp(b, 160, 0.16);
    }
    const stroke = W.strokeMark?.[c] || 0;
    if (stroke > 0.03) {
      const k = stroke * 0.72;
      r = lerp(r, 255, k);
      g = lerp(g, 210, k);
      b = lerp(b, 70, k);
      W.strokeMark[c] = stroke * strokeFade;
    }
    if (BRUSH.previewCenter === c) {
      r = lerp(r, 255, 0.62);
      g = lerp(g, 228, 0.45);
      b = lerp(b, 80, 0.28);
    } else if (previewSet?.has(c)) {
      r = lerp(r, 255, 0.32);
      g = lerp(g, 214, 0.24);
      b = lerp(b, 70, 0.14);
    }
    if (wantGuild) {
      const dens = W.guildDens[_guildHL][c] || 0;
      const rgb = GUILD_RGB[_guildHL];
      if (dens > 0.06 && rgb) {
        const k = 0.35 + dens * 0.55;
        r = lerp(r, rgb[0], k);
        g = lerp(g, rgb[1], k);
        b = lerp(b, rgb[2], k);
      } else {
        r = lerp(r, 18, 0.55);
        g = lerp(g, 22, 0.55);
        b = lerp(b, 28, 0.55);
      }
    }
    dat[o] = u8round(r);
    dat[o + 1] = u8round(g);
    dat[o + 2] = u8round(b);
  }
}

export function bakeCellColours(_cellDat, opts = {}) {
  const { alpha = 1, overlayMode = "none", localWash = false, localDist = null, localFocus = -1, localHover = -1, guildHL = null } = opts;
  _localWash = localWash; _localDist = localDist; _localFocus = localFocus; _localHover = localHover; _guildHL = guildHL;
  /* Compositing order (load-bearing):
   *  1. substrate — ocean / land / ice / lava / ash / sulfur / dust
   *  2. cover — vegetation, guild, biome membership, wetness
   *  3. transients — foam, storm, snowball, greenhouse, albedo paint
   *  4. ink — overlay, local wash (inside only, feathered), hover, stroke, brush
   * Terrain is written to _cellDat; ink composites after; spreadVertexDat bilinearises. */
  const R = W.rule;
  const pigment = W.dominantPigment;
  const season = W.season || 0;
  const preview = BRUSH.preview;
  const previewSet = preview?.length ? new Set(preview) : null;
  const t0 = (typeof performance !== 'undefined') ? performance.now() : 0;
  /* Ease the painted flash and flare toward the sim values. dt is clamped so a
     long pause does not jump; the first bake after a gap starts from the target. */
  const dtMs = _easeLastMs ? clamp(t0 - _easeLastMs, 0, 1000) : 0;
  _easeLastMs = t0;
  const aFlash = dtMs ? 1 - Math.exp(-dtMs / FLASH_TAU_MS) : 1;
  const aFlare = dtMs ? 1 - Math.exp(-dtMs / FLARE_TAU_MS) : 1;
  if (_flashShown.length !== NC) _flashShown = new Float32Array(NC);
  _flareShown += ((W.flareGlow || 0) - _flareShown) * aFlare;
  const tick = W._tickIndex || 0;
  const strokeFade = bakeCellColours._strokeAt === tick ? 1 : Math.exp(-0.14);
  bakeCellColours._strokeAt = tick;
  /* Warhead tip cells — brighter than the fading tracer trail (§322).
     Also track boost-plume and reentry cells for colour boost (§323–324). */
  if (!_warheadCells || _warheadCells.length !== NC) _warheadCells = new Uint8Array(NC);
  else _warheadCells.fill(0);
  if (!_plumeCells || _plumeCells.length !== NC) _plumeCells = new Uint8Array(NC);
  else _plumeCells.fill(0);
  if (!_reentryCells || _reentryCells.length !== NC) _reentryCells = new Uint8Array(NC);
  else _reentryCells.fill(0);
  for (const f of W.flight || []) {
    if (f.dead || !f.path?.length) continue;
    const idx = Math.min(f.path.length - 1, Math.floor(f.at || 0));
    const hc = f.path[idx];
    if (hc >= 0 && hc < NC) _warheadCells[hc] = 1;
    if (f.phase === 'boost' && f.plume > 0.05 && f.from >= 0 && f.from < NC) {
      _plumeCells[f.from] = Math.min(255, 40 + ((f.plume * 200) | 0));
    }
    if (f.phase === 'reentry' && hc >= 0 && hc < NC) _reentryCells[hc] = 1;
  }
  /* Mushroom cloud paint cache (§325) — stem + expanding cap, not a smudge. */
  if (!_mushroomAmt || _mushroomAmt.length !== NC) _mushroomAmt = new Float32Array(NC);
  else _mushroomAmt.fill(0);
  if (!_mushroomCore || _mushroomCore.length !== NC) _mushroomCore = new Uint8Array(NC);
  else _mushroomCore.fill(0);
  if (!_bfsSeen || _bfsSeen.length !== NC) _bfsSeen = new Uint8Array(NC);
  for (const m of W.mushrooms || []) {
    const c = m.cell | 0;
    if (c < 0 || c >= NC) continue;
    const age = m.age || 0;
    const pow = Math.max(0.4, m.power || 1);
    const capR = Math.min(5, 1 + ((age / 4) | 0) + (pow > 1.2 ? 1 : 0));
    const grow = Math.min(1, age / 5);
    const fade = age < 28 ? 1 : Math.max(0, 1 - (age - 28) / 28);
    const strength = grow * fade * pow;
    _mushroomAmt[c] = Math.max(_mushroomAmt[c], strength);
    _mushroomCore[c] = Math.max(_mushroomCore[c], Math.min(255, ((m.fireball || 0) * 200 + (age < 8 ? 180 : 40)) | 0));
    _bfsSeen.fill(0);
    _bfsSeen[c] = 1;
    if (!_bfsQ) _bfsQ = new Int32Array(NC * 2);
    _bfsQ[0] = c; _bfsQ[1] = 0;
    let head = 0, tail = 2;
    while (head < tail) {
      const x = _bfsQ[head++], d = _bfsQ[head++];
      if (d > 0) {
        const ring = d === capR ? 1.15 : (d < capR ? 0.55 : 0.25);
        _mushroomAmt[x] = Math.max(_mushroomAmt[x], strength * ring * (d === capR ? 1 : 0.7));
      }
      if (d >= capR) continue;
      for (let k = 0; k < 4; k++) {
        const n = NBR[x * 4 + k];
        if (!_bfsSeen[n]) { _bfsSeen[n] = 1; _bfsQ[tail++] = n; _bfsQ[tail++] = d + 1; }
      }
    }
  }
  const _deep = [0, 0, 0], _seaCol = [0, 0, 0], _col = [0, 0, 0];
  for (let c = 0; c < NC; c++) {
    const temp = lerp(W.prevTemp[c], W.temp[c], alpha);
    const life = lerp(W.prevLife[c], W.life[c], alpha);
    const ice = lerp(W.prevIce[c], W.ice[c], alpha);
    const sea = localSeaLevel(W, c);
    const inter = W.intertidal?.[c] || 0;
    let col;
    if (isSubmerged(W, c)) {
      const d = oceanDepth01(sea - W.h[c]);
      _deep[0] = lerp(16, 4, d); _deep[1] = lerp(32, 8, d); _deep[2] = lerp(48, 14, d);
      const base = R.ocean(1 - d);
      const tint = W._epoch?.oceanRgb;
      if (tint) {
        _seaCol[0] = base[0] * 0.45 + tint[0] * 0.55;
        _seaCol[1] = base[1] * 0.45 + tint[1] * 0.55;
        _seaCol[2] = base[2] * 0.45 + tint[2] * 0.55;
      } else {
        _seaCol[0] = base[0]; _seaCol[1] = base[1]; _seaCol[2] = base[2];
      }
      if (ice > 0.5) {
        col = _col; col[0] = 222; col[1] = 234; col[2] = 246;
      } else {
        col = _col;
        col[0] = lerp(_seaCol[0], _deep[0], 0.5);
        col[1] = lerp(_seaCol[1], _deep[1], 0.5);
        col[2] = lerp(_seaCol[2], _deep[2], 0.5);
      }
      // Sea ice leads / polynyas — not a flat white sheet. Item 142.
      if (ice > 0.35 && ice < 0.85) {
        const lead = hash01((DIR[c * 3] * 4096) | 0, ((DIR[c * 3 + 1] * 4096) | 0) ^ 0x11fe);
        if (lead > 0.7) {
          col[0] = lerp(col[0], 40, 0.55); col[1] = lerp(col[1], 90, 0.55); col[2] = lerp(col[2], 140, 0.55);
        } else {
          col[0] = 222; col[1] = 234; col[2] = 246;
        }
      } else if (ice >= 0.85) {
        col[0] = 248; col[1] = 251; col[2] = 255;
      }
      // Whitecaps / wind roughness — storm brightens the sea
      const wind = Math.hypot(W.windU?.[c] || 0, W.windV?.[c] || 0);
      const seaState = Math.max(wind, W.waveHt?.[c] || 0);
      if (seaState > 0.28 && ice < 0.3) {
        const foam = clamp(Math.pow(seaState, 3) * 0.55, 0, 0.45);
        col[0] = lerp(col[0], 235, foam); col[1] = lerp(col[1], 238, foam); col[2] = lerp(col[2], 245, foam);
      }
      const sst = W.oceanSurf?.[c];
      if (sst != null && ice < 0.25) {
        const warm = clamp((sst - 0.45) * 1.4, -0.35, 0.45);
        col[0] += warm * 28;
        col[1] += warm * 8;
        col[2] -= warm * 22;
      }
      if ((W.precip?.[c] || 0) > 0.25 && ice < 0.2) {
        const rk = clamp(W.precip[c], 0, 1) * 0.22;
        col[0] *= (1 - rk); col[1] *= (1 - rk); col[2] *= (1 - rk * 0.65);
      }
      const npp = W.npp?.[c] || 0;
      const sed = W.sediment?.[c] || 0;
      if (npp > 0.08) {
        const k = clamp(npp, 0, 1) * 0.55;
        const bloomCol = oceanLifeRGB(W, c, npp);
        col[0] = lerp(col[0], bloomCol[0], k);
        col[1] = lerp(col[1], bloomCol[1], k);
        col[2] = lerp(col[2], bloomCol[2], k);
      }
      if (sed > 0.12) {
        const k = clamp(sed, 0, 1) * 0.45;
        col[0] = lerp(col[0], 180, k); col[1] = lerp(col[1], 140, k); col[2] = lerp(col[2], 70, k);
      }
      if (d < 0.22 && ice < 0.2 && npp < 0.28 && temp > 0.48) {
        const tk = (1 - d / 0.22) * 0.55;
        col[0] = lerp(col[0], 36, tk); col[1] = lerp(col[1], 178, tk); col[2] = lerp(col[2], 186, tk);
      }
      const bloom = Math.max(life * (W.h[c] < sea && (sea - W.h[c]) < 0.14 ? 1 : 0.35), W.reef[c]);
      if (bloom > 0.12) {
        const k = clamp((bloom - 0.12) / 0.7, 0, 1) * (R.earthLike ? 0.6 : 1);
        if (W.reef[c] > 0.05 && temp > 0.74 && life < 0.15) {
          col[0] = lerp(col[0], 245, k); col[1] = lerp(col[1], 242, k); col[2] = lerp(col[2], 235, k);
        } else {
          const live = oceanLifeRGB(W, c, bloom);
          col[0] = lerp(col[0], live[0], k * 0.8);
          col[1] = lerp(col[1], live[1], k * 0.85);
          col[2] = lerp(col[2], live[2], k * 0.75);
        }
      }
      if (W.flow?.[c] > 0.8 && (sea - W.h[c]) < 0.08) {
        const k = Math.min(0.42, Math.log1p(W.flow[c]) * 0.12);
        col[0] = lerp(col[0], 190, k); col[1] = lerp(col[1], 150, k); col[2] = lerp(col[2], 80, k);
      }
      // Storm field / surge — named cyclones read as bright rain + muddy surge
      const storm = W.stormField?.[c] || 0;
      const surge = W.surgeField?.[c] || 0;
      const trail = W.stormTrail?.[c] || 0;
      if (trail > 0.12 && ice < 0.4) {
        const tk = clamp(trail, 0, 1) * 0.35;
        col[0] = lerp(col[0], 255, tk); col[1] = lerp(col[1], 190, tk * 0.8); col[2] = lerp(col[2], 70, tk * 0.5);
      }
      if (storm > 0.08 && ice < 0.35) {
        const sk = clamp(storm, 0, 1);
        col[0] = lerp(col[0], 36, sk * 0.62);
        col[1] = lerp(col[1], 52, sk * 0.5);
        col[2] = lerp(col[2], 78, sk * 0.4);
        if (W.h[c] < sea) {
          col[0] = lerp(col[0], 230, sk * 0.38);
          col[1] = lerp(col[1], 235, sk * 0.4);
          col[2] = lerp(col[2], 245, sk * 0.42);
        }
      }
      if (surge > 0.01) {
        const gk = clamp(surge * 12, 0, 1);
        col[0] = lerp(col[0], 90, gk * 0.4);
        col[1] = lerp(col[1], 130, gk * 0.35);
        col[2] = lerp(col[2], 150, gk * 0.45);
      }
      if (inter > 0.15 && (sea - W.h[c]) < 0.035) {
        col[0] = lerp(col[0], 125, inter * 0.5);
        col[1] = lerp(col[1], 115, inter * 0.45);
        col[2] = lerp(col[2], 72, inter * 0.4);
      }
    } else if (W.noSurface) {
      const extra = {
        lava: 0, vent: 0, rock: 0, dust: 0,
        lat: Math.abs(DIR[c * 3 + 1]),
        x: DIR[c * 3],
        y: DIR[c * 3 + 1],
        z: DIR[c * 3 + 2],
        pSeen: W.pSeen?.[c],
        chroma: W.chroma?.[c] || 0,
        spot: W.spot?.[c] || 0,
        converg: W.converg?.[c] || 0,
        locked: !!R.tidallyLocked,
        hotLon: W._hotspotLon || 0,
        sunX: W._sunDir?.[0] ?? 1,
        sunZ: W._sunDir?.[2] ?? 0,
      };
      col = R.land(temp, 0, 0, 0, ice, extra);
    } else {
      const e = (W.h[c] - sea) / (1 - sea + 1e-6);
      const extra = {
        black: R.daisyworld ? (W.blackDaisy[c] || 0) : 0,
        white: R.daisyworld ? (W.whiteDaisy[c] || 0) : 0,
        lava: W.lava?.[c] || 0,
        vent: W.shellVent?.[c] || 0,
        rock: W.rock?.[c] || 0,
        dust: W.dust?.[c] || 0,
        lat: Math.abs(DIR[c * 3 + 1]),
        x: DIR[c * 3],
        y: DIR[c * 3 + 1],
        z: DIR[c * 3 + 2],
      };
      col = R.land(temp, W.moist[c], life, e, ice, extra);
      // Intertidal ochre — coast that breathes with the presentation tide
      if (inter > 0.08) {
        const wet = (W.tideWet?.[c] || 0) * 0.35 + tidePhase(c) * 0.65;
        const mr = 150 + wet * 40, mg = 118 + wet * 22, mb = 68;
        const ik = clamp(inter, 0, 1) * (0.55 + wet * 0.35);
        col[0] = lerp(col[0], mr, ik); col[1] = lerp(col[1], mg, ik); col[2] = lerp(col[2], mb, ik);
      }
      const biome = W.biome ? BIOMES[W.biome[c]] : '';
      const gnd = biome && GROUND[biome];
      if (gnd && ice < 0.45 && usesWhittakerCover(W._planetKind, W)) {
        let gr = gnd[0], gg = gnd[1], gb = gnd[2];
        const w1 = W.biomeMix?.[c];
        const b2 = W.biome2 != null ? BIOMES[W.biome2[c]] : null;
        const g2 = b2 && GROUND[b2];
        if (g2 && w1 < 0.92) {
          const w2 = 1 - w1;
          gr = gr * w1 + g2[0] * w2;
          gg = gg * w1 + g2[1] * w2;
          gb = gb * w1 + g2[2] * w2;
        }
        const k = life > 0.12 ? 0.16 : 0.34;
        col[0] = lerp(col[0], gr, k); col[1] = lerp(col[1], gg, k); col[2] = lerp(col[2], gb, k);
      }
      const cd = W.coastDist?.[c];
      if (cd != null && cd >= 0 && cd < 160 && ice < 0.4) {
        const k = (1 - cd / 160) * 0.18;
        col[0] = lerp(col[0], 194, k); col[1] = lerp(col[1], 168, k); col[2] = lerp(col[2], 118, k);
      }
      const autumn = Math.max(0, -Math.sin(season) * DIR[c * 3 + 1]);
      if (autumn > 0.3 && life > 0.1 && ice < 0.45 && usesWhittakerCover(W._planetKind, W)
        && (biome === 'tempDeciduous' || biome === 'boreal' || biome === 'tempRainforest')) {
        const k = Math.min(0.4, autumn * 0.45) * Math.min(1, life * 2);
        col[0] = lerp(col[0], 196, k); col[1] = lerp(col[1], 108, k); col[2] = lerp(col[2], 40, k);
      }
      // Surface water only — groundwater is not a colour. Streams stay off the
      // vertex bake (they are lines on the map / a shader trunk) so continents
      // do not go blue from D8 pile-up.
      const wet = waterStage(c);
      if (wet.stage === 'lake' && ice < 0.55) {
        const lk = Math.min(0.62, 0.28 + wet.amount * 0.38);
        col[0] = lerp(col[0], 14, lk); col[1] = lerp(col[1], 42, lk); col[2] = lerp(col[2], 66, lk);
      } else if (wet.stage === 'river' && ice < 0.55) {
        const fk = Math.min(0.32, wet.amount * 0.42);
        col[0] = lerp(col[0], 18, fk); col[1] = lerp(col[1], 46, fk); col[2] = lerp(col[2], 68, fk);
      } else if (wet.stage === 'pond' && ice < 0.5) {
        const pk = wet.amount * 0.28;
        col[0] = lerp(col[0], 24, pk); col[1] = lerp(col[1], 54, pk); col[2] = lerp(col[2], 72, pk);
      } else if ((wet.stage === 'sheet' || wet.stage === 'drip') && ice < 0.45) {
        const sk = wet.stage === 'drip' ? wet.amount * 0.08 : wet.amount * 0.16;
        col[0] *= (1 - sk); col[1] *= (1 - sk * 0.88); col[2] *= (1 - sk * 0.5);
      }
      // Convergent boundaries sit in a slight shadow — plates made this relief
      if (W.bound?.[c] === 1 && ice < 0.4) {
        col[0] *= 0.9; col[1] *= 0.88; col[2] *= 0.86;
      } else if (W.bound?.[c] === 0 && ice < 0.5) {
        col[0] = lerp(col[0], 168, 0.12); col[1] = lerp(col[1], 78, 0.1); col[2] = lerp(col[2], 52, 0.08);
      } else if (W.bound?.[c] === 2 && ice < 0.4) {
        col[0] = lerp(col[0], 210, 0.08); col[1] = lerp(col[1], 170, 0.06); col[2] = lerp(col[2], 70, 0.05);
      }
      const lava = W.lava?.[c] || 0;
      if (lava > 0.04) {
        const k = clamp(lava, 0, 1);
        col[0] = lerp(col[0], 255, k);
        col[1] = lerp(col[1], 70 + (1 - k) * 40, k);
        col[2] = lerp(col[2], 18, k * 0.9);
      }
      const precipL = W.precip?.[c] || 0;
      if (precipL > 0.28 && ice < 0.35) {
        const rk = clamp(precipL, 0, 1) * 0.2;
        col[0] *= (1 - rk); col[1] *= (1 - rk * 0.9); col[2] *= (1 - rk * 0.72);
      }
      const stormL = W.stormField?.[c] || 0;
      const trailL = W.stormTrail?.[c] || 0;
      const surgeL = W.surgeField?.[c] || 0;
      if (trailL > 0.12 && ice < 0.4) {
        const tk = clamp(trailL, 0, 1) * 0.28;
        col[0] = lerp(col[0], 255, tk); col[1] = lerp(col[1], 190, tk * 0.8); col[2] = lerp(col[2], 70, tk * 0.5);
      }
      if (stormL > 0.12 && ice < 0.4) {
        const sk = clamp(stormL, 0, 1) * 0.42;
        col[0] = lerp(col[0], 36, sk); col[1] = lerp(col[1], 48, sk); col[2] = lerp(col[2], 72, sk);
      }
      if (surgeL > 0.01) {
        const gk = clamp(surgeL * 12, 0, 1);
        col[0] = lerp(col[0], 210, gk * 0.28); col[1] = lerp(col[1], 110, gk * 0.22); col[2] = lerp(col[2], 48, gk * 0.18);
      }
      // Seasonal phenology green wave. Item 140.
      const lat = DIR[c * 3 + 1];
      const spring = Math.max(0, Math.sin(season + lat * 1.2));
      if (!R.daisyworld && life > 0.06 && ice < 0.7) {
        const k = clamp((life - 0.06) / 0.55, 0, 1) * (0.75 + spring * 0.35);
        const live = lifeRGB(W, c, life);
        if (live) {
          const mix = R.earthLike ? (0.4 + k * 0.35) : (0.55 + k * 0.4);
          col[0] = lerp(col[0], live[0], mix);
          col[1] = lerp(col[1], live[1], mix);
          col[2] = lerp(col[2], live[2], mix);
        } else if (R.earthLike && !W._epoch?.noGrass) {
          let lr = lerp(col[0], 22, k * 0.35), lg = lerp(col[1], 140, k * 0.4), lb = lerp(col[2], 48, k * 0.3);
          if (pigment === 'bchl') { lr = lerp(lr, 140, 0.35); lg = lerp(lg, 50, 0.35); lb = lerp(lb, 120, 0.35); }
          if (pigment === 'retinal') { lr = lerp(lr, 180, 0.4); lg = lerp(lg, 40, 0.4); lb = lerp(lb, 140, 0.4); }
          const mix = 0.35 + k * 0.25;
          col[0] = lerp(col[0], lr, mix); col[1] = lerp(col[1], lg, mix); col[2] = lerp(col[2], lb, mix);
        } else {
          const nr = lerp(22, 4, k), ng = lerp(255, 150, k), nb = lerp(12, 42, k);
          const mix = clamp(0.55 + k * 0.45, 0, 1) * (1 - clamp((ice - 0.35) / 0.5, 0, 1) * 0.6);
          col[0] = lerp(col[0], nr, mix); col[1] = lerp(col[1], ng, mix); col[2] = lerp(col[2], nb, mix);
        }
      }
      if (W.bifRock?.[c] > 0.2) {
        const k = W.bifRock[c] * 0.4;
        col[0] = lerp(col[0], 120, k); col[1] = lerp(col[1], 70, k); col[2] = lerp(col[2], 40, k);
      }
      if (W.ejecta?.[c] > 0.15) {
        const k = W.ejecta[c] * 0.35;
        col[0] = lerp(col[0], 90, k); col[1] = lerp(col[1], 85, k); col[2] = lerp(col[2], 80, k);
      }
      if (W.stromatolite?.[c] > 0.2) {
        const k = W.stromatolite[c] * 0.3;
        col[0] = lerp(col[0], 100, k); col[1] = lerp(col[1], 110, k); col[2] = lerp(col[2], 90, k);
      }
      if (W.sulfurPaint?.[c] > 0.05) {
        const t = W.sulfurPaint[c];
        const sr = t < 0.3 ? 220 : t < 0.6 ? 220 : 40;
        const sg = t < 0.3 ? 200 : t < 0.6 ? 120 : 30;
        const sb = t < 0.3 ? 40 : t < 0.6 ? 30 : 30;
        col[0] = lerp(col[0], sr, 0.35); col[1] = lerp(col[1], sg, 0.35); col[2] = lerp(col[2], sb, 0.35);
      }
      const build = W.build?.[c] || 0;
      if (!R.daisyworld && build > 0.12) {
        const k = clamp((build - 0.12) / 0.7, 0, 1);
        const sr = lerp(168, 92, k), sg = lerp(148, 88, k), sb = lerp(120, 78, k);
        const bk = 0.55 + k * 0.4;
        col[0] = lerp(col[0], sr, bk); col[1] = lerp(col[1], sg, bk); col[2] = lerp(col[2], sb, bk);
      }
      const wornL = wearAt(c);
      if (wornL > 0.06 && ice < 0.5) {
        const k = clamp((wornL - 0.06) / 0.7, 0, 1) * 0.3;
        col[0] = lerp(col[0], 150, k); col[1] = lerp(col[1], 128, k * 0.85); col[2] = lerp(col[2], 96, k * 0.7);
      }
      const ashL = W.ash?.[c] || 0;
      if (ashL > 0.02) {
        const k = clamp(ashL, 0, 1);
        col[0] = lerp(col[0], 152, k * 0.85);
        col[1] = lerp(col[1], 144, k * 0.85);
        col[2] = lerp(col[2], 132, k * 0.85);
      }
      const fireL = W.fire?.[c] || 0;
      if (fireL > 0.02) {
        const k = clamp(fireL, 0, 1);
        col[0] = lerp(col[0], 255, Math.min(1, k * 1.15));
        col[1] = lerp(col[1], 98 + (1 - k) * 70, k);
        col[2] = lerp(col[2], 26, k * 0.85);
      }
      const toxL = W.toxin?.[c] || 0;
      if (toxL > 0.02) {
        const k = clamp(toxL, 0, 1) * 0.72;
        col[0] = lerp(col[0], 148, k); col[1] = lerp(col[1], 152, k); col[2] = lerp(col[2], 58, k);
      }
      const radL = W.rad?.[c] || 0;
      if (radL > 0.02) {
        const k = clamp(radL, 0, 1) * 0.95;
        col[0] = lerp(col[0], 168, k); col[1] = lerp(col[1], 150, k); col[2] = lerp(col[2], 188, k);
      }
      const disL = W.disease?.[c] || 0;
      if (disL > 0.04) {
        const k = clamp(disL, 0, 1) * 0.5;
        col[0] = lerp(col[0], 150, k); col[1] = lerp(col[1], 74, k); col[2] = lerp(col[2], 52, k);
      }
      const warL = W.warFront?.[c] || 0;
      if (warL > 0.03) {
        const k = clamp(warL, 0, 1) * 0.7;
        col[0] = lerp(col[0], 44, k); col[1] = lerp(col[1], 36, k); col[2] = lerp(col[2], 32, k);
      }
      if (W.state === 'snowball' && life < 0.2) { col[0] = lerp(col[0], 230, 0.5); col[1] = lerp(col[1], 235, 0.5); col[2] = lerp(col[2], 245, 0.5); }
      if (W.state === 'moist-greenhouse' && life < 0.2) { col[0] = lerp(col[0], 200, 0.3); col[1] = lerp(col[1], 100, 0.3); col[2] = lerp(col[2], 60, 0.3); }
    }
    /* Tracer: something in flight. Cold blue-white, deliberately unlike
       lightning's warm yellow, so a missile track and a thunderstorm are never
       confused. The tail is written by `ordnanceTick`, which fades it behind the
       warhead — so the track shows direction, which is the one thing a defender
       needs to know. Elevated arcs upload via `flightArcPoints` (§82, 321–322).
       Geom budget: W.dark.geomBudgetMs (default 1.5 ms) for arcs + mushrooms. */
    const traceL = W.tracer?.[c] || 0;
    const plumeBoost = (_plumeCells?.[c] || 0) / 255;
    const reentry = _reentryCells?.[c];
    if (traceL > 0.02 || _warheadCells?.[c] || plumeBoost > 0.02 || reentry) {
      const k = _warheadCells?.[c] || reentry
        ? Math.max(0.85, clamp(traceL, 0, 1))
        : clamp(Math.max(traceL, plumeBoost), 0, 1);
      const bright = reentry ? 1.45 : _warheadCells?.[c] ? 1.25 : plumeBoost > 0.1 ? 1.35 : 1.1;
      // Boost plume leans warm amber; reentry is white-hot (§323–324).
      const tr = plumeBoost > 0.1 ? 255 : 210;
      const tg = plumeBoost > 0.1 ? 200 : reentry ? 255 : 240;
      const tb = plumeBoost > 0.1 ? 140 : 255;
      col = [
        lerp(col[0], tr, Math.min(1, k * bright)),
        lerp(col[1], tg, Math.min(1, k * bright)),
        lerp(col[2], tb, Math.min(1, k * (bright + 0.05))),
      ];
    }
    /* Mushroom: white-hot core, orange expanding cap, dark stem (§325). */
    const mush = _mushroomAmt?.[c] || 0;
    const mushCore = (_mushroomCore?.[c] || 0) / 255;
    const fb = W.fireball?.[c] || 0;
    if (mush > 0.04 || mushCore > 0.05 || fb > 0.05) {
      const hot = Math.max(mushCore, fb, mush > 0.7 ? 0.35 : 0);
      if (hot > 0.08) {
        // Fireball — near-white then yellow.
        const k = Math.min(1, hot * 1.15);
        col = [
          lerp(col[0], 255, k),
          lerp(col[1], 245, k * 0.95),
          lerp(col[2], 200, k * 0.55),
        ];
      }
      if (mush > 0.06) {
        // Cap / stem — saturated orange-red that reads from orbit.
        const k = clamp(mush, 0, 1.4) * 0.92;
        col = [
          lerp(col[0], 255, k),
          lerp(col[1], 110, k * 0.85),
          lerp(col[2], 28, k * 0.7),
        ];
        // Stem darkening under the cap at the epicentre.
        if (mushCore < 0.15 && mush > 0.35) {
          col = [col[0] * 0.72, col[1] * 0.55, col[2] * 0.45];
        }
      }
    }
    /* Shockwave ring — bright white-cyan expanding rim (§327). */
    const shock = W.shockwave?.[c] || 0;
    if (shock > 0.05) {
      const k = clamp(shock, 0, 1.4) * 0.95;
      col = [
        lerp(col[0], 255, k),
        lerp(col[1], 250, k),
        lerp(col[2], 230, k * 0.9),
      ];
    }
    /* Smoke columns — dense charcoal (§328). */
    const smk = W.smoke?.[c] || 0;
    if (smk > 0.04) {
      const k = clamp(smk, 0, 1) * 0.62;
      col = [lerp(col[0], 38, k), lerp(col[1], 36, k), lerp(col[2], 34, k)];
    }
    /* Fallout / ash scar — sick yellow-brown when rad is hot. */
    const radL = W.rad?.[c] || 0;
    const ashL = W.ash?.[c] || 0;
    if (radL > 0.12 || ashL > 0.25) {
      const k = clamp(Math.max(radL * 0.85, ashL * 0.55), 0, 1) * 0.7;
      col = [lerp(col[0], 160, k), lerp(col[1], 140, k * 0.7), lerp(col[2], 60, k * 0.5)];
    }
    /* Chem / bio / EMP / intercept surface signatures. */
    const chem = W.chemPlume?.[c] || 0;
    if (chem > 0.04) {
      const k = clamp(chem, 0, 1) * 0.85;
      col = [lerp(col[0], 120, k), lerp(col[1], 210, k), lerp(col[2], 50, k)];
    }
    const bio = W.bioBloom?.[c] || 0;
    if (bio > 0.04) {
      const k = clamp(bio, 0, 1) * 0.8;
      col = [lerp(col[0], 170, k), lerp(col[1], 70, k), lerp(col[2], 55, k)];
    }
    const empH = W.empHalo?.[c] || 0;
    if (empH > 0.04 || (W._empPulse || 0) > 0.2) {
      const k = clamp(Math.max(empH, (W._empPulse || 0) * 0.35), 0, 1) * (_calmLights ? 0.28 : 0.7);
      col = [lerp(col[0], 90, k), lerp(col[1], 160, k), lerp(col[2], 255, k)];
    }
    const ix = W.ixFlash?.[c] || 0;
    if (ix > 0.05) {
      const k = clamp(ix, 0, 1.4) * (_calmLights ? 0.35 : 1);
      col = [lerp(col[0], 255, k), lerp(col[1], 140, k * 0.85), lerp(col[2], 40, k * 0.6)];
    }
    /* Player polity — soft warm rim so "us" is legible. */
    const pid = W.playerPolity ?? -1;
    if (pid >= 0 && W.owner?.[c] === pid && (W.border?.[c] || 0) > 0.4) {
      col = [
        lerp(col[0], 255, 0.22),
        lerp(col[1], 210, 0.18),
        lerp(col[2], 120, 0.12),
      ];
    }
    /* Night-side war: when the grid is down, firestorms own the dark half. */
    const gridOut = (W._empUntil || 0) > (W._tickIndex | 0);
    const fireL2 = W.fire?.[c] || 0;
    if (gridOut && fireL2 > 0.08) {
      const k = clamp(fireL2, 0, 1) * 0.95;
      col = [
        lerp(col[0], 255, k),
        lerp(col[1], 90, k * 0.8),
        lerp(col[2], 20, k * 0.5),
      ];
    }
    /* Contested border glow — hue + value, colour-blind safe (§334, 338). */
    if ((W.border?.[c] || 0) > 0.5) {
      const oid = W.owner?.[c] ?? -1;
      const p = oid >= 0 ? W._polityIndex?.get(oid) : null;
      const pc = p?.color || [0.7, 0.7, 0.75];
      // Value lift so hue alone is never the only cue.
      const val = 0.35 + 0.45 * Math.max(pc[0], pc[1], pc[2]);
      const k = 0.22 + (W.fought?.[c] || 0) * 0.02;
      col = [
        lerp(col[0], pc[0] * 255 * val, k),
        lerp(col[1], pc[1] * 255 * val, k),
        lerp(col[2], pc[2] * 255 * val, k),
      ];
    }
    /* Aurora. A flare pushes the oval down toward the equator and a planet with
       a weak dynamo has no oval at all — it just lights up. `auroraLat` carries
       how far down it reached, so the picture states the magnetosphere. */
    const auroraP = W.auroraPower || 0;
    if (auroraP > 0.02) {
      const lat = Math.abs(DIR[c * 3 + 1]);
      const edge = W.auroraLat ?? 0.82;
      if (lat > edge) {
        const band = clamp((lat - edge) / Math.max(0.08, 1 - edge), 0, 1);
        const k = clamp(auroraP, 0, 1.4) * band * 0.55;
        col = [lerp(col[0], 60, k * 0.5), lerp(col[1], 244, k), lerp(col[2], 150, k * 0.8)];
      }
    }
    /* The flare itself: stellar events wash the disc. Nuclear flash is local —
       keyed to the last detonation so the whole planet doesn't go white. */
    const flare = _flareShown;
    if (flare > 0.02) {
      const k = clamp(flare, 0, 1.2) * FLARE_PEAK_K;
      col = [lerp(col[0], 255, k), lerp(col[1], 248, k), lerp(col[2], 220, k * 0.75)];
    }
    const blast = W._blastFlash || 0;
    if (blast > 0.02) {
      const dc = W._lastDetCell | 0;
      let fall = 0.12; // faint global rim so the flash still reads from orbit
      if (dc >= 0 && dc < NC) {
        const dot = DIR[c * 3] * DIR[dc * 3]
          + DIR[c * 3 + 1] * DIR[dc * 3 + 1]
          + DIR[c * 3 + 2] * DIR[dc * 3 + 2];
        fall = Math.max(fall, clamp((dot - 0.72) / 0.28, 0, 1));
      }
      const k = clamp(blast, 0, 1.2) * fall * (_calmLights ? 0.28 : 0.7);
      col = [lerp(col[0], 255, k), lerp(col[1], 230, k * 0.9), lerp(col[2], 180, k * 0.55)];
    }
    /* Lightning. Outside the land branch on purpose — most of it is over water,
       which is where the cyclones are. A bolt is brief and very bright, so it
       reads on the day side too, but it is unmistakable on the night side. */
    _flashShown[c] += ((_calmLights ? 0 : (W.flash?.[c] || 0)) - _flashShown[c]) * aFlash;
    const flashL = Math.min(FLASH_PEAK, _flashShown[c]);
    if (flashL > 0.02) {
      const k = clamp(flashL, 0, 1);
      col = [
        lerp(col[0], 255, Math.min(1, k * 1.2)),
        lerp(col[1], 250, Math.min(1, k * 1.1)),
        lerp(col[2], 210, k),
      ];
    }
    if (!W.noSurface && W.dust[c] > 0.1) {
      const d = W.dust[c];
      col = [lerp(col[0], 180, d), lerp(col[1], 140, d), lerp(col[2], 90, d)];
    }
    if (!W.noSurface && W.albedoPaint?.[c] > 0.04) {
      const a = clamp(W.albedoPaint[c], 0, 1) * 0.7;
      col = [lerp(col[0], 236, a), lerp(col[1], 232, a), lerp(col[2], 220, a)];
    }
    if (!W.noSurface && !isSubmerged(W, c) && (W.moist[c] || 0) > 0.45 && ice < 0.35) {
      const wk = clamp((W.moist[c] - 0.45) / 0.55, 0, 1) * 0.16;
      col = [col[0] * (1 - wk), col[1] * (1 - wk), col[2] * (1 - wk * 0.7)];
    }
    const fog = W.noSurface ? 0 : (W.fog?.[c] || 0);
    if (fog > 0.04 && ice < 0.4) {
      const fk = fog * 0.22;
      col = [lerp(col[0], 210, fk), lerp(col[1], 218, fk), lerp(col[2], 226, fk)];
    }
    const o = c << 2;
    _cellDat[o] = u8round(col[0]);
    _cellDat[o + 1] = u8round(col[1]);
    _cellDat[o + 2] = u8round(col[2]);
    _cellDat[o + 3] = u8round(clamp(temp, 0, 1) * 255);
  }
  if (overlayMode && overlayMode !== 'none') applyOverlay(W, _cellDat, null, NC, overlayMode);
  // Subtle polity tint when borders overlay is on (§15) — spare polityTint channel.
  if (overlayMode === 'borders' && W.polityTint && W.owner) {
    for (let c = 0; c < NC; c++) {
      const t = W.polityTint[c];
      if (!(t > 0.02) || (W.owner[c] ?? -1) < 0) continue;
      const p = W._polityIndex?.get(W.owner[c]);
      const col = p?.color;
      if (!col) continue;
      const o = c << 2;
      const k = 0.12 * t;
      _cellDat[o] = u8round(_cellDat[o] * (1 - k) + col[0] * 255 * k);
      _cellDat[o + 1] = u8round(_cellDat[o + 1] * (1 - k) + col[1] * 255 * k);
      _cellDat[o + 2] = u8round(_cellDat[o + 2] * (1 - k) + col[2] * 255 * k);
    }
  }
  const teff = starTeffOf(R);
  if (!isSunTeff(teff)) {
    const ig = illuminantGain(teff);
    for (let c = 0; c < NC; c++) {
      const o = c << 2;
      _cellDat[o] = u8round(_cellDat[o] * ig[0]);
      _cellDat[o + 1] = u8round(_cellDat[o + 1] * ig[1]);
      _cellDat[o + 2] = u8round(_cellDat[o + 2] * ig[2]);
    }
  }
  applyInk(_cellDat, previewSet, strokeFade);
}
