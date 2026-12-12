/** Live Planetary Cross-Section Cutaway (Wave 2 #1).
 *  Samples live `colstack.js` rock/substrate strata + ocean/ice + `aircol.js`
 *  8-sigma atmospheric sounding along the center transect of the localview patch
 *  and renders an interactive aquarium-style cutaway slice.
 *
 *  @provenance look */

import { clamp } from '../math.js';
import { SUBSTRATES } from './substrates.js';
import { STACK_DEPTH, STACK_EMPTY } from './colstack.js';
import { AIR_LEVELS, SIGMA, soundingAt } from './aircol.js';

let _cutawayOpen = false;

export function isCutawayOpen() { return _cutawayOpen; }
export function setCutawayOpen(on) { _cutawayOpen = Boolean(on); return _cutawayOpen; }
export function toggleCutaway() { _cutawayOpen = !_cutawayOpen; return _cutawayOpen; }

const ROCK_FALLBACK = Object.freeze([
  { name: 'basalt', rgb: [64, 68, 78] },
  { name: 'granite', rgb: [118, 108, 102] },
  { name: 'sediment', rgb: [152, 134, 102] },
  { name: 'metamorphic', rgb: [92, 86, 108] },
  { name: 'volcanic', rgb: [82, 54, 48] },
]);

function readStrata(W, c) {
  const out = [];
  const n = W.stackN ? (W.stackN[c] | 0) : 0;
  if (n > 0 && W.stackMat && W.stackM) {
    const base = c * STACK_DEPTH;
    for (let i = 0; i < n && i < STACK_DEPTH; i++) {
      const mat = W.stackMat[base + i];
      if (mat === STACK_EMPTY) continue;
      const meters = Math.max(1, W.stackM[base + i] || 0);
      const sub = SUBSTRATES[mat];
      out.push({
        mat,
        name: sub?.label || sub?.id || `mat-${mat}`,
        rgb: sub?.rgb || [104, 98, 92],
        meters,
      });
    }
  }
  if (!out.length) {
    const rk = W.rock ? (W.rock[c] | 0) : 0;
    const fb = ROCK_FALLBACK[rk % ROCK_FALLBACK.length] || ROCK_FALLBACK[0];
    const sed = W.sed ? Math.max(0, W.sed[c] || 0) : 0;
    if (sed > 0.05) {
      out.push({ mat: 2, name: 'sediment', rgb: [156, 138, 104], meters: Math.round(sed * 800) });
    }
    out.push({ mat: rk, name: fb.name, rgb: fb.rgb, meters: 3500 });
  }
  return out;
}

/** Sample a horizontal transect across `patch` (defaults to the center row). */
export function sampleTransect(W, patch, rowIndex = -1) {
  if (!W || !patch?.cells || !patch.side) return null;
  const side = patch.side;
  const row = rowIndex >= 0 && rowIndex < side ? rowIndex : (side >> 1);
  const sea = Number.isFinite(W.seaLevel) ? W.seaLevel : 0;
  const cols = [];
  let maxZKm = 14;
  let focusCol = null;

  for (let ix = 0; ix < side; ix++) {
    const c = patch.cells[row * side + ix];
    if (c == null || c < 0) {
      cols.push({ cell: -1, hole: true });
      continue;
    }
    const h = W.h ? (W.h[c] || 0) : 0;
    const elevKm = (h - sea) * 8.0; // ~8 km scale height
    const waterDepthKm = elevKm < 0 ? -elevKm : 0;
    const ice = W.ice ? clamp(W.ice[c] || 0, 0, 1) : 0;
    const clouds = W.clouds ? clamp(W.clouds[c] || 0, 0, 1) : 0;
    const precip = W.precip ? clamp(W.precip[c] || 0, 0, 1) : 0;
    const life = W.life ? clamp(W.life[c] || 0, 0, 1) : 0;
    const strata = readStrata(W, c);

    const snd = soundingAt(W, c);
    const levels = [];
    let freezeKm = null;
    let lclKm = snd?.lclKm ?? null;
    let cape = snd?.cape ?? 0;
    let elKm = snd?.elKm ?? null;

    if (snd?.levels?.length) {
      for (let l = 0; l < snd.levels.length; l++) {
        const lv = snd.levels[l];
        const zKm = Math.max(0, (lv.zM || 0) / 1000);
        if (zKm > maxZKm && zKm < 45) maxZKm = zKm;
        levels.push({
          sigma: SIGMA[l] ?? lv.sigma ?? (1 - l / AIR_LEVELS),
          zKm,
          tK: lv.tK || 273,
          q: lv.q || 0,
          uMs: lv.uMs || 0,
          vMs: lv.vMs || 0,
        });
        if (freezeKm == null && l > 0 && snd.levels[l - 1].tK >= 273.15 && lv.tK < 273.15) {
          const t0 = snd.levels[l - 1].tK;
          const t1 = lv.tK;
          const frac = (t0 - 273.15) / Math.max(0.01, t0 - t1);
          const z0 = (snd.levels[l - 1].zM || 0) / 1000;
          freezeKm = z0 + frac * (zKm - z0);
        }
      }
      if (freezeKm == null && snd.levels[0]?.tK < 273.15) freezeKm = 0;
    }

    const col = {
      cell: c,
      hole: false,
      ix,
      elevKm,
      waterDepthKm,
      ice,
      clouds,
      precip,
      life,
      strata,
      air: {
        hasAir: levels.length > 0,
        levels,
        freezeKm,
        lclKm: Number.isFinite(lclKm) ? lclKm : (clouds > 0.15 ? 1.8 : null),
        cape: Number.isFinite(cape) ? cape : 0,
        elKm: Number.isFinite(elKm) ? elKm : null,
      },
    };
    cols.push(col);
    if (ix === (side >> 1)) focusCol = col;
  }

  return {
    row,
    side,
    seaLevel: sea,
    maxZKm: clamp(maxZKm, 12, 30),
    minDepthKm: -6.5,
    cols,
    focus: focusCol || cols.find((x) => !x.hole) || null,
    atmoRgb: W.rule?.atmo || [0.32, 0.54, 0.88],
    airless: !!W.rule?.airless,
  };
}

