// @provenance look
/** Sky suite — Atmosphere, Storms, Coast, Compare desks.
 *  Live instruments + levers for the climate constructs you can see from orbit. */

import { clamp } from '../math.js';
import { W, chronLog, setWeatherSpeed } from '../world.js';
import { NC, DIR } from '../sphere.js';
import { setOrbit, setMoon } from './god/climate.js';
import { airBudget, formatSounding, soundingAt } from './aircol.js';
import { weatherSnapshot, droughtLabel, precipTypeAt, weatherCalib } from './weather.js';
import { waterBudget, CONV_LABELS } from './convect.js';
import { tideBudget, ROCHE_DISTANCE } from './tides.js';
import { circulationCellCount, windBandAt } from './wind.js';
import { rhinesJetCount, maybeReseedJets } from './jets.js';
import { synopticChartSVG, zonalMeanSVG } from './viz.js';
import { issueReceipt } from './god/receipt.js';
import { iconSVG } from './god/icons.js';
import { livePressureBar } from './substrateField.js';
import { dynamoFromInterior } from './core.js';
import {
  seedStorm, steerStorm, stormDeskSnapshot, tropicalFavor, midlatFavor,
  stormControl, setStormControl,
} from './storms.js';
import { coastDeskSnapshot, coastAtCell } from './coast.js';
import { systemBodyList, describeSky, scrubLivedSeason, skyTick } from './sky.js';
import { FANTASY_SCENARIOS, applySkyScenario, patchSkyBody } from './skyScenarios.js';
import { isLivedClock } from './clockFace.js';

let setOverlayFn = null;
let activeDesk = 'sky';
let selectedStormId = null;
let selectedBodyId = null;
let systemDragging = false;
let systemListSig = '';
/** @type {{ day: number, svg: string, label: string, cells: number, regime: string } | null} */
let compareA = null;
/** @type {{ day: number, svg: string, label: string, cells: number, regime: string } | null} */
let compareB = null;