/** Render the live planetary cross-section cutaway inside `rect = { x, y, w, h }`. */
export function drawCutaway(ctx, transect, rect, dpr = 1) {
  if (!ctx || !transect || !rect || rect.w < 40 || rect.h < 40) return;
  const { x, y, w, h } = rect;
  const { cols, maxZKm, minDepthKm, atmoRgb, airless } = transect;
  const n = cols.length;
  if (!n) return;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Layout bands: sky top ~54%, ocean+rock bottom ~46%
  const seaY = y + Math.round(h * 0.54);
  const pxPerKmUp = (seaY - (y + 14 * dpr)) / maxZKm;
  const pxPerKmDn = ((y + h - 8 * dpr) - seaY) / Math.abs(minDepthKm);
  const yOfKm = (km) => (km >= 0 ? seaY - km * pxPerKmUp : seaY - km * pxPerKmDn);

  // 1. Sky backdrop gradient (8-sigma troposphere -> stratosphere -> space)
  const skyGrad = ctx.createLinearGradient(0, y, 0, seaY);
  const ar = Math.round(clamp((atmoRgb[0] ?? 0.3) * 255, 16, 230));
  const ag = Math.round(clamp((atmoRgb[1] ?? 0.5) * 255, 22, 230));
  const ab = Math.round(clamp((atmoRgb[2] ?? 0.85) * 255, 34, 245));
  if (airless) {
    skyGrad.addColorStop(0, '#04060b');
    skyGrad.addColorStop(1, '#0b0e16');
  } else {
    skyGrad.addColorStop(0, '#070b14');
    skyGrad.addColorStop(0.35, `rgba(${(ar * 0.35) | 0},${(ag * 0.42) | 0},${(ab * 0.58) | 0},0.92)`);
    skyGrad.addColorStop(1, `rgba(${(ar * 0.65) | 0},${(ag * 0.74) | 0},${(ab * 0.88) | 0},0.95)`);
  }
  ctx.fillStyle = skyGrad;
  ctx.fillRect(x, y, w, seaY - y);

  // Deep mantle / lithosphere backdrop below sea level
  ctx.fillStyle = '#151218';
  ctx.fillRect(x, seaY, w, y + h - seaY);

  const colW = w / n;

  // 2. Per-column ocean, ice, rock strata, clouds, and precipitation curtains
  for (let i = 0; i < n; i++) {
    const col = cols[i];
    if (col.hole) continue;
    const cx0 = x + i * colW;
    const cw = Math.ceil(colW) + 0.5;
    const surfY = clamp(yOfKm(col.elevKm), y + 12 * dpr, y + h - 4 * dpr);

    // Ocean water column with Beer-Lambert depth tint
    if (col.waterDepthKm > 0.01) {
      const wGrad = ctx.createLinearGradient(0, seaY, 0, surfY);
      wGrad.addColorStop(0, 'rgba(34,158,196,0.88)');
      wGrad.addColorStop(0.35, 'rgba(18,92,148,0.92)');
      wGrad.addColorStop(1, 'rgba(8,26,58,0.98)');
      ctx.fillStyle = wGrad;
      ctx.fillRect(cx0, seaY, cw, Math.max(1, surfY - seaY));
    }

    // Floating sea ice or glacial ice sheet
    if (col.ice > 0.1) {
      const iceTopY = col.waterDepthKm > 0.01 ? seaY - Math.max(1.5, col.ice * 3.5 * dpr) : surfY - Math.max(2, col.ice * 5 * dpr);
      const iceH = Math.max(2 * dpr, col.ice * 6 * dpr);
      ctx.fillStyle = 'rgba(222,238,252,0.92)';
      ctx.fillRect(cx0, iceTopY, cw, iceH);
    }

    // Stacked geological strata from colstack.js
    let curY = surfY;
    const maxBot = y + h;
    const totalM = col.strata.reduce((acc, s) => acc + s.meters, 0) || 1;
    const availPx = Math.max(4, maxBot - curY);
    for (let sIdx = 0; sIdx < col.strata.length && curY < maxBot; sIdx++) {
      const st = col.strata[sIdx];
      const frac = st.meters / totalM;
      const sh = sIdx === col.strata.length - 1
        ? (maxBot - curY)
        : Math.max(2 * dpr, Math.min(maxBot - curY, availPx * Math.max(0.1, frac)));
      const [r, g, b] = st.rgb;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(cx0, curY, cw, sh + 0.5);
      // Subtle stratum bedding line
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(cx0, curY, cw, Math.max(0.8, 0.7 * dpr));
      curY += sh;
    }

    // Thin biosphere / canopy strip on vegetated land
    if (col.waterDepthKm <= 0.01 && col.life > 0.12 && col.ice < 0.6) {
      ctx.fillStyle = `rgba(68,168,84,${clamp(col.life, 0.35, 0.95).toFixed(2)})`;
      ctx.fillRect(cx0, surfY - Math.max(1.5, 2.5 * dpr), cw, Math.max(1.5, 2.5 * dpr));
    }

    // Atmospheric clouds, convective anvils, and precipitation curtains
    if (!airless && col.clouds > 0.14) {
      const baseKm = clamp(col.air.lclKm ?? 1.6, 0.8, 5.5);
      const capeBoost = clamp((col.air.cape || 0) / 1400, 0, 1);
      const topKm = clamp(
        col.air.elKm && capeBoost > 0.25 ? Math.min(maxZKm * 0.86, col.air.elKm) : baseKm + 1.4 + col.clouds * 3.8 + capeBoost * 5.0,
        baseKm + 1.0,
        maxZKm * 0.9,
      );
      const baseY = yOfKm(baseKm);
      const topY = yOfKm(topKm);
      // Rain / virga curtain underneath precipitating clouds
      if (col.precip > 0.12) {
        ctx.fillStyle = `rgba(128,176,232,${clamp(col.precip * 0.42, 0.1, 0.42).toFixed(2)})`;
        ctx.fillRect(cx0 + colW * 0.15, baseY, colW * 0.7, Math.max(0, Math.min(seaY, surfY) - baseY));
      }
      // Cloud deck + convective tower
      ctx.fillStyle = `rgba(232,240,252,${clamp(col.clouds * 0.82, 0.2, 0.85).toFixed(2)})`;
      ctx.fillRect(cx0, topY, cw, Math.max(2 * dpr, baseY - topY));
      // Anvil cap when CAPE is high
      if (capeBoost > 0.35) {
        ctx.fillStyle = 'rgba(244,248,255,0.72)';
        ctx.fillRect(cx0 - colW * 0.35, topY, colW * 1.7, Math.max(2 * dpr, 3 * dpr));
      }
    }
  }

  // 3. Freezing isotherm (0 °C / 273.15 K) dashed cyan curve
  if (!airless) {
    ctx.strokeStyle = 'rgba(130,224,255,0.82)';
    ctx.lineWidth = Math.max(1, 1.1 * dpr);
    ctx.setLineDash([4 * dpr, 3 * dpr]);
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < n; i++) {
      const col = cols[i];
      if (col.hole || col.air.freezeKm == null) continue;
      const fx = x + (i + 0.5) * colW;
      const fy = clamp(yOfKm(col.air.freezeKm), y + 10 * dpr, seaY);
      if (!started) { ctx.moveTo(fx, fy); started = true; }
      else ctx.lineTo(fx, fy);
    }
    if (started) ctx.stroke();
    ctx.setLineDash([]);

    // 4. Wind shear arrows across 8-sigma levels (every 3rd column, levels 1, 4, 7)
    const sampleLevels = [1, 4, 7];
    ctx.strokeStyle = 'rgba(255,222,138,0.76)';
    ctx.lineWidth = Math.max(1, 0.9 * dpr);
    const stepCol = Math.max(2, Math.round(n / 5));
    for (let i = 1; i < n; i += stepCol) {
      const col = cols[i];
      if (col.hole || !col.air.levels.length) continue;
      const cx = x + (i + 0.5) * colW;
      for (const lvIdx of sampleLevels) {
        const lv = col.air.levels[lvIdx];
        if (!lv) continue;
        const ay = clamp(yOfKm(lv.zKm), y + 14 * dpr, seaY - 4 * dpr);
        const len = clamp(lv.uMs * 0.55 * dpr, -14 * dpr, 14 * dpr);
        if (Math.abs(len) < 2 * dpr) continue;
        const dir = Math.sign(len);
        ctx.beginPath();
        ctx.moveTo(cx - len * 0.5, ay);
        ctx.lineTo(cx + len * 0.5, ay);
        ctx.lineTo(cx + len * 0.5 - dir * 3 * dpr, ay - 2 * dpr);
        ctx.moveTo(cx + len * 0.5, ay);
        ctx.lineTo(cx + len * 0.5 - dir * 3 * dpr, ay + 2 * dpr);
        ctx.stroke();
      }
    }
  }

  // 5. Sea-level reference line, focus vertical cursor, and compact readout strip
  ctx.strokeStyle = 'rgba(120,196,245,0.45)';
  ctx.lineWidth = Math.max(1, 0.8 * dpr);
  ctx.beginPath();
  ctx.moveTo(x, seaY);
  ctx.lineTo(x + w, seaY);
  ctx.stroke();

  const focusX = x + ((n >> 1) + 0.5) * colW;
  ctx.strokeStyle = 'rgba(255,216,118,0.55)';
  ctx.setLineDash([2 * dpr, 2 * dpr]);
  ctx.beginPath();
  ctx.moveTo(focusX, y + 12 * dpr);
  ctx.lineTo(focusX, y + h);
  ctx.stroke();
  ctx.setLineDash([]);

  // Header bar + scientific caption
  ctx.fillStyle = 'rgba(8,12,20,0.78)';
  ctx.fillRect(x, y, w, Math.round(14 * dpr));
  ctx.strokeStyle = 'rgba(120,165,220,0.4)';
  ctx.beginPath();
  ctx.moveTo(x, y + 0.5);
  ctx.lineTo(x + w, y + 0.5);
  ctx.stroke();

  const f = transect.focus;
  const topRock = f?.strata?.[0]?.name || 'crust';
  const capeTxt = f?.air?.cape > 50 ? ` · CAPE ${Math.round(f.air.cape)} J/kg` : '';
  const frzTxt = f?.air?.freezeKm != null ? ` · 0°C ${f.air.freezeKm.toFixed(1)} km` : '';
  const depthTxt = f?.waterDepthKm > 0.05 ? ` · depth ${f.waterDepthKm.toFixed(1)} km` : ` · elev ${(f?.elevKm || 0).toFixed(1)} km`;
  ctx.font = `${Math.max(8, Math.round(9 * dpr))}px ui-monospace, Menlo, monospace`;
  ctx.fillStyle = '#dce8fb';
  ctx.fillText(`CUTAWAY · ${topRock}${depthTxt}${frzTxt}${capeTxt}`, x + 6 * dpr, y + Math.round(10.5 * dpr));

  ctx.restore();
}