/** Snapshot of everything the Sky desk shows. */
export function climateSnapshot(Wref = W) {
  const tide = tideBudget(Wref);
  const day = Wref.rotationPeriod || 1;
  const dayAbs = Math.abs(day);
  const cells = Wref.noSurface
    ? (Wref._jetCount || rhinesJetCount(dayAbs, Wref.rule?.radiusEarth || 11))
    : (Wref._windCells || circulationCellCount(dayAbs));
  const tiltDeg = ((Wref.obliquity || 0) * 180) / Math.PI;
  const seasonDeg = (((Wref.season || 0) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) * (180 / Math.PI);
  const moon = Wref.moon && Wref.moon.mass > 0.05 ? Wref.moon : null;
  const meanCloud = meanField(Wref.clouds);
  const meanWind = meanWindSpeed(Wref);
  const wr = Wref.rule?.worldRecord;
  return {
    tide,
    day: dayAbs,
    daySigned: day,
    cells,
    regime: Wref._windRegime || '—',
    itczDeg: (Wref._itczLat || 0) * (180 / Math.PI),
    tiltDeg,
    seasonDeg,
    moon,
    moonIllum: Wref.moonIllum,
    meanCloud,
    meanWind,
    rossby: Wref._rossby ?? null,
    rossbyNote: Wref._rossbyNote || '',
    tropPole: Wref._tropPole ?? null,
    colourMs: Wref._msColour ?? null,
    tickMs: Wref._msTick ?? null,
    msTable: Wref._ms || null,
    degraded: Wref._degraded || null,
    intertidalPct: (Wref.intertidalFrac || 0) * 100,
    meanPress: meanField(Wref.press),
    teqK: Wref.rule?.teqK ?? null,
    pressBar: livePressureBar(Wref),
    radiusEarth: Wref.rule?.radiusEarth ?? null,
    massEarth: Wref.rule?.massEarth ?? null,
    confidence: Wref.rule?.confidence ?? null,
    contested: Wref.rule?.contested ?? null,
    paramsNote: wr
      ? `${wr.name} · ${wr.radius?.v?.toFixed?.(2) ?? '—'} R⊕ · ${wr.mass?.v?.toFixed?.(2) ?? '—'} M⊕ · S=${wr.S?.v?.toPrecision?.(3) ?? '—'}`
      : null,
    terminatorKmh: Wref.sky?.terminatorKmh ?? null,
    skyLine: describeSky(Wref),
    springNote: tide.phase === 'springs'
      ? 'Syzygy — lunar + solar tides add'
      : tide.phase === 'neaps'
        ? 'Quadrature — tides partly cancel'
        : tide.phase === 'solar-only'
          ? 'No moon — solar tide only (~⅓ range)'
          : 'Between springs and neaps',
    spinNote: Wref.noSurface
      ? `${cells} zonal jets at a Rhines scale`
      : cells <= 1
      ? 'Slow rotator — one wide Hadley cell to the pole'
      : cells <= 3
        ? 'Earth-like three-cell banding from pressure and spin, not a lookup'
        : cells <= 5
          ? 'Fast spin — extra narrow bands'
          : 'Jovian multi-band regime',
  };
}

function meanField(arr) {
  if (!arr?.length) return 0;
  let s = 0, n = 0;
  for (let i = 0; i < arr.length; i += 31) { s += arr[i]; n++; }
  return s / Math.max(1, n);
}

function meanWindSpeed(Wref) {
  if (!Wref.windU) return 0;
  let s = 0, n = 0;
  for (let i = 0; i < Wref.windU.length; i += 31) {
    s += Math.hypot(Wref.windU[i], Wref.windV?.[i] || 0);
    n++;
  }
  return s / Math.max(1, n);
}

/** Ellipse with star at a focus + HZ annulus. */
function orbitSvg(rule) {
  const rec = rule?.worldRecord;
  if (!rec || !(rec.a?.v > 0)) {
    if (rule?.freeFloater) return `<p class="god-note">No orbit — free-floating.</p>`;
    return '';
  }
  const a = rec.a.v;
  const e = Math.min(0.97, rec.e?.v || 0);
  const b = a * Math.sqrt(1 - e * e);
  const c = a * e;
  const hz = rule.star?.hz;
  const maxA = Math.max(a * (1 + e), hz?.outer || 0, 0.02);
  const Wsvg = 220, Hsvg = 120, pad = 12;
  const sx = (x) => pad + ((x + maxA) / (2 * maxA)) * (Wsvg - 2 * pad);
  const sy = (y) => Hsvg / 2 - (y / maxA) * (Hsvg / 2 - pad);
  const cx = sx(c), cy = sy(0);
  const rx = ((a) / (2 * maxA)) * (Wsvg - 2 * pad);
  const ry = ((b) / maxA) * (Hsvg / 2 - pad);
  let hzG = '';
  if (hz) {
    const ri = (hz.inner / maxA) * (Wsvg / 2 - pad);
    const ro = (hz.outer / maxA) * (Wsvg / 2 - pad);
    hzG = `<circle cx="${sx(0)}" cy="${sy(0)}" r="${Math.max(2, ro)}" fill="rgba(80,180,90,.12)" stroke="none"/>` +
      `<circle cx="${sx(0)}" cy="${sy(0)}" r="${Math.max(1, ri)}" fill="var(--ground, #0c0f16)" stroke="none"/>`;
  }
  const star = `<circle cx="${sx(0)}" cy="${sy(0)}" r="4" fill="#ffcc66"/>`;
  const planet = `<circle cx="${sx(a - c)}" cy="${sy(0)}" r="5" fill="#7fb0e0"/>`;
  return `<svg viewBox="0 0 ${Wsvg} ${Hsvg}" width="100%" height="90" aria-label="Orbit to scale">` +
    `${hzG}<ellipse cx="${cx}" cy="${cy}" rx="${Math.max(4, rx)}" ry="${Math.max(3, ry)}" fill="none" stroke="#6c7688" stroke-width="1.2"/>` +
    `${star}${planet}</svg>` +
    `<p class="god-note">a=${a.toPrecision(3)} AU · e=${e.toFixed(3)}` +
    (hz ? ` · HZ ${hz.inner.toFixed(3)}–${hz.outer.toFixed(3)} AU` : '') + `</p>`;
}

/** Per-world day/tilt limits from the attached world record (if any). */
function rangesForWorld() {
  return W.rule?.panelRanges || {
    dayMin: 0.15, dayMax: 40, day: 1,
    tiltMin: 0, tiltMax: 90, tilt: 23,
    locked: false, retro: false, disabledTilt: false, disabledDay: false,
  };
}

/** Apply day-length (spin) from panel. Signed: negative = retrograde. */
export function applyDayLength(day) {
  const ranges = rangesForWorld();
  if (ranges.disabledDay || ranges.locked) {
    const locked = ranges.day || W.rotationPeriod || 1;
    return { ok: false, day: locked, cells: circulationCellCount(Math.abs(locked)), locked: true };
  }
  const mag = clamp(Math.abs(day), ranges.dayMin || 0.15, ranges.dayMax || 40);
  const next = (day < 0 || ranges.retro) && day !== 0 ? -mag : mag;
  // Keep signed period on the rule; climate uses |period| for cell count
  const prev = W.rotationPeriod || 1;
  W.rotationPeriod = next;
  if (W.rule) W.rule.rotationPeriod = next;
  W._gpgpuDirty = true;
  const spin = Math.abs(next) || 1;
  if (W.interior && !W.rule?.magnetosphereLocked) {
    W.interior.dynamo = dynamoFromInterior(W.interior, spin);
    W.magnetosphere = W.interior.dynamo;
    if (W.rule) W.rule.magnetosphere = W.interior.dynamo;
  }
  maybeReseedJets(W);
  const cells = W.noSurface
    ? (W._jetCount || rhinesJetCount(spin, W.rule?.radiusEarth || 11))
    : circulationCellCount(spin);
  const label = next < 0 ? `−${mag.toFixed(2)}× retro` : `${mag.toFixed(2)}×`;
  issueReceipt({
    tool: 'spin',
    cell: 0,
    intent: 'Day length',
    expected: W.noSurface
      ? `Day ${prev.toFixed(2)}× → ${label} · ~${cells} jets`
      : `Day ${prev.toFixed(2)}× → ${label} · ~${cells} cells/hem`,
  });
  chronLog(W.year, 'tool', 0, next, W.noSurface
    ? `Day → ${label} (${cells} jets)`
    : `Day → ${label} (${cells} bands)`);
  return { ok: true, day: next, cells };
}

/** Apply tilt degrees. Disabled on tidally locked worlds. */
export function applyTiltDeg(deg) {
  const ranges = rangesForWorld();
  if (ranges.disabledTilt || ranges.locked) {
    return setOrbit({ obliquity: 0 });
  }
  const max = ranges.tiltMax ?? 90;
  const rad = clamp(deg, 0, max) * Math.PI / 180;
  return setOrbit({ obliquity: rad });
}

/** Scrub seasonal phase (degrees of orbit). */
export function applySeasonDeg(deg) {
  const rad = (clamp(deg, 0, 360) * Math.PI) / 180;
  if (isLivedClock(W)) {
    scrubLivedSeason(W, rad);
  } else {
    W.season = rad;
    W.seasonHold = rad;
    skyTick(W);
  }
  W._gpgpuDirty = true;
  return { ok: true, season: W.season };
}

/** Moon mass + distance from panel (0 mass strips). Soft = no day-length multiply. */
export function applyMoonParams(mass, distance, soft = true) {
  const m = clamp(mass, 0, 3);
  const d = clamp(distance, ROCHE_DISTANCE, 3);
  if (m < 0.05) return setMoon(0.02, 2.2, { soft });
  return setMoon(m, d, { soft });
}

function deskTab(id, icon, label, title) {
  return `<button type="button" class="clim-desk-tab" data-desk="${id}" title="${title}" aria-pressed="${id === 'sky' ? 'true' : 'false'}">${iconSVG(icon)}<span class="btn-label">${label}</span></button>`;
}

/** Build inner HTML for the climate pane (suite chrome + desk panels). */
export function climatePanelChrome() {
  return `
    <p class="god-lead">
      Atmosphere you can read from orbit — spin, moon, storms, coasts.
    </p>

    <div class="clim-desks" role="tablist" aria-label="Sky desks">
      ${deskTab('sky', 'sky', 'Sky', 'Circulation, moon, tides')}
      ${deskTab('storm', 'stormdesk', 'Storms', 'Seed and track cyclones')}
      ${deskTab('wxdesk', 'weather', 'Weather', 'Convection, drought, warnings')}
      ${deskTab('coast', 'coastdesk', 'Coast', 'Intertidal and flood risk')}
      ${deskTab('compare', 'compare', 'Compare', 'Freeze A/B synoptic')}
      ${deskTab('system', 'sky', 'System', 'Body list — the orrery')}
      ${deskTab('fantasy', 'scenariostart', 'Fantasy', 'Multi-star and multi-moon scenarios')}
    </div>

    <div class="clim-desk on" data-desk-panel="sky" role="tabpanel">
      <div class="clim-strip" id="climStrip" aria-live="polite"></div>

      <div class="god-block clim-chart">
        <div class="god-h">${iconSVG('weather')}<span>Synoptic</span></div>
        <div id="climChart"></div>
        <p class="god-note" id="climChartNote">Pressure, wind, ITCZ. Past about two weeks this is not a forecast.</p>
        <div id="climZonal"></div>
        <p class="god-note">Zonal-mean temperature (gold), zonal wind (blue), vapour (green). Latitude, not height.</p>
      </div>

      <div class="god-block">
        <div class="god-h">${iconSVG('spin')}<span>Circulation</span></div>
        <div class="view-row">
          <label for="climDay" title="Rotation period vs Earth day">Day</label>
          <input type="range" id="climDay" min="15" max="800" value="100" step="5">
          <span class="val" id="climDayVal">1.00×</span>
        </div>
        <div class="view-row">
          <label for="climTilt" title="Obliquity">Tilt</label>
          <input type="range" id="climTilt" min="0" max="90" value="23" step="1">
          <span class="val" id="climTiltVal">23°</span>
        </div>
        <div class="view-row">
          <label for="climSeason" title="Orbital season phase">Season</label>
          <input type="range" id="climSeason" min="0" max="360" value="0" step="5">
          <span class="val" id="climSeasonVal">0°</span>
        </div>
        <p class="god-note" id="climSpinNote">Faster spin makes more, narrower wind bands.</p>
        <div id="climOrbit" class="clim-orbit"></div>
      </div>

      <div class="god-block">
        <div class="god-h">${iconSVG('moon')}<span>Moon &amp; tides</span></div>
        <div class="view-row">
          <label for="climMoonOn">Moon</label>
          <input type="checkbox" id="climMoonOn" checked>
          <span class="val" style="text-align:left;flex:1" id="climMoonState">on</span>
        </div>
        <div class="view-row" id="climMoonMassRow">
          <label for="climMoonMass">Mass</label>
          <input type="range" id="climMoonMass" min="5" max="200" value="100" step="5">
          <span class="val" id="climMoonMassVal">1.00 M</span>
        </div>
        <div class="view-row" id="climMoonDistRow">
          <label for="climMoonDist">Dist</label>
          <input type="range" id="climMoonDist" min="38" max="250" value="100" step="2">
          <span class="val" id="climMoonDistVal">1.00</span>
        </div>
        <p class="god-note" id="climTideNote">Springs add; neaps cancel. Roche floor is 0.38.</p>
      </div>

      <div class="god-block">
        <div class="god-h">${iconSVG('tabview')}<span>See it</span></div>
        <div class="tools clim-overlays" id="climOverlays">
          <button type="button" data-overlay="none">${iconSVG('inspect')}<span class="btn-label">Clear</span></button>
          <button type="button" data-overlay="press">${iconSVG('weather')}<span class="btn-label">Pressure</span></button>
          <button type="button" data-overlay="vapour">${iconSVG('weather')}<span class="btn-label">Vapour</span></button>
          <button type="button" data-overlay="wind">${iconSVG('spin')}<span class="btn-label">Wind</span></button>
          <button type="button" data-overlay="vort">${iconSVG('spin')}<span class="btn-label">Vorticity</span></button>
          <button type="button" data-overlay="current">${iconSVG('spin')}<span class="btn-label">Currents</span></button>
          <button type="button" data-overlay="storm">${iconSVG('stormdesk')}<span class="btn-label">Storms</span></button>
          <button type="button" data-overlay="tide">${iconSVG('moon')}<span class="btn-label">Tide</span></button>
          <button type="button" data-overlay="intertidal">${iconSVG('flats')}<span class="btn-label">Intertidal</span></button>
        </div>
        <p class="god-note">Pressure, wind, vorticity, currents — painted on the globe.</p>
      </div>

      <div class="clim-explain" id="climExplain"></div>
    </div>

    <div class="clim-desk" data-desk-panel="storm" role="tabpanel" hidden>
      <div class="clim-strip" id="stormStrip" aria-live="polite"></div>
      <div class="god-block">
        <div class="god-h">${iconSVG('stormdesk')}<span>Active track</span></div>
        <div id="stormList" class="clim-list"></div>
        <p class="god-note" id="stormNote">Teal basins can organise. Named storms leave a gold track.</p>
      </div>
      <div class="god-block">
        <div class="god-h">${iconSVG('stormdesk')}<span>Weather now</span></div>
        <div class="clim-strip" id="wxStrip" aria-live="polite"></div>
        <div id="wxList" class="clim-list"></div>
        <p class="god-note" id="wxNote">Convection, severe outbreaks and drought — read off the air column, not the surface.</p>
        <p class="god-note" id="wxSounding"></p>
        <canvas id="wxSoundingChart" width="220" height="160" style="display:none;margin:6px 0;border-radius:4px;background:#181c24"></canvas>
      </div>
      <div class="god-block">
        <div class="god-h">${iconSVG('seedstorm')}<span>Seed &amp; steer</span></div>
        <div class="tools clim-actions" id="stormActions">
          <button type="button" id="stormSeedAt">${iconSVG('seedstorm')}<span class="btn-label">Seed at inspect</span></button>
          <button type="button" id="stormSeedBest">${iconSVG('weather')}<span class="btn-label">Seed best basin</span></button>
          <button type="button" id="stormSteerW" title="Nudge westward">${iconSVG('spin')}<span class="btn-label">← W</span></button>
          <button type="button" id="stormSteerE" title="Nudge eastward">${iconSVG('spin')}<span class="btn-label">E →</span></button>
          <button type="button" id="stormSteerN" title="Nudge poleward">${iconSVG('tilt')}<span class="btn-label">Pole</span></button>
          <button type="button" id="stormOverlay" title="Paint basins, tracks, surge">${iconSVG('stormdesk')}<span class="btn-label">Storm overlay</span></button>
        </div>
        <p class="god-note">Eyes want warm ocean. Commas ride midlatitude shear. Landfall kills intensity; springs raise surge.</p>
      </div>
      <div class="god-block">
        <div class="god-h">${iconSVG('weather')}<span>Parameters</span></div>
        <div class="view-row">
          <label for="stormGenesis">Genesis</label>
          <input type="range" id="stormGenesis" min="0" max="100" value="8" step="1">
          <span class="val" id="stormGenesisVal">8%</span>
        </div>
        <div class="view-row">
          <label for="stormStrict">Strict</label>
          <input type="range" id="stormStrict" min="0" max="100" value="70" step="5">
          <span class="val" id="stormStrictVal">honest</span>
        </div>
        <div class="view-row">
          <label for="stormSize">Size</label>
          <input type="range" id="stormSize" min="50" max="220" value="100" step="5">
          <span class="val" id="stormSizeVal">1.00×</span>
        </div>
        <div class="view-row">
          <label for="stormVigor">Vigor</label>
          <input type="range" id="stormVigor" min="40" max="200" value="100" step="5">
          <span class="val" id="stormVigorVal">1.00×</span>
        </div>
        <p class="god-note">Genesis is how often a basin tries on its own. Strict is how often a seed is allowed to fail.</p>
      </div>
      <div class="clim-callout" id="stormCallout"></div>
    </div>

    <div class="clim-desk" data-desk-panel="wxdesk" role="tabpanel" hidden>
      <div class="clim-strip" id="wxdeskStrip" aria-live="polite"></div>
      <div class="god-block">
        <div class="god-h">${iconSVG('weather')}<span>Weather desk</span></div>
        <div id="wxdeskLine" class="clim-meter"></div>
        <p class="god-note">One-line summary of active weather across the globe.</p>
      </div>
      <div class="god-block" id="wxWarnings">
        <div class="god-h">${iconSVG('weather')}<span>Warnings</span></div>
        <div id="wxWarnList" class="clim-list"></div>
        <p class="god-note">Active severe markers, drought, and cyclone warnings in plain language.</p>
      </div>
      <div class="god-block">
        <div class="god-h">${iconSVG('weather')}<span>Overlays</span></div>
        <div class="view-row">
          <button type="button" data-overlay="weather">${iconSVG('weather')}<span class="btn-label">Weather</span></button>
          <button type="button" data-overlay="cape">${iconSVG('weather')}<span class="btn-label">CAPE</span></button>
          <button type="button" data-overlay="reflectivity">${iconSVG('weather')}<span class="btn-label">Radar</span></button>
          <button type="button" data-overlay="ircloud">${iconSVG('weather')}<span class="btn-label">IR</span></button>
          <button type="button" data-overlay="wv">${iconSVG('weather')}<span class="btn-label">WV</span></button>
          <button type="button" data-overlay="droughtMap">${iconSVG('weather')}<span class="btn-label">Drought</span></button>
        </div>
        <p class="god-note">The globe painted as a forecast desk sees it — radar, IR satellite, water vapour.</p>
      </div>
      <div class="god-block">
        <div class="god-h">${iconSVG('weather')}<span>Lived weather</span></div>
        <div class="view-row">
          <label for="wxSpeed">Hours/s</label>
          <input type="range" id="wxSpeed" min="0" max="240" value="0" step="6" title="Weather hours per real second">
          <span class="val" id="wxSpeedVal">off</span>
        </div>
        <p class="god-note">Advances the column's day without moving geology. Zero keeps the column diagnostic.</p>
      </div>
      <div class="god-block">
        <div class="god-h">${iconSVG('weather')}<span>Calibration</span></div>
        <div id="wxCalib" class="clim-list"></div>
        <p class="god-note">Model-fitted spines (Earth physical targets still listed as CONV11 north star).</p>
      </div>
    </div>

    <div class="clim-desk" data-desk-panel="coast" role="tabpanel" hidden>
      <div class="clim-strip" id="coastStrip" aria-live="polite"></div>
      <div class="god-block">
        <div class="god-h">${iconSVG('surge')}<span>Flood desk</span></div>
        <div class="clim-meter" id="coastMeter"></div>
        <p class="god-note" id="coastNote">Harbours prefer mid range; flats need large range + gentle slope.</p>
      </div>
      <div class="god-block">
        <div class="god-h">${iconSVG('coastdesk')}<span>Settlements</span></div>
        <div id="coastCities" class="clim-list"></div>
      </div>
      <div class="god-block">
        <div class="god-h">${iconSVG('flats')}<span>See it</span></div>
        <div class="tools clim-overlays" id="coastOverlays">
          <button type="button" data-overlay="tide">${iconSVG('moon')}<span class="btn-label">Tide</span></button>
          <button type="button" data-overlay="intertidal">${iconSVG('flats')}<span class="btn-label">Intertidal</span></button>
          <button type="button" data-overlay="storm">${iconSVG('surge')}<span class="btn-label">Surge</span></button>
        </div>
      </div>
    </div>

    <div class="clim-desk" data-desk-panel="compare" role="tabpanel" hidden>
      <p class="god-note" style="margin-top:0">Freeze the synoptic, change day length, capture B — banding should reorganise.</p>
      <div class="god-block">
        <div class="god-h">${iconSVG('compare')}<span>Spin experiment</span></div>
        <div class="view-row">
          <label for="cmpDay">Day</label>
          <input type="range" id="cmpDay" min="15" max="800" value="100" step="5">
          <span class="val" id="cmpDayVal">1.00×</span>
        </div>
        <div class="tools clim-actions" id="cmpActions">
          <button type="button" id="cmpFreezeA">${iconSVG('freeze')}<span class="btn-label">Freeze A</span></button>
          <button type="button" id="cmpCaptureB">${iconSVG('compare')}<span class="btn-label">Capture B</span></button>
          <button type="button" id="cmpClear">${iconSVG('inspect')}<span class="btn-label">Clear</span></button>
        </div>
      </div>
      <div class="clim-compare" id="cmpPanels">
        <div class="clim-compare-pane">
          <div class="clim-compare-h" id="cmpAH">A — empty</div>
          <div id="cmpAChart" class="clim-compare-chart"></div>
        </div>
        <div class="clim-compare-pane">
          <div class="clim-compare-h" id="cmpBH">B — empty</div>
          <div id="cmpBChart" class="clim-compare-chart"></div>
        </div>
      </div>
      <p class="god-note" id="cmpNote">Day length sets Rhines banding — not only wind speed.</p>
    </div>

    <div class="clim-desk" data-desk-panel="system" role="tabpanel" hidden>
      <div class="clim-strip" id="systemStrip" aria-live="polite"></div>
      <div class="god-block">
        <div class="god-h">${iconSVG('sky')}<span>Architecture</span></div>
        <p class="god-note" id="systemArch">—</p>
        <p class="god-note" id="systemSkyLine">—</p>
      </div>
      <div class="god-block">
        <div class="god-h">${iconSVG('moon')}<span>Bodies</span></div>
        <div id="systemBodyList" class="clim-list"></div>
        <p class="god-note" id="systemNote">Select a body to edit its numbers.</p>
      </div>
      <div class="god-block" id="systemInspector" hidden>
        <div class="god-h"><span id="systemInspTitle">Body</span></div>
        <div class="view-row" id="systemTeffRow">
          <label for="systemTeff">Teff</label>
          <input type="range" id="systemTeff" min="2000" max="8000" value="5772" step="50">
          <span class="val" id="systemTeffVal">5772 K</span>
        </div>
        <div class="view-row" id="systemLumRow">
          <label for="systemLum">Lum</label>
          <input type="range" id="systemLum" min="2" max="300" value="100" step="2">
          <span class="val" id="systemLumVal">1.00</span>
        </div>
        <div class="view-row" id="systemMassRow">
          <label for="systemMass">Mass</label>
          <input type="range" id="systemMass" min="2" max="300" value="100" step="2">
          <span class="val" id="systemMassVal">1.00</span>
        </div>
        <div class="view-row" id="systemDistRow">
          <label for="systemDist">Dist</label>
          <input type="range" id="systemDist" min="35" max="280" value="100" step="2">
          <span class="val" id="systemDistVal">1.00</span>
        </div>
        <div class="view-row" id="systemInclRow">
          <label for="systemIncl">Incl</label>
          <input type="range" id="systemIncl" min="0" max="180" value="5" step="1">
          <span class="val" id="systemInclVal">5°</span>
        </div>
        <div class="view-row" id="systemRadiusRow">
          <label for="systemRadius">Size</label>
          <input type="range" id="systemRadius" min="25" max="200" value="100" step="5">
          <span class="val" id="systemRadiusVal">1.00 R</span>
        </div>
        <div class="view-row" id="systemAlbedoRow">
          <label for="systemAlbedo">Albedo</label>
          <input type="range" id="systemAlbedo" min="4" max="40" value="12" step="1">
          <span class="val" id="systemAlbedoVal">0.12</span>
        </div>
      </div>
    </div>

    <div class="clim-desk" data-desk-panel="fantasy" role="tabpanel" hidden>
      <div class="clim-strip" id="fantasyStrip" aria-live="polite"></div>
      <p class="god-note">Authored sky setups — up to three suns and two moons. Measured where noted.</p>
      <div id="fantasyList" class="clim-list"></div>
      <p class="god-note" id="fantasyNote">Switch to <b>Now</b> clock face to watch the beat. Circumbinary worlds beat rather than cycle.</p>
    </div>
  `;
}

function setDesk(id) {
  activeDesk = id;
  document.querySelectorAll('.clim-desk-tab').forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset.desk === id ? 'true' : 'false');
  });
  document.querySelectorAll('.clim-desk').forEach((p) => {
    const on = p.dataset.deskPanel === id;
    p.classList.toggle('on', on);
    p.hidden = !on;
  });
  if (id === 'storm') setOverlayFn?.('storm');
}

function refreshSystemDesk() {
  const bodies = systemBodyList(W);
  const strip = document.getElementById('systemStrip');
  if (strip) {
    const nL = bodies.filter((b) => b.kind === 'light').length;
    const nS = bodies.filter((b) => b.kind === 'sat').length;
    strip.innerHTML = `
      <div class="clim-chip"><span>Lights</span><b>${nL}</b></div>
      <div class="clim-chip"><span>Sats</span><b>${nS}</b></div>
      <div class="clim-chip"><span>Terminator</span><b>${(W.sky?.terminatorKmh || 0).toFixed(0)} km/h</b></div>
      <div class="clim-chip"><span>Eclipse</span><b>${((W.sky?.eclipse?.magnitude || 0) * 100).toFixed(0)}%</b></div>
    `;
  }
  const arch = document.getElementById('systemArch');
  if (arch) {
    const nL = bodies.filter((b) => b.kind === 'light').length;
    const nS = bodies.filter((b) => b.kind === 'sat').length;
    const archLabel = nL === 0 ? 'rogue' : nL === 1 ? 'single' : nL === 2 ? 'binary' : `${nL}-light`;
    arch.textContent = `${archLabel} host · ${nS} satellite${nS === 1 ? '' : 's'}`;
  }
  const line = document.getElementById('systemSkyLine');
  if (line) line.textContent = describeSky(W);
  const list = document.getElementById('systemBodyList');
  if (list) {
    const sig = bodies.map((b) => (
      b.kind === 'sat'
        ? `${b.id}:sat:${(b.illum * 100) | 0}`
        : `${b.id}:light:${(b.insol || 0).toFixed(2)}`
    )).join('|');
    if (!bodies.length) {
      list.innerHTML = `<div class="clim-empty">No bodies — rogue planet or airless world.</div>`;
      selectedBodyId = null;
      systemListSig = '';
    } else if (!systemDragging && sig !== systemListSig) {
      systemListSig = sig;
      list.innerHTML = bodies.map((b) => {
        const icon = b.kind === 'light' ? 'sky' : 'moon';
        const meta = b.kind === 'light'
          ? `T=${(b.teff || 0).toFixed(0)} K · L=${(b.lum || 0).toFixed(2)} · S=${(b.insol || 0).toFixed(2)}`
          : `R=${(b.radius || 1).toFixed(2)} · M=${(b.mass || 0).toFixed(2)} · a=${(b.a || 0).toFixed(2)}` +
            (b.illum != null ? ` · ${(b.illum * 100) | 0}% lit` : '');
        const sel = b.id === selectedBodyId ? ' aria-pressed="true"' : '';
        return `<button type="button" class="clim-row" data-body="${b.id}"${sel}>
          <span class="clim-row-name">${iconSVG(icon)}${b.name}</span>
          <span class="clim-row-meta">${meta}</span>
        </button>`;
      }).join('');
      if (!selectedBodyId || !bodies.find((b) => b.id === selectedBodyId)) {
        selectedBodyId = bodies[0]?.id || null;
      }
    }
  }
  syncSystemInspector();
}