/** Inject a compact Cutaway toggle button into #localbar without bloating index.html. */
export function ensureCutawayButton(doc, onToggle) {
  if (!doc) return null;
  const bar = doc.querySelector?.('#localbar .local-tools');
  if (!bar) return null;
  let btn = bar.querySelector?.('[data-cutaway-btn]');
  if (!btn) {
    btn = doc.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-cutaway-btn', '1');
    btn.title = 'Toggle live planetary cross-section cutaway (rock strata + 8-sigma atmosphere)';
    btn.textContent = 'SLICE';
    btn.style.cssText = 'margin-left:4px;padding:2px 6px;border-radius:4px;border:1px solid rgba(255,255,255,0.16);background:rgba(16,24,38,0.78);color:#b9cce6;font:600 9px/1.2 ui-monospace,monospace;cursor:pointer;';
    btn.addEventListener('click', () => {
      const next = toggleCutaway();
      btn.setAttribute('aria-pressed', next ? 'true' : 'false');
      btn.style.background = next ? 'rgba(65,135,230,0.42)' : 'rgba(16,24,38,0.78)';
      btn.style.color = next ? '#ffffff' : '#b9cce6';
      onToggle?.(next);
    });
    bar.appendChild(btn);
  }
  btn.setAttribute('aria-pressed', _cutawayOpen ? 'true' : 'false');
  return btn;
}