function syncSystemInspector() {
  const insp = document.getElementById('systemInspector');
  if (!insp || systemDragging) return;
  const bodies = systemBodyList(W);
  const row = bodies.find((b) => b.id === selectedBodyId);
  if (!row) {
    insp.hidden = true;
    return;
  }
  insp.hidden = false;
  const title = document.getElementById('systemInspTitle');
  if (title) title.textContent = row.name;
  const isLight = row.kind === 'light';
  document.getElementById('systemTeffRow').hidden = !isLight;
  document.getElementById('systemLumRow').hidden = !isLight;
  document.getElementById('systemMassRow').hidden = isLight;
  document.getElementById('systemInclRow').hidden = isLight;
  document.getElementById('systemRadiusRow').hidden = false;
  document.getElementById('systemAlbedoRow').hidden = isLight;
  document.getElementById('systemDistRow').hidden = false;
  if (isLight) {
    syncSlider('systemTeff', row.teff || 5772, `${(row.teff || 0).toFixed(0)} K`, 'systemTeffVal');
    syncSlider('systemLum', Math.round((row.lum || 1) * 100), (row.lum || 1).toFixed(2), 'systemLumVal');
    syncSlider('systemDist', Math.round((row.a || 1) * 100), `${(row.a || 1).toFixed(2)} AU`, 'systemDistVal');
    syncSlider('systemRadius', Math.round((row.radius || 1) * 100), `${(row.radius || 1).toFixed(2)} R☉`, 'systemRadiusVal');
  } else {
    syncSlider('systemMass', Math.round((row.mass || 1) * 100), (row.mass || 1).toFixed(2), 'systemMassVal');
    syncSlider('systemIncl', Math.round(row.inclDeg || 0), `${(row.inclDeg || 0).toFixed(0)}°`, 'systemInclVal');
    syncSlider('systemDist', Math.round((row.a || 1) * 100), (row.a || 1).toFixed(2), 'systemDistVal');
    syncSlider('systemRadius', Math.round((row.radius || 1) * 100), `${(row.radius || 1).toFixed(2)} R`, 'systemRadiusVal');
    syncSlider('systemAlbedo', Math.round((row.albedo || 0.12) * 100), (row.albedo || 0.12).toFixed(2), 'systemAlbedoVal');
  }
}

function refreshFantasyDesk() {
  const strip = document.getElementById('fantasyStrip');
  if (strip) {
    const active = FANTASY_SCENARIOS.find((s) => s.id === W.skyScenario);
    strip.innerHTML = active
      ? `<div class="clim-chip"><span>Active</span><b>${active.title}</b></div>`
      : `<div class="clim-chip"><span>Active</span><b>default</b></div>`;
  }
  const list = document.getElementById('fantasyList');
  if (list) {
    list.innerHTML = FANTASY_SCENARIOS.map((s) => {
      const on = W.skyScenario === s.id ? ' aria-pressed="true"' : '';
      const tag = s.measured ? 'measured' : 'authored';
      return `<button type="button" class="clim-row" data-scenario="${s.id}"${on}>
        <span class="clim-row-name">${iconSVG('scenariostart')}${s.title}</span>
        <span class="clim-row-meta">${s.lights}☉ · ${s.sats} moon${s.sats > 1 ? 's' : ''} · ${tag}</span>
      </button>
      <p class="god-note" style="margin:-4px 0 8px 2.2rem">${s.blurb}</p>`;
    }).join('');
  }
  const note = document.getElementById('fantasyNote');
  if (note && W.rule?.binaryBeat) {
    note.textContent = `Binary beat active (P=${W.rule.binaryBeat.Pbin} d). Put the clock on Now to watch flux swing.`;
  }
}

function snapFrame(label) {
  const day = W.rotationPeriod || 1;
  const cells = W.noSurface
    ? (W._jetCount || rhinesJetCount(Math.abs(day), W.rule?.radiusEarth || 11))
    : (W._windCells || circulationCellCount(day));
  return {
    day,
    cells,
    regime: W._windRegime || '—',
    label,
    svg: synopticChartSVG(W, 140, 100),
  };
}

function renderCompare() {
  const aH = document.getElementById('cmpAH');
  const bH = document.getElementById('cmpBH');
  const aC = document.getElementById('cmpAChart');
  const bC = document.getElementById('cmpBChart');
  if (aH) aH.textContent = compareA
    ? `A · day ${compareA.day.toFixed(2)}× · ${compareA.cells} cells · ${compareA.regime}`
    : 'A — empty';
  if (bH) bH.textContent = compareB
    ? `B · day ${compareB.day.toFixed(2)}× · ${compareB.cells} cells · ${compareB.regime}`
    : 'B — empty';
  if (aC) aC.innerHTML = compareA?.svg || '';
  if (bC) bC.innerHTML = compareB?.svg || '';
  const note = document.getElementById('cmpNote');
  if (note) {
    if (compareA && compareB) {
      const dCells = compareB.cells - compareA.cells;
      note.textContent = dCells === 0
        ? `Same cell count (${compareA.cells}) — banding shape may still differ`
        : `Δ cells ${dCells > 0 ? '+' : ''}${dCells} (${compareA.cells} → ${compareB.cells}) · spin reorganised the atmosphere`;
    } else if (compareA) {
      note.textContent = 'A frozen — scrub Day, then Capture B';
    } else {
      note.textContent = 'Day length sets Rhines banding — not only wind speed.';
    }
  }
}

function findBestStormCell() {
  let best = 0, score = 0;
  for (let c = 0; c < NC; c += 11) {
    const s = Math.max(tropicalFavor(W, c), midlatFavor(W, c));
    if (s > score) { score = s; best = c; }
  }
  return { cell: best, score };
}

/**
 * Weather beyond the cyclone track: what the column says, what is convecting,
 * and where the ground is dry. Three scales in one block, each named at the
 * scale it is real at — a marker stands for a rate, not for one funnel.
 */
function refreshWeatherBlock() {
  const air = airBudget(W);
  const wx = weatherSnapshot(W);
  const strip = document.getElementById('wxStrip');
  if (strip) {
    strip.innerHTML = `
      <div class="clim-chip" title="Convective available potential energy, peak column">
        <span>CAPE</span><b>${air.capeMax ? air.capeMax.toFixed(0) : '—'}</b></div>
      <div class="clim-chip" title="Precipitable water, planetary mean">
        <span>Water</span><b>${air.pwatMean.toFixed(0)} mm</b></div>
      <div class="clim-chip" title="What the column is doing"><span>Column</span><b>${air.regime}</b></div>
      <div class="clim-chip" title="Share of land in named drought">
        <span>Drought</span><b>${(wx.droughtFrac * 100).toFixed(0)}%</b></div>
    `;
  }
  const list = document.getElementById('wxList');
  if (list) {
    const rows = wx.list.slice(0, 4);
    list.innerHTML = rows.length
      ? rows.map((e) => `<div class="clim-row" data-severe="${e.id}">
          <span class="clim-row-name">${iconSVG('stormdesk')}${e.label}</span>
          <span class="clim-row-meta">~${e.count} · CAPE ${e.cape.toFixed(0)} · SRH ${e.srh.toFixed(0)}</span>
        </div>`).join('')
      : `<div class="clim-empty">Nothing severe. ${air.regime === 'stable'
        ? 'The column is stable — nothing to lift.'
        : 'Instability without shear organises nothing.'}</div>`;
  }
  const note = document.getElementById('wxNote');
  if (note) {
    const worst = W.wx?.worstCell ?? -1;
    const dry = worst >= 0 && (W.drought?.[worst] || 0) > 0.25
      ? ` · worst ground: ${droughtLabel(W.drought[worst])}`
      : '';
    const cc = W._conv?.classCounts;
    const convBits = cc
      ? ` · conv: ${cc[1] || 0} cell, ${cc[2] || 0} multi, ${cc[3] || 0} squall, ${cc[4] || 0} super, ${cc[5] || 0} MCS`
      : '';
    const wb = waterBudget(W);
    const budgetBit = Number.isFinite(wb.residual)
      ? ` · water Δ=${wb.residual.toFixed(4)}`
      : '';
    note.textContent = `${wx.line}${dry}${convBits}${budgetBit}`
      + (air.calibrated ? '' : ' · uncalibrated world: joules are a sketch');
  }
  const snd = document.getElementById('wxSounding');
  if (snd) {
    /* The most unstable column on the planet, not an arbitrary cell: the panel
       has no access to the pointer's inspect cell (that lives on the UI state,
       not on `W`), and the peak column is the more useful sounding anyway. */
    let hi = -1;
    if (W.cape?.length) {
      hi = 0;
      for (let c = 1; c < W.cape.length; c++) if (W.cape[c] > W.cape[hi]) hi = c;
    }
    snd.textContent = hi >= 0 ? `Peak column · ${formatSounding(W, hi)}` : '';

    const chart = document.getElementById('wxSoundingChart');
    if (chart && hi >= 0) {
      const s = soundingAt(W, hi);
      if (s && s.levels.length) {
        chart.style.display = 'block';
        paintSoundingChart(chart, s);
      } else {
        chart.style.display = 'none';
      }
    }
  }
}

function paintSoundingChart(canvas, snd) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const lvs = snd.levels;
  if (!lvs.length) return;

  const pad = { l: 32, r: 8, t: 12, b: 18 };
  const cw = w - pad.l - pad.r;
  const ch = h - pad.t - pad.b;

  let tMin = 1e9, tMax = -1e9, zMax = 0;
  for (const lv of lvs) {
    const lo = Math.min(lv.tK, lv.tdK, lv.parcelK);
    const hi = Math.max(lv.tK, lv.parcelK);
    if (lo < tMin) tMin = lo;
    if (hi > tMax) tMax = hi;
    if (lv.zKm > zMax) zMax = lv.zKm;
  }
  tMin = Math.floor(tMin - 5);
  tMax = Math.ceil(tMax + 5);
  zMax = Math.max(2, zMax);

  const tx = (t) => pad.l + ((t - tMin) / (tMax - tMin)) * cw;
  const ty = (z) => pad.t + ch - (z / zMax) * ch;

  ctx.strokeStyle = '#334';
  ctx.lineWidth = 0.5;
  for (let z = 0; z <= zMax; z += Math.max(1, Math.round(zMax / 4))) {
    const y = ty(z);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    ctx.fillStyle = '#778'; ctx.font = '9px sans-serif'; ctx.textAlign = 'right';
    ctx.fillText(`${z}`, pad.l - 3, y + 3);
  }
  ctx.fillStyle = '#667'; ctx.font = '8px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('km', pad.l - 3, pad.t - 2);

  const drawLine = (field, color, dash) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash(dash || []);
    ctx.beginPath();
    for (let i = 0; i < lvs.length; i++) {
      const x = tx(lvs[i][field]), y = ty(lvs[i].zKm);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  };
  /* VIZ1–6: shade CAPE (warm) and CIN (cool) between parcel and environment. */
  for (let i = 1; i < lvs.length; i++) {
    const x0t = tx(lvs[i - 1].tK), x0p = tx(lvs[i - 1].parcelK);
    const x1t = tx(lvs[i].tK), x1p = tx(lvs[i].parcelK);
    const y0 = ty(lvs[i - 1].zKm), y1 = ty(lvs[i].zKm);
    const buoyant = (lvs[i - 1].parcelK + lvs[i].parcelK) > (lvs[i - 1].tK + lvs[i].tK);
    ctx.fillStyle = buoyant ? 'rgba(220,120,40,0.18)' : 'rgba(60,120,200,0.15)';
    ctx.beginPath();
    ctx.moveTo(x0t, y0); ctx.lineTo(x0p, y0);
    ctx.lineTo(x1p, y1); ctx.lineTo(x1t, y1);
    ctx.closePath();
    ctx.fill();
  }

  drawLine('tK', '#e84', []);
  drawLine('tdK', '#4b8', []);
  drawLine('parcelK', '#fc4', [4, 3]);

  /* VIZ1–6: mark LCL, freeze, EL on the sounding chart. */
  const markZ = (zKm, label, color) => {
    if (!(zKm > 0) || zKm > zMax) return;
    const ym = ty(zKm);
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.8;
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(pad.l, ym); ctx.lineTo(w - pad.r, ym); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.font = '7px sans-serif'; ctx.textAlign = 'left';
    ctx.fillText(label, pad.l + 2, ym - 2);
  };
  markZ(snd.lclKm, 'LCL', '#8cf');
  markZ(snd.freezeKm, '0°C', '#adf');
  markZ(snd.elKm, 'EL', '#fa8');

  ctx.fillStyle = '#889'; ctx.font = '8px sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('T', w - pad.r - 28, h - 3);
  ctx.fillStyle = '#4b8';
  ctx.fillText('Td', w - pad.r - 16, h - 3);
  ctx.fillStyle = '#fc4';
  ctx.fillText('P', w - pad.r - 4, h - 3);

  /* VIZ11–14: hodograph mini — wind turning with height. */
  if (snd.levels.length >= 3) {
    const hR = 28;
    const hCx = w - pad.r - hR - 4, hCy = pad.t + hR + 4;
    let maxW = 1;
    for (const lv of snd.levels) maxW = Math.max(maxW, Math.hypot(lv.uMs, lv.vMs));
    ctx.strokeStyle = 'rgba(180,200,255,0.35)';
    ctx.lineWidth = 0.5;
    ctx.beginPath(); ctx.arc(hCx, hCy, hR, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#8bf';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < snd.levels.length; i++) {
      const lv = snd.levels[i];
      const hx = hCx + (lv.uMs / maxW) * hR;
      const hy = hCy - (lv.vMs / maxW) * hR;
      i === 0 ? ctx.moveTo(hx, hy) : ctx.lineTo(hx, hy);
    }
    ctx.stroke();
    ctx.fillStyle = '#8bf'; ctx.font = '7px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('hodo', hCx, hCy + hR + 9);
  }
}

function refreshStormDesk() {
  const snap = stormDeskSnapshot(W);
  const strip = document.getElementById('stormStrip');
  if (strip) {
    strip.innerHTML = `
      <div class="clim-chip" title="Named cyclones on the track"><span>Active</span><b>${snap.count}</b></div>
      <div class="clim-chip" title="Peak intensity"><span>Peak</span><b>${snap.max ? snap.max.toFixed(2) : '—'}</b></div>
      <div class="clim-chip" title="Best basin on the globe right now"><span>Basin</span><b>${snap.basin.toFixed(2)}</b></div>
      <div class="clim-chip" title="Tide phase — springs raise surge"><span>Tide</span><b>${snap.tidePhase}</b></div>
    `;
  }
  const list = document.getElementById('stormList');
  if (list) {
    if (!snap.list.length) {
      list.innerHTML = `<div class="clim-empty">No named storms. Teal on the overlay is still a basin.</div>`;
      selectedStormId = null;
    } else {
      list.innerHTML = snap.list.map((s) => {
        const sel = s.id === selectedStormId ? ' aria-pressed="true"' : '';
        const tags = [
          s.kind === 'tropical' ? 'eye' : 'comma',
          s.landfall ? 'landfall' : null,
          s.surgeHit ? 'surge' : null,
          s.springRisk ? 'springs!' : null,
        ].filter(Boolean).join(' · ');
        return `<button type="button" class="clim-row" data-storm="${s.id}"${sel}>
          <span class="clim-row-name">${iconSVG('stormdesk')}${s.name}</span>
          <span class="clim-row-meta">${(s.intensity * 100) | 0}% · age ${s.age} · ${tags}</span>
        </button>`;
      }).join('');
      if (!selectedStormId || !snap.list.find((x) => x.id === selectedStormId)) {
        selectedStormId = snap.list[0].id;
      }
    }
  }
  W.stormFocusId = selectedStormId || null;
  const note = document.getElementById('stormNote');
  if (note) note.textContent = snap.note;
  refreshWeatherBlock();
  const call = document.getElementById('stormCallout');
  if (call) {
    const risky = snap.list.find((s) => s.springRisk);
    call.innerHTML = risky
      ? `<b>${risky.name}</b> intense at springs — surge risk on the shelf.`
      : snap.count
        ? 'Steer the selected storm. Landfall cuts intensity fast.'
        : 'Inspect a warm basin, or Seed best basin.';
  }
}

function refreshCoastDesk() {
  const snap = coastDeskSnapshot(W);
  const strip = document.getElementById('coastStrip');
  if (strip) {
    strip.innerHTML = `
      <div class="clim-chip"><span>Intertidal</span><b>${snap.intertidalPct.toFixed(0)}%</b></div>
      <div class="clim-chip"><span>Flats</span><b>${snap.flatPct.toFixed(0)}%</b></div>
      <div class="clim-chip"><span>Range</span><b>${snap.meanRange.toFixed(3)}</b></div>
      <div class="clim-chip"><span>Harbours</span><b>${snap.harbours}</b></div>
      <div class="clim-chip"><span>Flood</span><b>${(snap.floodScore * 100) | 0}</b></div>
    `;
  }
  const meter = document.getElementById('coastMeter');
  if (meter) {
    const pct = (snap.floodScore * 100) | 0;
    meter.innerHTML = `
      <div class="clim-meter-bar"><i style="width:${pct}%"></i></div>
      <div class="clim-meter-lab">${snap.note}</div>
      <div class="clim-fact">Coast cells ~${snap.coastN} · drowned ${snap.drowned} · surge risk ${snap.surgeRisk}
        ${snap.spring ? ' · <b>springs</b>' : ''}</div>
    `;
  }
  const note = document.getElementById('coastNote');
  if (note) {
    note.textContent = `Max range ${snap.maxRange.toFixed(3)} @ cell ${snap.maxRangeCell}` +
      (snap.tide.highInHours != null ? ` · high in ~${snap.tide.highInHours}h` : '');
  }
  const cities = document.getElementById('coastCities');
  if (cities) {
    if (!snap.topCities.length) {
      cities.innerHTML = `<div class="clim-empty">No coastal settlements yet.</div>`;
    } else {
      cities.innerHTML = snap.topCities.map((c) => {
        const flags = [
          c.harbour ? 'harbour' : null,
          c.drowned ? 'drowning' : null,
          c.surge > 0.012 ? 'surge' : null,
        ].filter(Boolean).join(' · ') || c.stage;
        return `<div class="clim-row static">
          <span class="clim-row-name">${iconSVG('coastdesk')}${c.name}</span>
          <span class="clim-row-meta">pop ${c.pop | 0} · tide ${Number(c.tide || 0).toFixed(3)} · ${flags}</span>
        </div>`;
      }).join('');
    }
  }
}

/* VIZ34-38: refresh the weather desk — one-line, warnings, calibration. */
function refreshWeatherDesk() {
  const snap = weatherSnapshot(W);
  const lineEl = document.getElementById('wxdeskLine');
  if (lineEl) lineEl.textContent = snap.line || '—';

  const stripEl = document.getElementById('wxdeskStrip');
  if (stripEl) {
    const chips = [];
    if (snap.storms) chips.push(`${snap.storms} storm${snap.storms > 1 ? 's' : ''}`);
    if (snap.severe) chips.push(`${snap.severeCount} severe`);
    if (snap.droughtFrac > 0.02) chips.push(`drought ${(snap.droughtFrac * 100).toFixed(0)}%`);
    chips.push(`CAPE max ${snap.capeMax.toFixed(0)}`);
    const wx = W.wxClock;
    if (wx?.enabled) chips.push(`wx ${wx.hourOfDay.toFixed(0)}h`);
    stripEl.innerHTML = chips.map((t) => `<span class="clim-chip">${t}</span>`).join(' ');
  }

  const speedEl = document.getElementById('wxSpeed');
  const speedVal = document.getElementById('wxSpeedVal');
  if (speedEl && speedVal && document.activeElement !== speedEl) {
    const hps = W.wxClock?.hoursPerSec || 0;
    speedEl.value = String(hps);
    speedVal.textContent = hps > 0 ? `${hps} h/s` : 'off';
  }

  const warnList = document.getElementById('wxWarnList');
  if (warnList) {
    if (!snap.list.length && snap.droughtFrac < 0.02) {
      warnList.innerHTML = '<p class="god-note">No active warnings.</p>';
    } else {
      const rows = [];
      for (const ev of snap.list.slice(0, 5)) {
        const badge = ev.kind === 'tornado' ? '🌪' : ev.kind === 'hail' ? '🧊' : '⚡';
        rows.push(`<div class="clim-row">${badge} ${ev.label} — ${ev.count} events${ev.ef ? ` (EF${ev.ef})` : ''}</div>`);
      }
      if (snap.droughtFrac > 0.02) {
        rows.push(`<div class="clim-row">☀ ${droughtLabel(snap.droughtMax)} drought — ${(snap.droughtFrac * 100).toFixed(0)}% of land</div>`);
      }
      warnList.innerHTML = rows.join('');
    }
  }

  const calibEl = document.getElementById('wxCalib');
  if (calibEl) {
    const cal = weatherCalib(W);
    if (!cal) { calibEl.textContent = 'No column data yet.'; return; }
    const row = (label, val, range) => {
      const inBand = val >= range[0] && val <= range[1];
      return `<div class="clim-row">${label}: <b>${val.toFixed(1)}</b> <span style="opacity:0.6">[${range[0]}–${range[1]}]</span> ${inBand ? '✓' : '⚠'}</div>`;
    };
    calibEl.innerHTML = [
      row('Rain mm/yr', cal.rainMmYr, cal.targets.rainMmYr),
      row('PWAT mm', cal.pwatMm, cal.targets.pwatMm),
      row('Tropical CAPE', cal.tropCape, cal.targets.tropCape),
      row('Tornado rate/yr', cal.tornadoRate, cal.targets.tornadoRate),
      row('Drought frac', cal.droughtFrac, cal.targets.droughtFrac),
    ].join('');
  }
}

/** Refresh live readouts; sync slider labels without fighting user drag. */
export function refreshClimatePanel(opts = {}) {
  if (activeDesk === 'storm') refreshStormDesk();
  else if (activeDesk === 'wxdesk') refreshWeatherDesk();
  else if (activeDesk === 'coast') refreshCoastDesk();
  else if (activeDesk === 'system') refreshSystemDesk();
  else if (activeDesk === 'fantasy') refreshFantasyDesk();
  else if (activeDesk === 'compare') {
    const day = W.rotationPeriod || 1;
    syncSlider('cmpDay', Math.round(day * 100), `${day.toFixed(2)}×`, 'cmpDayVal');
  }

  if (activeDesk !== 'sky' && !opts.forceAll) return climateSnapshot();

  const snap = climateSnapshot();
  const strip = document.getElementById('climStrip');
  if (strip) {
    strip.innerHTML = `
      <div class="clim-chip"><span>Tide</span><b>${snap.tide.phase || '—'}</b></div>
      <div class="clim-chip"><span>Range</span><b>${snap.tide.meanRange}</b></div>
      <div class="clim-chip"><span>Wind</span><b>${snap.regime}</b></div>
      <div class="clim-chip"><span>Ro</span><b>${snap.rossby != null ? snap.rossby.toFixed(2) : '—'}</b></div>
      <div class="clim-chip"><span>ITCZ</span><b>${snap.itczDeg.toFixed(0)}°</b></div>
      <div class="clim-chip"><span>Moon</span><b>${snap.moonIllum != null ? `${(snap.moonIllum * 100) | 0}%` : '—'}</b></div>
      <div class="clim-chip"><span>ms</span><b>${snap.colourMs != null ? snap.colourMs.toFixed(1) : '—'}</b></div>
      <div class="clim-chip"><span>tick</span><b>${snap.tickMs != null ? snap.tickMs.toFixed(1) : '—'}</b></div>
    `;
  }
  const chart = document.getElementById('climChart');
  if (chart && (opts.forceChart || !opts.skipChart)) {
    chart.innerHTML = synopticChartSVG(W, 292, 132);
  }
  const zonal = document.getElementById('climZonal');
  if (zonal && (opts.forceChart || !opts.skipChart)) {
    zonal.innerHTML = zonalMeanSVG(W, 292, 108);
  }
  const spinNote = document.getElementById('climSpinNote');
  if (spinNote) spinNote.textContent = snap.rossbyNote || snap.spinNote;
  const tideNote = document.getElementById('climTideNote');
  if (tideNote) {
    tideNote.textContent = `${snap.springNote}` +
      (snap.tide.springsInDays != null ? ` · springs in ${snap.tide.springsInDays}d` : '') +
      (snap.tide.highInHours != null ? ` · high in ~${snap.tide.highInHours}h` : '');
  }
  const explain = document.getElementById('climExplain');
  if (explain) {
    const band = windBandAt(0.2, W._itczLat || 0, snap.cells);
    explain.innerHTML = `
      <div class="clim-fact"><b>${snap.cells}</b> circulation cells / hemisphere · trades near ITCZ read as <b>${band}</b></div>
      <div class="clim-fact">${snap.rossbyNote || snap.spinNote}${snap.tropPole != null ? ` · tropics−pole ΔT <b>${snap.tropPole.toFixed(2)}</b>` : ''}</div>
      <div class="clim-fact">Cloud cover ~<b>${(snap.meanCloud * 100) | 0}%</b> · mean wind <b>${snap.meanWind.toFixed(2)}</b>${snap.colourMs != null ? ` · colour <b>${snap.colourMs.toFixed(1)} ms</b>` : ''}${snap.tickMs != null ? ` · sim <b>${snap.tickMs.toFixed(1)} ms</b>` : ''}${snap.degraded?.length ? ` · reduced: ${snap.degraded.join(', ')}` : ''}</div>
      <div class="clim-fact">${snap.moon
        ? `Moon ${snap.moon.mass.toFixed(2)} M @ ${snap.moon.distance.toFixed(2)} · axis ${W.obliquityWander ? 'wanders' : 'stable'}`
        : 'No moon — solar tide only, obliquity may wander'}</div>
      ${snap.paramsNote ? `<div class="clim-fact">${snap.contested ? '⚠ contested · ' : ''}${snap.paramsNote}${snap.teqK != null ? ` · T<sub>eq</sub> <b>${snap.teqK.toFixed(0)} K</b>` : ''}${snap.pressBar != null ? ` · <b>${snap.pressBar}</b> bar` : ''}</div>` : ''}
    `;
    const orbitEl = document.getElementById('climOrbit');
    if (orbitEl) orbitEl.innerHTML = orbitSvg(W.rule);
  }

  if (!opts.dragging) {
    const ranges = rangesForWorld();
    const dayEl = document.getElementById('climDay');
    const tiltEl = document.getElementById('climTilt');
    if (dayEl) {
      // Slider stores |day|×100; retrograde shown in label
      const lo = Math.max(5, Math.round((ranges.dayMin || 0.15) * 100));
      const hi = Math.min(40000, Math.round((ranges.dayMax || 8) * 100));
      dayEl.min = String(lo);
      dayEl.max = String(Math.max(lo + 1, hi));
      dayEl.disabled = !!ranges.disabledDay;
    }
    if (tiltEl) {
      tiltEl.max = String(ranges.tiltMax ?? 90);
      tiltEl.disabled = !!ranges.disabledTilt;
    }
    const dayAbs = Math.abs(snap.day);
    const dayLabel = (W.rotationPeriod < 0 ? '−' : '') + `${dayAbs.toFixed(2)}×`
      + (ranges.locked ? ' lock' : W.rotationPeriod < 0 ? ' retro' : '');
    syncSlider('climDay', Math.round(dayAbs * 100), dayLabel, 'climDayVal');
    syncSlider('climTilt', Math.round(snap.tiltDeg), `${snap.tiltDeg.toFixed(0)}°`, 'climTiltVal');
    syncSlider('climSeason', Math.round(snap.seasonDeg), `${snap.seasonDeg.toFixed(0)}°`, 'climSeasonVal');
    const moonOn = document.getElementById('climMoonOn');
    if (moonOn && document.activeElement !== moonOn) moonOn.checked = !!snap.moon;
    const st = document.getElementById('climMoonState');
    if (st) st.textContent = snap.moon ? 'on' : 'off';
    if (snap.moon) {
      syncSlider('climMoonMass', Math.round(snap.moon.mass * 100), `${snap.moon.mass.toFixed(2)} M`, 'climMoonMassVal');
      syncSlider('climMoonDist', Math.round(snap.moon.distance * 100), snap.moon.distance.toFixed(2), 'climMoonDistVal');
    }
    const massRow = document.getElementById('climMoonMassRow');
    const distRow = document.getElementById('climMoonDistRow');
    if (massRow) massRow.style.opacity = snap.moon ? '1' : '0.4';
    if (distRow) distRow.style.opacity = snap.moon ? '1' : '0.4';
  }
  return snap;
}

function syncSlider(id, value, label, labelId) {
  const el = document.getElementById(id);
  if (el && document.activeElement !== el) el.value = String(value);
  const lab = document.getElementById(labelId);
  if (lab) lab.textContent = label;
}

/**
 * Bind controls once. opts: { setOverlay, showMoment, onChange, getInspectCell }
 */
export function bindClimatePanel(opts = {}) {
  const { setOverlay, showMoment, onChange, getInspectCell } = opts;
  setOverlayFn = setOverlay;
  let dragging = false;

  document.querySelectorAll('.clim-desk-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      setDesk(btn.dataset.desk);
      refreshClimatePanel({ forceChart: true, forceAll: true });
    });
  });

  const day = document.getElementById('climDay');
  const tilt = document.getElementById('climTilt');
  const season = document.getElementById('climSeason');
  const moonOn = document.getElementById('climMoonOn');
  const moonMass = document.getElementById('climMoonMass');
  const moonDist = document.getElementById('climMoonDist');

  const markDrag = (el) => {
    if (!el) return;
    el.addEventListener('pointerdown', () => { dragging = true; });
    el.addEventListener('pointerup', () => { dragging = false; refreshClimatePanel({ forceChart: true }); });
    el.addEventListener('change', () => { dragging = false; });
  };
  [day, tilt, season, moonMass, moonDist].forEach(markDrag);

  day?.addEventListener('input', () => {
    const ranges = rangesForWorld();
    let v = (+day.value) / 100;
    if (ranges.retro || (W.rotationPeriod || 0) < 0) v = -Math.abs(v);
    const label = (v < 0 ? '−' : '') + `${Math.abs(v).toFixed(2)}×` + (v < 0 ? ' retro' : '');
    document.getElementById('climDayVal').textContent = label;
    applyDayLength(v);
    document.getElementById('climSpinNote').textContent = climateSnapshot().spinNote;
    onChange?.('day');
  });

  tilt?.addEventListener('input', () => {
    const v = +tilt.value;
    document.getElementById('climTiltVal').textContent = `${v}°`;
    applyTiltDeg(v);
    onChange?.('tilt');
  });

  season?.addEventListener('input', () => {
    const v = +season.value;
    document.getElementById('climSeasonVal').textContent = `${v}°`;
    applySeasonDeg(v);
    onChange?.('season');
  });

  const applyMoonFromUI = () => {
    if (!moonOn?.checked) {
      applyMoonParams(0, 2.2, false);
      document.getElementById('climMoonState').textContent = 'off';
      showMoment?.('Moon', 'Stripped', 'Solar tide only · axis may wander');
    } else {
      const m = (+moonMass.value) / 100;
      const d = Math.max(ROCHE_DISTANCE, (+moonDist.value) / 100);
      applyMoonParams(m, d, true);
      document.getElementById('climMoonState').textContent = 'on';
      document.getElementById('climMoonMassVal').textContent = `${m.toFixed(2)} M`;
      document.getElementById('climMoonDistVal').textContent = d.toFixed(2);
      showMoment?.('Moon', `${m.toFixed(2)} M @ ${d.toFixed(2)}`, 'Tides resume');
    }
    onChange?.('moon');
    refreshClimatePanel({ forceChart: true });
  };

  moonOn?.addEventListener('change', applyMoonFromUI);
  moonMass?.addEventListener('input', () => {
    if (!moonOn.checked) return;
    document.getElementById('climMoonMassVal').textContent = `${((+moonMass.value) / 100).toFixed(2)} M`;
  });
  moonMass?.addEventListener('change', applyMoonFromUI);
  moonDist?.addEventListener('input', () => {
    if (!moonOn.checked) return;
    const d = Math.max(ROCHE_DISTANCE, (+moonDist.value) / 100);
    document.getElementById('climMoonDistVal').textContent = d.toFixed(2);
  });
  moonDist?.addEventListener('change', applyMoonFromUI);

  document.getElementById('systemBodyList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-body]');
    if (!btn) return;
    selectedBodyId = btn.dataset.body;
    refreshSystemDesk();
  });

  const applyBodyPatch = () => {
    if (!selectedBodyId) return;
    const bodies = systemBodyList(W);
    const row = bodies.find((b) => b.id === selectedBodyId);
    if (!row) return;
    if (row.kind === 'light') {
      patchSkyBody(W, selectedBodyId, {
        teff: +document.getElementById('systemTeff')?.value || row.teff,
        lum: (+document.getElementById('systemLum')?.value || 100) / 100,
        a: (+document.getElementById('systemDist')?.value || 100) / 100,
        radius: (+document.getElementById('systemRadius')?.value || 100) / 100,
      });
    } else {
      patchSkyBody(W, selectedBodyId, {
        mass: (+document.getElementById('systemMass')?.value || 100) / 100,
        a: (+document.getElementById('systemDist')?.value || 100) / 100,
        incl: ((+document.getElementById('systemIncl')?.value || 5) * Math.PI) / 180,
        radius: (+document.getElementById('systemRadius')?.value || 100) / 100,
        albedo: (+document.getElementById('systemAlbedo')?.value || 12) / 100,
      });
    }
    onChange?.('sky-body');
    refreshClimatePanel({ forceAll: true });
  };
  ['systemTeff', 'systemLum', 'systemMass', 'systemDist', 'systemIncl', 'systemRadius', 'systemAlbedo'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('pointerdown', () => { systemDragging = true; });
    el.addEventListener('pointerup', () => {
      systemDragging = false;
      refreshClimatePanel({ forceAll: true });
    });
    el.addEventListener('change', () => { systemDragging = false; });
    el.addEventListener('input', applyBodyPatch);
  });

  document.getElementById('fantasyList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-scenario]');
    if (!btn) return;
    const res = applySkyScenario(W, btn.dataset.scenario);
    if (res.ok) {
      setDesk('system');
      showMoment?.('Sky', btn.dataset.scenario,
        FANTASY_SCENARIOS.find((s) => s.id === btn.dataset.scenario)?.blurb || '');
      onChange?.('fantasy');
      refreshClimatePanel({ forceAll: true });
    }
  });

  const wireOverlays = (rootId) => {
    document.getElementById(rootId)?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-overlay]');
      if (!btn) return;
      const mode = btn.dataset.overlay;
      setOverlay?.(mode);
      document.querySelectorAll(`#${rootId} button`).forEach((b) => {
        b.setAttribute('aria-pressed', b.dataset.overlay === mode ? 'true' : 'false');
      });
    });
  };
  wireOverlays('climOverlays');
  wireOverlays('coastOverlays');

  // Storm desk
  document.getElementById('stormList')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-storm]');
    if (!row) return;
    selectedStormId = row.dataset.storm;
    W.stormFocusId = selectedStormId;
    setOverlay?.('storm');
    onChange?.('storm');
    refreshStormDesk();
  });

  const doSeed = (cell, label) => {
    const r = seedStorm(W, cell, { log: chronLog, radius: 18 });
    showMoment?.(label, r.ok ? r.storm.name : 'Failed', r.note);
    setOverlay?.('storm');
    onChange?.('storm');
    refreshStormDesk();
    refreshClimatePanel({ forceChart: true });
  };

  document.getElementById('stormSeedAt')?.addEventListener('click', () => {
    const cell = getInspectCell?.() ?? -1;
    if (cell < 0) {
      showMoment?.('Seed storm', 'Need inspect', 'Inspect a cell, then seed');
      return;
    }
    doSeed(cell, 'Seed at inspect');
  });

  document.getElementById('stormSeedBest')?.addEventListener('click', () => {
    const { cell, score } = findBestStormCell();
    if (score < 0.2) {
      showMoment?.('Seed storm', 'No basin', 'Favor too low anywhere');
      return;
    }
    doSeed(cell, 'Seed best');
  });

  const steer = (du, dv) => {
    if (!selectedStormId) {
      showMoment?.('Steer', 'No storm', 'Select a storm first');
      return;
    }
    const r = steerStorm(W, selectedStormId, du, dv);
    showMoment?.('Steer', r.storm?.name || '—', r.ok ? `Δu ${du} · Δv ${dv}` : r.note);
    refreshStormDesk();
  };
  document.getElementById('stormSteerW')?.addEventListener('click', () => steer(-0.35, 0));
  document.getElementById('stormSteerE')?.addEventListener('click', () => steer(0.35, 0));
  document.getElementById('stormSteerN')?.addEventListener('click', () => steer(0, 0.25));
  document.getElementById('stormOverlay')?.addEventListener('click', () => {
    setOverlay?.('storm');
  });

  const wxSpeed = document.getElementById('wxSpeed');
  markDrag(wxSpeed);
  wxSpeed?.addEventListener('input', () => {
    const hps = +wxSpeed.value || 0;
    setWeatherSpeed(W, hps);
    const label = document.getElementById('wxSpeedVal');
    if (label) label.textContent = hps > 0 ? `${hps} h/s` : 'off';
    onChange?.('wxSpeed');
  });

  const stormLabel = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  const applyStormCtl = () => {
    const g = document.getElementById('stormGenesis');
    const s = document.getElementById('stormStrict');
    const z = document.getElementById('stormSize');
    const v = document.getElementById('stormVigor');
    if (!g || !s || !z || !v) return;
    const genesis = (+g.value) / 100;
    const strict = (+s.value) / 100;
    const size = (+z.value) / 100;
    const vigor = (+v.value) / 100;
    setStormControl(W, { genesis, strict, size, vigor });
    stormLabel('stormGenesisVal', `${(genesis * 100) | 0}%`);
    stormLabel('stormStrictVal', strict < 0.35 ? 'easy' : strict > 0.8 ? 'harsh' : 'honest');
    stormLabel('stormSizeVal', `${size.toFixed(2)}×`);
    stormLabel('stormVigorVal', `${vigor.toFixed(2)}×`);
  };
  for (const id of ['stormGenesis', 'stormStrict', 'stormSize', 'stormVigor']) {
    const el = document.getElementById(id);
    el?.addEventListener('input', applyStormCtl);
  }
  const ctl = stormControl(W);
  const setRange = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = String(Math.round(v * 100));
  };
  setRange('stormGenesis', ctl.genesis);
  setRange('stormStrict', ctl.strict);
  setRange('stormSize', ctl.size);
  setRange('stormVigor', ctl.vigor);
  applyStormCtl();

  // Compare desk
  const cmpDay = document.getElementById('cmpDay');
  markDrag(cmpDay);
  cmpDay?.addEventListener('input', () => {
    const v = (+cmpDay.value) / 100;
    document.getElementById('cmpDayVal').textContent = `${v.toFixed(2)}×`;
    applyDayLength(v);
    onChange?.('day');
  });
  document.getElementById('cmpFreezeA')?.addEventListener('click', () => {
    compareA = snapFrame('A');
    renderCompare();
    showMoment?.('Compare', 'Freeze A', `Day ${compareA.day.toFixed(2)}× · ${compareA.cells} cells`);
  });
  document.getElementById('cmpCaptureB')?.addEventListener('click', () => {
    if (!compareA) {
      showMoment?.('Compare', 'Freeze A first', 'Need a baseline spin');
      return;
    }
    compareB = snapFrame('B');
    renderCompare();
    showMoment?.('Compare', 'Capture B', `Day ${compareB.day.toFixed(2)}× · ${compareB.cells} cells`);
  });
  document.getElementById('cmpClear')?.addEventListener('click', () => {
    compareA = null;
    compareB = null;
    renderCompare();
  });

  refreshClimatePanel({ forceChart: true, forceAll: true });
  return () => refreshClimatePanel({ skipChart: dragging, forceChart: !dragging });
}

/** Inspect helper — band name at a cell. */
export function climateAtCell(cell) {
  if (cell < 0) return null;
  const lat = DIR[cell * 3 + 1];
  const coast = coastAtCell(W, cell);
  const u = W.oceanU?.[cell] || 0, v = W.oceanV?.[cell] || 0;
  return {
    band: W.noSurface
      ? ((W.converg?.[cell] || 0) < 0 ? 'belt (sinking)' : 'zone (rising)')
      : windBandAt(lat, W._itczLat || 0, W._windCells || 3),
    press: W.press?.[cell],
    tide: W.tideHeight?.[cell],
    range: W.tideRange?.[cell],
    intertidal: W.intertidal?.[cell],
    storm: W.stormField?.[cell] || 0,
    surge: W.surgeField?.[cell] || 0,
    current: Math.hypot(u, v),
    currentU: u,
    currentV: v,
    upwell: W.upwell?.[cell] || 0,
    // The flow aloft and the shear under it — what decides whether a storm here
    // can build a warm core or gets torn apart.
    jetU: W.jetU?.[cell] ?? null,
    jetV: W.jetV?.[cell] ?? null,
    jet: W.jetU ? Math.sqrt(W.jetU[cell] ** 2 + W.jetV[cell] ** 2) : null,
    shear: W.shear?.[cell] ?? null,
    conveyor: W.conveyor,
    mocSv: W._mocSv,
    enso: W._ensoIndex,
    ensoPhase: W._ensoPhase,
    monsoon: W._monsoon,
    jetLat: W._jetLat,
    wave: W.waveHt?.[cell] || 0,
    mix: W.mixDepth?.[cell] || 0,
    coast,
  };
}
