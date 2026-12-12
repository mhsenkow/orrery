/** ORRERY main — UI, input, XR, sim loop. */

import { clamp, qAxis, qmul, qnorm, qFromTo, qrot, qnlerp, m4, m4persp, m4lookAt, lookRay, showErr } from './math.js';
import { installGlobalErrorHandlers, setErrorSink, endBootDeferral, expected } from './sim/report.js';
import { runPitchShot } from './sim/pitchShot.js';
import { NC, N_ALLOWED, N, cellKm, DIR, NBR } from './sphere.js';
import { mergeRunRule } from './sim/ruleMode.js';
import { ruleForEra, availableEras, eraPatch } from './sim/timePanel.js';
import { setClockFace, setSeasonHold, livedTick, isLivedClock, SEASON_HOLDS } from './sim/clockFace.js';
import { scrubLivedSeason, setLivedSkyRate, setLivedDayRate } from './sim/sky.js';
import { W, generate, simTick, RULESETS, chronLog, formatAge, treeSummary, downloadSave, serializeRun, changeResolution, loadRunMeta, rerollTerrain, setLifeSpeed, enableWorldAsserts } from './world.js';
import { LANDSCAPES, landscapeById, drawLandscapeThumb, nameWorld } from './sim/landscapes.js';
import { resolvePlayLandscape } from './sim/playLandscape.js';
import { freshSeed } from './sim/rng.js';
import { layoutTree, treeToSvg } from './sim/lifeGuide.js';
import { encodeWorldId, decodeWorldId, parseWorldInput, worldIdOf } from './sim/seedword.js';
import { formatDescent, camDistMin } from './sim/plevel.js';
import { noteDroppedTicks } from './sim/meta.js';
import {
  recordFrameMs, frameGovernorState, pixelBudgetDpr, takeAllocCount,
} from './sim/scheduler.js';
import { detectEnding, finaleArtefact, formatFinaleMarkdown } from './sim/finale.js';
import { darkEnabled } from './sim/darkGate.js';
import {
  vandalDone, markVandalDone, pickVandalTarget, captureGarden, gardenDelta,
  awayTicks, writeAutosave, readAutosave, clearAutosave, saveGardenVisit, autosavePaused,
} from './sim/hooks.js';
import { isPlaytestMode, mountPlaytestUI } from './sim/playtest.js';
import {
  skipReveal, campaignBlurb,
  LESSONS, loadLessonProgress, lessonById, setCurrentLesson,
  completeLesson, lessonDone, shouldOfferDoor, nextIncompleteLesson,
  lessonChipLabel, huntMatches, markDoorSeen,
  resetLessonProgress,
} from './sim/teach.js';
import { ENT, respawnEntities, followTarget, presentAgents } from './agents.js';
import { initGL, gl, canvas, rebuildGeometry, refreshColours, uploadEntities, drawScene, vIdx, updateLocalHighlight, setGuildHighlight, setLocalHover, setOverlayMode, remeshPlanet, rebuildScatterLUTs, setGlobeSubd, GLOBE_SUBD, GLOBE_SUBD_ALLOWED, globeN, globeVertexCount, recommendGlobeSubd, effectiveGlobeSubd } from './render.js';
import {
  climatePanelChrome, refreshClimatePanel, bindClimatePanel,
} from './sim/climatePanel.js';
import { openLimitsSheet } from './sim/limitsSheet.js';
import {
  platesPanelChrome, refreshPlatesPanel, bindPlatesPanel, tectonicsAtCell, plateName,
} from './sim/platesPanel.js';
import { TOOLS, setTool, activeTool, useToolAt, inspectCell, pickCell, fingerOfGod,
  beginToolDrag, moveToolDrag, endToolDrag, undoStroke, redoStroke, canUndo,
  setCrustOceanic, setPinpoint, setBrushInvert,
  pricePreview, setScarcityMode, SCARCITY, scarcityMeta, setSelectedGuild, selectedGuild,
  BRUSH, brushKm, brushForTier, previewBrush,
  cullClade,
} from './tools.js';
import {
  addPaintLayer, duplicateLayer, removeLayer, moveLayer, setActiveLayer,
  setLayerVisible, setLayerOpacity, setLayerBlend, setLayerName,
  setPaintMaskMode, clipLayerToLand, clearLayerMask, flattenLayers,
  layerPanelState,
} from './sim/layers.js';
import { GUILDS, speciesMemoryReadout } from './sim/redox.js';
import {
  SCENARIOS, startScenario, evaluateScenario, CAMPAIGN, dailySeed,
} from './sim/god/scenario.js';
import {
  blankGenesis, PRESETS, applyPreset, randomizeGenesis, rulesetFromGenesis,
  decodeSeedString, applyGenesisToWorld, genesisFromPanel,
} from './sim/god/genesis.js';
import {
  setTimeRate, TIME_RATES, addBookmark, setLetItRun, shouldHaltFF,
  cycleTimeRate, timeClockInfo, cycleGaiaButton, gaiaDriveOf, gaiaModeMeta,
} from './sim/god/observe.js';
import { addToShelf, loadShelf } from './sim/god/shelf.js';
import { tipForTool, tipForId, SUITE_TIPS, RIBBON_TIPS } from './sim/god/tips.js';
import { decorateButton, iconSVG, DOCK_TAB_ICONS } from './sim/god/icons.js';
import {
  CAM_DIST_MAX, XR_SCALE_MIN, XR_SCALE_MAX,
  scaleRung, applyScalePreset, eorefById,
} from './sim/eoref.js';
import { keymapHelpLines } from './sim/keymap.js';
import { bindPlanetKeys, dispatchIntent } from './input.js';
import { onIntent } from './sim/intents.js';
import { dialogFocusables, trapTab } from './sim/focusTrap.js';
import { closeConflictingModals, mountUiTierControl } from './sim/uiTiers.js';
import { mountToastStack } from './sim/toastStack.js';
import { beginDescent, returnToOrbit, stepDescent, syncOrbitBreadcrumb } from './sim/descentBridge.js';

const _toasts = typeof document !== 'undefined' ? mountToastStack(document) : null;
if (typeof document !== 'undefined') {
  mountUiTierControl(document, 'instrument');
}
installGlobalErrorHandlers();
setErrorSink((detail) => {
  showErr(detail);
  _toasts?.push({ message: detail, severity: 'error' });
});
try {
  if (new URLSearchParams(location.search).get('debug') === '1') globalThis.__ORRERY_DEBUG = true;
} catch { expected('ORR-EXPECTED-URL', 'debug param'); }
globalThis.__orreryErrors = () =>
  import('./sim/report.js').then((m) => {
    const errs = m.recentErrors().filter((e) => e.level !== 'info' || !e.expected);
    if (errs.length) console.table(errs.map((e) => ({ level: e.level, code: e.code, detail: e.detail })));
    else console.info('[orrery] no notable errors in ring');
    return errs;
  });
import { exportChronicle } from './chronicle.js';
import { audioInit, audioUpdate, playEvent, audioMute, installDarkAudioBus } from './audio.js';
import {
  createOriginSketch, applyOriginDigestToRule, originDigestSummary,
} from './sim/originSketch.js';
import {
  redoxGauge, keelingCurve, diversityCurve, whitakerPoints, transitSpectrum,
  phylogenyView, exportPaper,
} from './sim/instruments.js';
import {
  chartAreaSVG, redoxTowerSVG, spectrumSVG, whitakerSVG, coreStrataSVG,
  diversityStripSVG, synopticChartSVG,
} from './sim/viz.js';
import { momentRGB, legendEntries, legendKeyAt, legendGlossary } from './sim/lifeColour.js';
import {
  drawLocalView, layoutLocalPanel, stepFocus, hoverCellAt, beingAtLocalPixel,
  LOCAL_SIZES, LOCAL_SIZE_LABELS, LOCAL_SIZE_S, LOCAL_SIZE_M, LOCAL_SNAPS, LOCAL_GLOBE, LOCAL_RADII, LOCAL_RADIUS_LABELS,
  LOCAL_SEEK, LOCAL_SEEK_LABELS, resetFocusCache, huntGlance,
  localFrameIndex, localFrameLabel,
} from './localview.js';
import { presentAdvance, placeSentence, cellSun } from './sim/present.js';
import { considerThought, thoughtView, resetThought, thoughtMemory } from './sim/thought.js';
import { stepFlow, resetFlow } from './sim/flowviz.js';
import { ensureCatalogue, catalogueReady } from './sim/catalogueLoad.js';
import { HUD_CADENCE_MS } from './sim/hudCadence.js';
import { parseWorldCsv } from './sim/exophysics.js';
import { makeWorldRecord, applyRecordToRule } from './sim/worldRecord.js';
import { explainDrama, defineTerm, READING_LIST, toolsUnlocked } from './sim/glossary.js';
import { overlaysForPicker, overlayById, markTouch } from './sim/overlay.js';
import { downloadInstrumentPng } from './sim/exportPng.js';
import { EARTH_DIVERSITY, earthOverlaySVG } from './sim/earthRecord.js';
import { tideBudget } from './sim/tides.js';
import { iceShellBudget } from './sim/iceshell.js';
import { createTableState, syncTableFromShelf, pickTableSlotRay, slotToLoadMeta } from './sim/orreryTable.js';
import { getGpgpu } from './sim/gpgpu/index.js';
import { xrSession, camWorld, initXR, setupXR as setupXRModule } from './xr.js';
import { initHUD, updateHUD } from './hud.js';
import { PHONE_MQ, PHONE_LOCAL_PEEK, isPhone, syncPhoneUiClass, bindPhoneLocalDrag, bindPhoneDockDrag, clearLocalFreePos } from './phoneLayout.js';

const TABLE = createTableState();

/** Filled by ensureCatalogue() — null until Worlds opens (K17). */
let Cat = null;
let _catValidated = false;

async function fillCat() {
  if (!Cat) Cat = await ensureCatalogue();
  return Cat;
}

function logCatalogueValidation() {
  if (_catValidated || !Cat) return;
  _catValidated = true;
  const bad = Cat.validateCatalogueWorlds();
  if (bad.length) console.warn('[orrery] catalogue worlds failed sanitize:', bad);
  else console.log(`[orrery] catalogue · ${Cat.CATALOGUE_WORLDS.length} worlds ready`);
}

/** Dark UI modules — quality-400 K16; only pulled when `?dark=1`. */
let _darkHud = null;
let _darkSpec = null;
async function ensureDarkUi() {
  if (!darkEnabled()) return null;
  if (!_darkHud) {
    const [hud, spec] = await Promise.all([
      import('./sim/darkHud.js'),
      import('./sim/darkSpectacle.js'),
    ]);
    _darkHud = hud;
    _darkSpec = spec;
  }
  return { hud: _darkHud, spec: _darkSpec };
}
if (darkEnabled()) ensureDarkUi().catch(() => { expected('ORR-EXPECTED-LAZY', 'dark UI'); });

const S = {
  q: new Float32Array([0, 0, 0, 1]),
  table: TABLE,
  spin: 0.035,
  camDist: 3.1,
  camPanX: 0,
  camPanY: 0,
  scaleXR: 0.22,
  posXR: [0, 1.18, -0.52],
  canvasMode: false,
  landscape: 'auto',
  lookMode: 'photo',
  cloudFree: false,
  paused: false,
  originSketch: null,
  originPending: null,
  pitchShot: false,
  detail: 0,
  entFade: 0,
  exposure: 1.15,
  exposureTarget: 1.15,
  ceremonyUntil: 0,
  sunAng: 0.6,
  fps: 0,
  _fa: 0,
  _ft: 0,
  _t: 0,
  orbitGuides: true,
  orbitFlash: 0,
  activeTool: 'inspect',
  tier: 'Orbital',
  simAlpha: 1,
  inspect: null,
  follow: null,
  opacity: 1,
  xray: 0,
  grid: 0,
  localSize: LOCAL_SIZE_M,
  localSnap: 'br',
  localGlobe: 'rim',
  localRadius: 8,
  localPin: -1,       // >=0 pins the local window; -1 = auto-track
  localSeek: 'life',  // stay = hold densest; life = jump to recent growth
  dayWatch: false,
  thoughtOn: true,
  thoughtMind: false,
  faceCell: -1,
  faceUntil: 0,
  localExpanded: false,
  localParked: false,
  localSizeBeforePark: null,
  localHoverKey: null,   // legend id from map or key hover
  localHoverCell: -1,
  kbCursor: -1,          // keyboard cell cursor (M5/M8)
  planetLive: '',        // last aria-live planet blurb
  localLegendLock: null, // key locked by hovering the legend
  highlightGuild: null,
  angVel: [0, 0],     // spin inertia
  toolDrag: false,
  commitHold: null,
  letItRun: false,
  genesis: null,
  _localFocus: -1,
  _localPatch: null,
  catalogueId: null,
  catFilter: 'all',
  labDesk: 'station',
  catKind: 'TYPE',
  catQuery: '',
};

/** Updated when Local panel chrome is wired; called each frame. */
let syncLocalChrome = () => {};
let applyLocalLayout = () => {};
let syncSeekSeg = () => {};

const tmpQ = new Float32Array(4);
const _faceDir = [0, 0, 0];
const _faceWant = [0, 0.16, 0.987];
const _faceDq = new Float32Array(4);
const _faceTgt = new Float32Array(4);

function requestFace(cell, ms = 1800) {
  if (cell == null || cell < 0) return;
  S.faceCell = cell | 0;
  S.faceUntil = (S._t || 0) + ms;
}

/** Live warhead cell while cinematic follow is armed. */
function followFlightCell() {
  const d = W.dark;
  if (!d || (d.followFlight | 0) < 0) return -1;
  if ((d.followUntil | 0) > 0 && (W._tickIndex | 0) > (d.followUntil | 0)) {
    d.followFlight = -1;
    return -1;
  }
  const flights = W.flight || [];
  let f = flights[d.followFlight | 0];
  if (!f || f.dead) f = flights.find((x) => !x.dead);
  if (!f || f.dead || !f.path?.length) {
    d.followFlight = -1;
    return -1;
  }
  const at = Math.min(f.path.length - 1, Math.floor(f.at || 0));
  return f.path[at] | 0;
}

function faceToward(cell, dt) {
  if (cell == null || cell < 0 || grabbing || dragging || panning || S.toolDrag) return;
  qrot(S.q, DIR[cell * 3], DIR[cell * 3 + 1], DIR[cell * 3 + 2], _faceDir);
  const d = Math.max(-1, Math.min(1, _faceDir[0] * _faceWant[0] + _faceDir[1] * _faceWant[1] + _faceDir[2] * _faceWant[2]));
  const ang = Math.acos(d);
  qFromTo(_faceDq, _faceDir, _faceWant);
  qmul(_faceTgt, _faceDq, S.q);
  const k = ang > 1.05 ? 0.58 : ang > 0.5 ? 0.82 : 1.25;
  qnlerp(S.q, S.q, _faceTgt, 1 - Math.exp(-k * Math.max(0.001, dt)));
}

function cellFacingZ(cell) {
  if (cell == null || cell < 0) return 1;
  qrot(S.q, DIR[cell * 3], DIR[cell * 3 + 1], DIR[cell * 3 + 2], _faceDir);
  return _faceDir[2];
}

function setDayWatch(on) {
  const next = !!on;
  if (next === S.dayWatch) return;
  if (next) {
    S._dayWatchWasPaused = S.paused;
    S.paused = true;
    showMoment('A day', 'The rock holds. The light moves.', 'Shift+D leaves · Space too');
  } else {
    if (S._dayWatchWasPaused === false) {
      S.paused = false;
    }
    S._dayWatchWasPaused = undefined;
  }
  S.dayWatch = next;
  document.getElementById('localpanel')?.classList.toggle('daywatch', S.dayWatch);
}

let _sunSign = 0;
function maybeDayMoment(cell) {
  if (cell < 0) return;
  const sun = cellSun(cell);
  const sign = sun > 0.04 ? 1 : sun < -0.04 ? -1 : _sunSign;
  if (sign !== _sunSign && _sunSign !== 0) {
    // When Cernunnos thought is on, dawn/dusk ride that voice instead of the big toast.
    if (S.thoughtOn && !S.dayWatch) {
      /* thought softBeat handles dusk/dawn on focus */
    } else if (sign > 0) {
      showMoment('Dawn', placeSentence(cell) || 'The light returns', S.dayWatch ? 'Watching a day' : '');
    } else {
      showMoment('Dusk', 'The valley goes dark', S.dayWatch ? 'Watching a day' : '');
    }
  }
  _sunSign = sign;
}

let _thoughtTimer = 0;
let _thoughtAcc = 0;

function showThought(line) {
  const el = document.getElementById('thought');
  if (!el || !line?.text) return;
  el.hidden = false;
  el.classList.remove('warn', 'wild', 'quiet', 'soft', 'show');
  el.classList.add(line.tone || 'soft');
  el.querySelector('.th-kicker').textContent = line.kicker || 'Cernunnos';
  el.querySelector('.th-text').textContent = line.text;
  const sug = el.querySelector('.th-suggest');
  if (sug) {
    if (line.suggest) {
      sug.hidden = false;
      sug.textContent = line.suggest;
    } else {
      sug.hidden = true;
      sug.textContent = '';
    }
  }
  const trail = el.querySelector('.th-trail');
  if (trail) {
    const prev = thoughtMemory().lines.slice(-3, -1);
    trail.textContent = prev.length ? prev.join(' · ') : '';
  }
  // Reflow before show so the transition runs.
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(_thoughtTimer);
  const hold = line.tone === 'warn' ? 5200 : line.tone === 'wild' ? 4800 : 6200;
  _thoughtTimer = setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => { if (!el.classList.contains('show')) el.hidden = true; }, 900);
  }, hold);
}

/** Lazy handle for optional on-device mind (thoughtMind.js). */
let _thoughtMind = null;
let _thoughtMindRewrite = 0;

async function loadThoughtMind() {
  if (_thoughtMind) return _thoughtMind;
  _thoughtMind = await import('./sim/thoughtMind.js');
  return _thoughtMind;
}

function updateThoughtMindHint(snap) {
  const hint = document.getElementById('viewThoughtMindHint');
  const btn = document.getElementById('viewThoughtMind');
  if (btn) {
    const on = snap?.status === 'ready' || snap?.status === 'loading';
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (snap?.status === 'loading') btn.textContent = 'Local mind…';
    else btn.textContent = 'Local mind';
  }
  if (!hint) return;
  hint.classList.toggle('is-error', snap?.status === 'error' || snap?.status === 'unsupported');
  const phone = isPhone();
  if (!snap || snap.status === 'off') {
    hint.textContent = phone
      ? 'Optional on-device voice (~220 MB, WebGPU).'
      : 'Templates always speak. Local mind adds richer lines on-device (WebGPU · ~220 MB once).';
    return;
  }
  if (snap.status === 'loading') {
    hint.textContent = snap.progress || 'Downloading / loading local mind…';
    return;
  }
  if (snap.status === 'ready') {
    const src = snap.source === 'local' ? 'prepackaged' : 'cached download';
    hint.textContent = phone
      ? `Mind ready (${src}).`
      : `Local mind ready (${src} · ${snap.modelLabel}). Soft lines may be rewritten on-device.`;
    return;
  }
  if (snap.status === 'unsupported') {
    hint.textContent = snap.error || 'WebGPU unavailable — templates still speak.';
    return;
  }
  if (snap.status === 'error') {
    const err = snap.error || 'Local mind failed — templates still speak.';
    hint.textContent = phone && err.length > 96 ? `${err.slice(0, 93)}…` : err;
  }
}

function tickThoughtVoice(dt) {
  if (!S.thoughtOn || doorIsOpen() || localKeyOpen() || S.pitchShot) return;
  if (document.body.classList.contains('ceremony')) return;
  const moment = document.getElementById('moment');
  if (moment?.classList.contains('show') && !isPitchHoldMoment()) return;
  _thoughtAcc += dt;
  if (_thoughtAcc < 0.45) return;
  _thoughtAcc = 0;
  const view = thoughtView({
    cell: S._localFocus >= 0 ? S._localFocus : (S.localPin >= 0 ? S.localPin : -1),
    paused: S.paused,
  });
  const line = considerThought(view);
  if (!line) return;
  showThought(line);

  // Optional local rewrite — never blocks templates; warn/wild stay literal.
  if (!S.thoughtMind || !_thoughtMind?.shouldRewrite?.(line)) return;
  const gen = ++_thoughtMindRewrite;
  _thoughtMind.rewriteThought(line, view).then((richer) => {
    if (!richer || gen !== _thoughtMindRewrite || !S.thoughtOn || !S.thoughtMind) return;
    showThought(richer);
  }).catch(() => { expected('ORR-EXPECTED-LAZY', 'thought rewrite'); });
}

const VIEW = m4(), PROJ = m4();
let lastT = 0, simAcc = 0, geomDirty = false;
let dragging = false, panning = false, lastX = 0, lastY = 0, grabbing = false;
let _landPickDone = null;

function isDemoMode() {
  try { return new URLSearchParams(location.search).get('demo') === '1'; } catch { return false; }
}

/** Active Vandal first-act coach (NEXT #1). Cleared after one Strike lands. */
let _vandalHook = null;
/** Playtest overlay API when ?playtest=1. */
let _playtest = null;

function startVandalHook(opts = {}) {
  const target = pickVandalTarget(W);
  _vandalHook = { ...target, t0: performance.now() };
  setTool('inspect');
  setDockTab('tools', { open: !isPhone() });
  setSuiteDesk('tools', 'strike');
  syncVandalSuggest();
  lookAtCell(target.cell, { ms: 2200 });
  // Gold stroke so the patch reads from orbit.
  if (!W.strokeMark || W.strokeMark.length !== NC) W.strokeMark = new Float32Array(NC);
  W.strokeMark[target.cell] = 1;
  for (let k = 0; k < 4; k++) {
    const n = NBR[target.cell * 4 + k];
    if (n >= 0) W.strokeMark[n] = Math.max(W.strokeMark[n] || 0, 0.55);
  }
  W._strokeTick = W._tickIndex || 0;
  setPaused(false);
  const strike = target.tool === 'ignite' ? 'Ignite' : 'Meteor';
  const sub = opts.demo
    ? `Drag to spin · pick ${strike} below when you want to try it. Demo uses Strike only — not Evil.`
    : `Drag to spin the globe · pick ${strike} in Strike when you're ready. ${target.hint}`;
  showMoment('Try this', target.label, sub);
}

function syncVandalSuggest() {
  document.querySelectorAll(TOOL_BTN_SEL).forEach((b) => {
    const on = !!(_vandalHook && b.dataset.id === _vandalHook.tool);
    b.classList.toggle('vandal-suggest', on);
  });
}

function finishVandalHook(res) {
  if (!_vandalHook) return;
  const tool = res?.tool || activeTool;
  if (tool !== 'ignite' && tool !== 'meteor') return;
  if (!res?.ok) return;
  if (tool === 'ignite' && !(res.fireLit > 0)) return;
  const cell = (res.cell >= 0 ? res.cell : _vandalHook.cell) | 0;
  markVandalDone();
  _vandalHook = null;
  syncVandalSuggest();
  markDoorSeen();
  skipReveal();
  lookAtCell(cell, { ms: 2600, descend: true });
  S.localExpanded = true;
  applyLocalLayout();
  _playtest?.noteDescend();
  const line = tool === 'ignite'
    ? 'Fire on the square — ash ahead, animals fleeing.'
    : 'A crater in the crust — dust lifting into the air.';
  showMoment('Receipt', line, 'Descend into the map, read the place, then return.');
  armLocalCue(cell, tool, {
    delayMs: 1200,
    title: 'On the map',
    sub: 'Orbit already promised this motion.',
    skipPlace: true,
  });
}

function persistGardenLeave() {
  try {
    const garden = captureGarden(W);
    saveGardenVisit(garden);
    if (!autosavePaused()) {
      writeAutosave({
        data: serializeRun(),
        garden,
        leftAt: Date.now(),
      });
    }
  } catch { expected('ORR-EXPECTED-SAVE', 'serialize mid-boot'); }
}

function rebuildAfterLoad() {
  W._gpgpuDirty = true;
  rebuildGeometry();
  respawnEntities();
  uploadEntities();
  rebuildScatterLUTs();
  updateHUD();
  refreshLab();
  refreshLayerPanel();
}

/** Restore autosave and show a one-line place delta (NEXT #2). */
function maybeGardenReturn() {
  if (isDemoMode() || isPlaytestMode()) return false;
  let pitch = null;
  try { pitch = new URLSearchParams(location.search).get('pitch'); } catch { expected('ORR-EXPECTED-URL', 'pitch param'); }
  if (pitch) return false;
  const auto = readAutosave();
  if (!auto?.data || !auto.garden) return false;
  const leftAt = auto.leftAt || auto.garden.at || 0;
  const elapsed = Date.now() - leftAt;
  if (elapsed < 60_000) return false;
  try {
    loadRunMeta(auto.data);
    rebuildAfterLoad();
    const before = auto.garden;
    const n = awayTicks(elapsed);
    for (let i = 0; i < n; i++) simTick();
    const after = captureGarden(W);
    const line = gardenDelta(before, after) || 'Your world kept its place while you were away.';
    clearAutosave();
    saveGardenVisit(after);
    if (!autosavePaused()) {
      writeAutosave({ data: serializeRun(), garden: after, leftAt: Date.now() });
    }
    setTimeout(() => {
      showMoment('While you were away', line, formatAge(W.ageYr));
    }, 900);
    return true;
  } catch (e) {
    console.warn('[orrery] garden return failed', e);
    return false;
  }
}

function setBootPhase(label, detail = '') {
  const el = document.getElementById('bootload');
  if (!el) return;
  el.classList.remove('hidden');
  const msg = el.querySelector('.boot-msg');
  const sub = el.querySelector('#bootsub') || el.querySelector('.boot-sub');
  if (msg) msg.textContent = label || 'Forming world';
  if (sub) sub.textContent = detail || '';
}

function findCoastalCell() {
  for (let c = 0; c < NC; c++) {
    if (W.h[c] < W.seaLevel) continue;
    for (let k = 0; k < 4; k++) {
      if (W.h[NBR[c * 4 + k]] < W.seaLevel) return c;
    }
  }
  return 0;
}

function focusCoastForLesson(c = findCoastalCell()) {
  requestFace(c);
  S.localGlobe = 'rim';
  if (S.localRadius < 8) S.localRadius = 8;
  return c;
}

function beginHoldEarthLesson() {
  APP._taughtAlive = true;
  S._holdStep = 0;
  S._lessonSpun = false;
  S._holdQ0 = null;
  S._lessonCam0 = S.camDist;
  S.localPin = -1;
  S.localSeek = 'life';
  setPaused(false);
  applyScalePreset(S, 'hold');
  focusCoastForLesson();
  setTool('inspect');
  setDockTab('tools', { open: false });
  setSuiteDesk('tools', 'land');
  if (isPhone()) setPhoneDock(false);
  else {
    document.getElementById('dock')?.classList.remove('collapsed');
    document.getElementById('docktoggle')?.setAttribute('aria-expanded', 'true');
  }
  syncToolRail();
  showMoment('Hold Earth', 'Hold a planet',
    isPhone()
      ? 'Drag to spin · pinch-zoom · tap the coast for the map'
      : 'Drag to spin · scroll to come closer · click the coast for the map');
}
const CAM_FOV = 50 * Math.PI / 180;
const hands = [
  { active: false, pos: [0, 0, 0], grab: false, prev: null, vel: [0, 0, 0] },
  { active: false, pos: [0, 0, 0], grab: false, prev: null, vel: [0, 0, 0] },
];

function planetPos() {
  return [S.camPanX || 0, S.camPanY || 0, 0];
}

function resetCamPan() {
  S.camPanX = 0;
  S.camPanY = 0;
}

function panGlobe(dxPx, dyPx) {
  const rect = canvas.getBoundingClientRect();
  const worldH = 2 * S.camDist * Math.tan(CAM_FOV / 2);
  const worldW = worldH * (rect.width / Math.max(1, rect.height));
  const lim = S.camDist * 1.25;
  S.camPanX = clamp(S.camPanX + (dxPx / Math.max(1, rect.width)) * worldW, -lim, lim);
  S.camPanY = clamp(S.camPanY - (dyPx / Math.max(1, rect.height)) * worldH, -lim, lim);
}

function needGeom() { geomDirty = true; }

function afterLayerEdit() {
  refreshColours(1);
  needGeom();
  refreshLayerPanel();
}

function refreshLayerPanel() {
  const host = document.getElementById('layerlist');
  if (!host) return;
  if (host.contains(document.activeElement) && document.activeElement.classList?.contains('layer-name')) return;
  const st = layerPanelState(W);
  if (!st) {
    host.innerHTML = '<p class="god-note" style="margin:0">Generate a world to get a stack.</p>';
    return;
  }
  const rows = [];
  rows.push(`<div class="layer-row locked" data-layer="base" role="option">
    <button type="button" class="layer-eye" data-eye="base" title="Hide generated land">${st.baseVisible ? '◉' : '○'}</button>
    <span class="layer-name">${st.baseName}</span>
    <span class="layer-blend">base</span>
  </div>`);
  for (const L of st.layers) {
    rows.push(`<div class="layer-row${L.active ? '' : ''}" data-layer="${L.id}" role="option" aria-selected="${L.active ? 'true' : 'false'}" aria-pressed="${L.active ? 'true' : 'false'}">
      <button type="button" class="layer-eye" data-eye="${L.id}" title="Hide layer">${L.visible ? '◉' : '○'}</button>
      <input class="layer-name" id="layer-name-${L.id}" name="layer-name-${L.id}" data-rename="${L.id}" value="${L.name.replace(/"/g, '&quot;')}" aria-label="Layer name">
      <span class="layer-blend">${L.blend}${L.hasMask ? ' · mask' : ''}</span>
    </div>`);
  }
  host.innerHTML = rows.join('');
  const op = document.getElementById('layeropacity');
  const opv = document.getElementById('layeropacityval');
  const blend = document.getElementById('layerblend');
  const paint = document.getElementById('layerpaint');
  const active = st.layers.find((L) => L.active);
  if (op && active) {
    op.value = String(Math.round(active.opacity * 100));
    if (opv) opv.textContent = `${op.value}%`;
  }
  if (blend && active) blend.value = active.blend;
  if (paint) paint.value = st.paintMask ? 'mask' : 'height';
}

function bindLayerPanel() {
  const host = document.getElementById('layerlist');
  if (!host) return;
  host.addEventListener('click', (e) => {
    const eye = e.target.closest('[data-eye]');
    if (eye) {
      e.stopPropagation();
      const id = eye.dataset.eye === 'base' ? 'base' : +eye.dataset.eye;
      if (id === 'base') {
        setLayerVisible(W, 'base', !(W.layerStack?.baseVisible !== false));
      } else {
        const L = W.layerStack?.layers.find((x) => x.id === id);
        if (L) setLayerVisible(W, id, !L.visible);
      }
      afterLayerEdit();
      return;
    }
    const row = e.target.closest('[data-layer]');
    if (!row || row.dataset.layer === 'base') return;
    setActiveLayer(W, +row.dataset.layer);
    refreshLayerPanel();
  });
  host.addEventListener('change', (e) => {
    const inp = e.target.closest('[data-rename]');
    if (!inp) return;
    setLayerName(W, +inp.dataset.rename, inp.value);
  });
  document.getElementById('layeradd')?.addEventListener('click', () => {
    addPaintLayer(W, 'Stroke');
    afterLayerEdit();
  });
  document.getElementById('layerdup')?.addEventListener('click', () => {
    if (!duplicateLayer(W)) showErr('Layer cap (12) or nothing to copy');
    else afterLayerEdit();
  });
  document.getElementById('layerdel')?.addEventListener('click', () => {
    if (!removeLayer(W, W.layerStack?.activeId)) showErr('Keep at least one paint layer');
    else afterLayerEdit();
  });
  document.getElementById('layerup')?.addEventListener('click', () => {
    moveLayer(W, W.layerStack?.activeId, 1);
    afterLayerEdit();
  });
  document.getElementById('layerdown')?.addEventListener('click', () => {
    moveLayer(W, W.layerStack?.activeId, -1);
    afterLayerEdit();
  });
  document.getElementById('layerflatten')?.addEventListener('click', () => {
    if (!W.layerStack) return;
    if (!confirm('Flatten bakes every layer into Land. You cannot undo this.')) return;
    flattenLayers(W);
    afterLayerEdit();
    showErr('Flattened — the stack is Land now');
  });
  document.getElementById('layeropacity')?.addEventListener('input', (e) => {
    const v = (+e.target.value) / 100;
    const id = W.layerStack?.activeId;
    if (id) setLayerOpacity(W, id, v);
    const opv = document.getElementById('layeropacityval');
    if (opv) opv.textContent = `${e.target.value}%`;
    refreshColours(1);
    needGeom();
  });
  document.getElementById('layerblend')?.addEventListener('change', (e) => {
    const id = W.layerStack?.activeId;
    if (id) setLayerBlend(W, id, e.target.value);
    afterLayerEdit();
  });
  document.getElementById('layerpaint')?.addEventListener('change', (e) => {
    setPaintMaskMode(W, e.target.value === 'mask');
    showErr(e.target.value === 'mask' ? 'Raise reveals the mask, Lower conceals' : 'Raise / Lower write height');
  });
  document.getElementById('layerclipland')?.addEventListener('click', () => {
    clipLayerToLand(W);
    afterLayerEdit();
  });
  document.getElementById('layerclearmask')?.addEventListener('click', () => {
    clearLayerMask(W);
    afterLayerEdit();
  });
  refreshLayerPanel();
}

function runGenerate(seed, ruleIn, opts = {}) {
  setBootPhase('Forming world', '');
  const session = {
    deepTime: W.rule?.deepTime,
    startAgeGa: W.rule?.startAgeGa,
    fixedDtYr: W.rule?.fixedDtYr,
    tutorial: W.rule?.tutorial,
  };
  const rule = mergeRunRule(ruleIn, session);
  if (!opts.skipOrigin && (opts.forceOrigin || wantsOriginCeremony(rule)) && !S.originSketch) {
    beginOriginCeremony(seed, rule, opts.afterMeta);
    return;
  }
  W._bootPhase = setBootPhase;
  generate(seed, rule);
  W._bootPhase = null;
  W._canvasMode = !!S.canvasMode;
  resetFlow();
  W._gpgpuDirty = true;
  rebuildGeometry();
  refreshColours(1);
  respawnEntities();
  uploadEntities();
  try { rebuildScatterLUTs(); } catch { expected('ORR-EXPECTED-GL', 'scatter LUTs'); }
  resetFocusCache();
  S.follow = null;
  if (S.localSeek === 'life') S.localPin = -1;
  document.getElementById('bootload')?.classList.add('hidden');
  resetMomentAnnouncer();
  refreshToolGates();
  updateHUD();
  refreshLab();
  refreshLayerPanel();
  if (TABLE.enabled) syncTableFromShelf(TABLE, W);
  opts.afterMeta?.(W.originDigest || null);
}

function wantsOriginCeremony(rule) {
  /* Skip by default (perf/visuals #51). Opt in with ?origin=1 or Watch formation. */
  try {
    const url = new URL(location.href);
    if (url.searchParams.get('skipOrigin') === '1' || url.searchParams.get('pitch')) return false;
    if (url.searchParams.get('origin') === '1') return !!(rule?.earthLike || rule?.thrive);
  } catch { expected('ORR-EXPECTED-URL', 'origin params'); }
  return false;
}

function beginOriginCeremony(seed, rule, afterMeta = null) {
  S.originPending = { seed, rule, afterMeta };
  S.originSketch = createOriginSketch(seed, { earthLike: rule?.earthLike !== false });
  S._originWasPaused = S.paused;
  S.paused = true;
  S.camDist = Math.max(S.camDist || 2.4, 2.7);
  document.getElementById('bootload')?.classList.add('hidden');
  document.body.classList.add('origin-play');
  const cap = S.originSketch.caption;
  showMoment(cap.title, cap.body, 'Esc skips · formation writes the sphere');
}

function finishOriginCeremony() {
  const sk = S.originSketch;
  const pending = S.originPending;
  if (!sk || !pending) {
    S.originSketch = null;
    S.originPending = null;
    document.body.classList.remove('origin-play');
    return;
  }
  if (!sk.done) sk.skip();
  const dig = sk.digest || sk.pendingDigest;
  const rule = applyOriginDigestToRule(pending.rule, dig);
  S.originSketch = null;
  S.originPending = null;
  document.body.classList.remove('origin-play');
  W._pendingOriginDigest = dig;
  runGenerate(pending.seed, rule, { skipOrigin: true, afterMeta: pending.afterMeta });
  S.paused = !!S._originWasPaused;
  showMoment(
    dig.hasMoon ? 'A world with a Moon' : 'A world alone',
    originDigestSummary(dig),
    'The sphere remembers the hit',
  );
}

function skipOriginCeremony() {
  if (!S.originSketch) return;
  try { sessionStorage.setItem('orrery-origin-skip', '1'); } catch { expected('ORR-EXPECTED-STORAGE', 'origin-skip write'); }
  S.originSketch.skip();
  finishOriginCeremony();
}

/** Menu: replay the formation ceremony for the current seed/rule. */
function watchOriginCeremony() {
  if (S.originSketch) return;
  const seed = W.seed ?? freshSeed();
  const rule = W.rule || RULESETS.find((r) => r.id === 'terra') || RULESETS[0];
  beginOriginCeremony(seed, rule, null);
}

/** Load a shelf / table slot onto the main planet. */
function loadTableSlot(slot) {
  const meta = slotToLoadMeta(slot);
  if (!meta) return false;
  try {
    const before = slot.garden || meta.garden || null;
    loadRunMeta(meta);
    W.worldName = meta.worldName || slot.name || W.worldName;
    rebuildAfterLoad();
    TABLE.activeId = slot.id;
    if (TABLE.enabled) syncTableFromShelf(TABLE, W);
    if (before) {
      const n = awayTicks(Math.max(0, Date.now() - (before.at || 0)));
      for (let i = 0; i < n; i++) simTick();
      const after = captureGarden(W);
      const line = gardenDelta(before, after);
      showMoment(
        'While you were away',
        line || (slot.name || 'World'),
        line ? formatAge(W.ageYr) : `seed ${meta.seed}`,
      );
    } else {
      showMoment('Orrery', slot.name || 'World', `seed ${meta.seed}`);
    }
    return true;
  } catch (e) {
    showErr(String(e.message || e));
    return false;
  }
}

const TOOL_BTN_SEL = '#toolsLand button, #toolsLife button, #toolsStrike button, #toolsClimate button, #toolsSample button, #toolsEvil button';

/** Phone minimap: Peek (200px) ↔ Full — skip the I/C/S/M/L ladder. */
function stepPhoneLocalFrame(dir) {
  if (S.localParked && dir > 0) {
    unparkLocalMap();
    return true;
  }
  if (dir > 0) {
    if (S.localExpanded) return true;
    S.localSize = PHONE_LOCAL_PEEK;
    S.localExpanded = true;
    const focus = S.focusCell ?? S.pinCell ?? S.kbCursor ?? S._localFocus ?? 0;
    const last = W.receipts?.[W.receipts.length - 1]?.tool;
    armLocalCue(focus, last);
  } else if (S.localExpanded) {
    S.localExpanded = false;
    S.localSize = PHONE_LOCAL_PEEK;
  } else {
    parkLocalMap();
    return true;
  }
  try { applyLocalLayout?.(); } catch { expected('ORR-EXPECTED-LAYOUT', 'local layout'); }
  return true;
}

function syncPhoneLocalChrome() {
  const panel = document.getElementById('localpanel');
  const toggle = document.getElementById('localmaptoggle');
  const frame = document.getElementById('localframe');
  const park = document.getElementById('localpark');
  const phone = isPhone();
  panel?.classList.toggle('phone-map', phone);
  panel?.classList.toggle('phone-peek', phone && !S.localExpanded && !S.localParked);
  panel?.classList.toggle('phone-full', phone && !!S.localExpanded);
  if (toggle) {
    const show = phone && !S.localParked;
    toggle.hidden = !show;
    toggle.textContent = S.localExpanded ? 'Peek' : 'Full map';
    toggle.setAttribute('aria-pressed', S.localExpanded ? 'true' : 'false');
    toggle.setAttribute('aria-label', S.localExpanded ? 'Shrink map to peek' : 'Expand map to full screen');
  }
  if (frame) frame.hidden = phone;
  const tag = document.getElementById('localframetag');
  if (phone && tag) {
    tag.textContent = S.localExpanded ? 'Full' : 'Map';
    tag.title = S.localExpanded ? '' : 'Drag bar to move · double-tap bar to snap corner';
  }
  if (park && phone) {
    park.title = S.localExpanded ? 'Hide map' : 'Tuck map away';
    park.setAttribute('aria-label', park.title);
  }
}

/** Phone bottom-sheet dock: open/close + scrim so the globe stays tappable. */
function setPhoneDock(open) {
  const dock = document.getElementById('dock');
  const btn = document.getElementById('docktoggle');
  const fab = document.getElementById('dockfab');
  const scrim = document.getElementById('dockscrim');
  const ui = document.getElementById('ui');
  if (!dock) return;
  // Phone uses is-open, not collapsed — collapsed hides .dock-tabs/.dock-body in index.html.
  if (open) dock.classList.remove('collapsed');
  dock.classList.toggle('is-open', !!open);
  scrim?.classList.toggle('on', !!open);
  ui?.classList.toggle('phone-dock-open', !!open);
  btn?.setAttribute('aria-expanded', open ? 'true' : 'false');
  btn?.setAttribute('aria-pressed', open ? 'true' : 'false');
  fab?.setAttribute('aria-expanded', open ? 'true' : 'false');
  fab?.setAttribute('aria-pressed', open ? 'true' : 'false');
  syncChromeFabs();
}

/** Hide dock for overlays — desktop collapses; phone closes the bottom sheet. */
function hideDockForOverlay() {
  if (isPhone()) setPhoneDock(false);
  else document.getElementById('dock')?.classList.add('collapsed');
}

/** Floating menu / map icons — visible only when their panel is tucked. */
function syncChromeFabs() {
  const dock = document.getElementById('dock');
  const dockFab = document.getElementById('dockfab');
  const dockToggle = document.getElementById('docktoggle');
  const localFab = document.getElementById('localfab');
  const localPanel = document.getElementById('localpanel');
  const phone = isPhone();
  if (dockToggle) {
    const dockOpen = phone
      ? dock?.classList.contains('is-open')
      : !dock?.classList.contains('collapsed');
    dockToggle.setAttribute('aria-expanded', dockOpen ? 'true' : 'false');
    dockToggle.setAttribute('aria-pressed', dockOpen ? 'true' : 'false');
    dockToggle.title = dockOpen ? 'Close menu' : 'Open menu';
  }
  if (dockFab) {
    /* Desktop uses the topbar menu by the brand — FAB is phone-only. */
    const dockOpen = phone && dock?.classList.contains('is-open');
    const showDockFab = phone && !dockOpen;
    dockFab.classList.toggle('is-on', showDockFab);
    dockFab.hidden = !showDockFab;
    dockFab.setAttribute('aria-expanded', dockOpen ? 'true' : 'false');
    dockFab.title = dockOpen ? 'Close menu' : 'Open menu';
  }
  if (localFab && localPanel) {
    const parked = !!S.localParked;
    localPanel.classList.toggle('parked', parked);
    localFab.hidden = !parked;
    localFab.classList.toggle('is-on', parked);
    localFab.setAttribute('aria-expanded', parked ? 'false' : 'true');
  }
}

function flashChromeFast(el, ms = 180) {
  if (S.calmLights) return;
  if (!el) return;
  el.classList.add('chrome-fast');
  clearTimeout(flashChromeFast._t);
  flashChromeFast._t = setTimeout(() => el.classList.remove('chrome-fast'), ms);
}

function parkLocalMap() {
  if (S.localParked) return;
  S.localSizeBeforePark = {
    size: S.localSize,
    expanded: !!S.localExpanded,
  };
  S.localParked = true;
  S.localExpanded = false;
  flashChromeFast(document.getElementById('localpanel'));
  try { applyLocalLayout?.(); } catch { expected('ORR-EXPECTED-LAYOUT', 'local layout'); }
  syncChromeFabs();
}

function unparkLocalMap() {
  if (!S.localParked) return;
  const prev = S.localSizeBeforePark;
  S.localParked = false;
  if (prev) {
    S.localSize = prev.size || (isPhone() ? PHONE_LOCAL_PEEK : LOCAL_SIZES[0]);
    S.localExpanded = !!prev.expanded;
  } else {
    S.localSize = isPhone() ? PHONE_LOCAL_PEEK : LOCAL_SIZE_M;
    S.localExpanded = false;
  }
  flashChromeFast(document.getElementById('localpanel'));
  try { applyLocalLayout?.(); } catch { expected('ORR-EXPECTED-LAYOUT', 'local layout'); }
  syncChromeFabs();
}

/** Collapse local map quickly: Full → icon, or icon → parked FAB. */
function tuckLocalMap() {
  flashChromeFast(document.getElementById('localpanel'));
  if (isPhone()) {
    if (S.localExpanded) {
      S.localExpanded = false;
      S.localSize = PHONE_LOCAL_PEEK;
      try { applyLocalLayout?.(); } catch { expected('ORR-EXPECTED-LAYOUT', 'local layout'); }
      return;
    }
    parkLocalMap();
    return;
  }
  if (S.localExpanded) {
    S.localExpanded = false;
    S.localSize = LOCAL_SIZES[0];
    try { applyLocalLayout?.(); } catch { expected('ORR-EXPECTED-LAYOUT', 'local layout'); }
    return;
  }
  const fi = localFrameIndex(S.localSize, false);
  if (fi > 0) {
    S.localSize = LOCAL_SIZES[0];
    try { applyLocalLayout?.(); } catch { expected('ORR-EXPECTED-LAYOUT', 'local layout'); }
    return;
  }
  parkLocalMap();
}

/** Floating chip: which verb is armed, and a one-tap return to Look. */
function syncToolRail() {
  const rail = document.getElementById('toolrail');
  const arm = document.getElementById('toolrailArm');
  const clear = document.getElementById('toolrailClear');
  if (!rail || !arm) return;
  const tool = TOOLS.find((t) => t.id === activeTool) || TOOLS[0];
  const armed = tool.id !== 'inspect';
  rail.dataset.armed = armed ? 'true' : 'false';
  arm.dataset.armed = armed ? 'true' : 'false';
  decorateButton(arm, tool.id, tool.name);
  arm.title = armed ? `${tool.name} — change tool` : 'Tools — pick a verb';
  if (clear) {
    clear.hidden = !armed;
    clear.innerHTML = iconSVG('inspect');
    clear.title = 'Look / spin the globe';
  }
}

function refreshToolGates() {
  const unlocked = toolsUnlocked(W);
  const buttons = document.querySelectorAll(TOOL_BTN_SEL);
  let needInspect = false;
  for (const b of buttons) {
    const id = b.dataset?.id;
    if (!id) continue;
    const locked = unlocked[id] === false;
    b.disabled = locked;
    b.classList.toggle('tool-locked', locked);
    if (locked && id === activeTool) needInspect = true;
  }
  if (needInspect) setTool('inspect');
  buttons.forEach((x) => x.setAttribute('aria-pressed', x.dataset.id === activeTool ? 'true' : 'false'));
  syncToolRail();
  syncVandalSuggest();
}


// --- Extracted modular controllers (#18) ---
import { createCatalogueController } from './catalogueController.js';
import { createTipsController } from './tipsController.js';
import { createCampaignController } from './campaignController.js';
import { createLabPanelController } from './labPanelController.js';
import { createPickerController } from './pickerController.js';
import { wireBootPanels } from './bootPanelsController.js';
import { wireLocalAndInput } from './localPanelController.js';

const APP = {
  TABLE, S, tmpQ, TOOL_BTN_SEL,
  getCat: () => Cat,
  fillCat, logCatalogueValidation,
  get dragging() { return dragging; }, set dragging(v) { dragging = v; },
  get _landPickDone() { return _landPickDone; }, set _landPickDone(v) { _landPickDone = v; },
  get _playtest() { return _playtest; }, set _playtest(v) { _playtest = v; },
  _taughtAlive: false,
  get syncLocalChrome() { return syncLocalChrome; }, set syncLocalChrome(v) { syncLocalChrome = v; },
  get applyLocalLayout() { return applyLocalLayout; }, set applyLocalLayout(v) { applyLocalLayout = v; },
  get syncSeekSeg() { return syncSeekSeg; }, set syncSeekSeg(v) { syncSeekSeg = v; },
  loadThoughtMind, updateThoughtMindHint, requestFace, setDayWatch,
  isDemoMode, beginHoldEarthLesson, resetCamPan, panGlobe,
  needGeom, refreshLayerPanel, bindLayerPanel, runGenerate,
  skipOriginCeremony, watchOriginCeremony, beginOriginCeremony, loadTableSlot, stepPhoneLocalFrame, syncPhoneLocalChrome,
  setPhoneDock, hideDockForOverlay, syncChromeFabs, flashChromeFast,
  parkLocalMap, unparkLocalMap, tuckLocalMap, syncToolRail,
  togglePause, setPaused, applyTimeRate, bindTimeRibbon,
  desktopPick, requestPreview, desktopTablePick, onToolResult,
  lookAtCell, planetCanvasFocused, announcePlanet, moveKbCursor,
  spinPlanet, zoomPlanet, descendKeyboard, armLocalCue,
  applyToolAtKbCursor, startCommitHold, cancelCommitHold,
};

const _catCtl = createCatalogueController(APP);
Object.assign(APP, _catCtl);
const { setRuleset, clearCatalogueSelection, loadCatalogueItem, stepCatalogueWorld, renderCatalogue, setupCatalogue } = _catCtl;

const _tipsCtl = createTipsController(APP);
Object.assign(APP, _tipsCtl);
const { setupTips, setSuiteDesk, applyLabFilter, bindOverlayTips, applyOverlayChoice, syncViewOverlayButtons, refreshWorldModeStrip, bindTip, showTip, hideTip } = _tipsCtl;

const _campCtl = createCampaignController(APP);
Object.assign(APP, _campCtl);
const { doorIsOpen, closeDoor, catalogueBodyNamed, paintLessonChip, onTourButton, continueTour, skipLessonAhead, resetTour, paintCampaignTrack, finishLesson, beginScenario, startLesson, openDoor, lessonWorldReady, onLessonChip, checkLessonProgress } = _campCtl;

const _labCtl = createLabPanelController(APP);
Object.assign(APP, _labCtl);
const { setupReveal, setupClimatePanel, setupPlatesPanel, refreshGuildHint, setupGodPanel, setDockTab, refreshLab, wireGuildHover } = _labCtl;

const _pickCtl = createPickerController(APP);
Object.assign(APP, _pickCtl);
const {
  announceNewMoments, showMoment, resetMomentAnnouncer, maybeTeachWindow,
  syncLandscapeUi, rememberWorldId, worldHistory, confirmLeaveLand,
  genesisSummary, refreshGenesisReport, readUrlOpening, pickOpening,
  applyOpening, pickerCandidates, closeLandPicker, enterOverlayFocus,
  restoreOverlayFocus, activeOverlayRoot, resetLandPickerUi, finishLandPicker,
  localKeyOpen, closeLocalKey, openLocalKey, openLandPicker, isPitchHoldMoment, setPitchHoldMoment,
} = _pickCtl;

function togglePause() {
  setPaused(!S.paused);
}

function setPaused(on) {
  if (S.dayWatch && on) { setDayWatch(false); return; }
  S.paused = !!on;
  const ribbon = document.getElementById('timeribbon');
  if (ribbon) delete ribbon.dataset.sig;
  updateHUD();
}

function applyTimeRate(idOrDir) {
  const r = typeof idOrDir === 'number'
    ? cycleTimeRate(idOrDir)
    : setTimeRate(idOrDir);
  const ribbon = document.getElementById('timeribbon');
  if (ribbon) delete ribbon.dataset.sig;
  updateHUD();
  return r;
}

function applyClockFace(id) {
  setClockFace(W, id);
  const ribbon = document.getElementById('timeribbon');
  if (ribbon) delete ribbon.dataset.sig;
  updateHUD();
}

function applySeasonHold(id) {
  setClockFace(W, 'years');
  setSeasonHold(W, id);
  const ribbon = document.getElementById('timeribbon');
  if (ribbon) delete ribbon.dataset.sig;
  updateHUD();
}

function toggleFastForward() {
  W.fastForward = !W.fastForward;
  W.stopOnAnomaly = true;
  const ribbon = document.getElementById('timeribbon');
  if (ribbon) delete ribbon.dataset.sig;
  updateHUD();
}

function applyLifeSpeed(n) {
  setLifeSpeed(+n || 1);
  const ribbon = document.getElementById('timeribbon');
  if (ribbon) delete ribbon.dataset.sig;
  updateHUD();
}

function applyLivedSeasonHold(id) {
  const h = SEASON_HOLDS.find((x) => x.id === id);
  if (!h) return;
  scrubLivedSeason(W, (h.deg * Math.PI) / 180);
  const ribbon = document.getElementById('timeribbon');
  if (ribbon) delete ribbon.dataset.seasonDrag;
  updateHUD();
}

function applyLivedSeasonDeg(deg) {
  scrubLivedSeason(W, (deg * Math.PI) / 180);
  updateHUD();
}

function applyLivedSkyRate(rate) {
  setLivedSkyRate(W, +rate);
  const ribbon = document.getElementById('timeribbon');
  if (ribbon) delete ribbon.dataset.sig;
  updateHUD();
}

function applyLivedDayRate(rate) {
  setLivedDayRate(W, +rate);
  const ribbon = document.getElementById('timeribbon');
  if (ribbon) delete ribbon.dataset.sig;
  updateHUD();
}

function refreshLivedRibbonDom(ribbon, panel) {
  if (panel.clockFace !== 'now') return;
  const tickEl = ribbon.querySelector('[data-lived-tick]');
  if (tickEl && panel.livedLabel) tickEl.textContent = panel.livedLabel;
  if (ribbon.dataset.seasonDrag) return;
  const deg = Math.round(panel.seasonDeg ?? 0);
  const range = ribbon.querySelector('[data-lived-season-range]');
  const val = ribbon.querySelector('[data-lived-season-val]');
  if (range) range.value = deg;
  if (val) val.textContent = `${deg}°`;
  const holdId = panel.livedSeasonHoldId || 'mar';
  ribbon.querySelectorAll('[data-lived-season]').forEach((btn) => {
    btn.classList.toggle('on', btn.dataset.livedSeason === holdId);
  });
}

function applyEra(eraId) {
  if (!eraId || !availableEras(W.rule).some((e) => e.id === eraId)) return;
  const rule = ruleForEra(W.rule, eraId);
  if (!eraPatch(eraId)?.landscape) rule.landscape = S.landscape || rule.landscape || 'auto';
  runGenerate(W.seed, rule);
}

function bindRibbonTips(ribbon) {
  const map = [
    ['[data-era-select]', RIBBON_TIPS.era],
    ['[data-rate-select]', RIBBON_TIPS.rate],
    ['[data-time-pause]', RIBBON_TIPS.pause],
    ['[data-time-ff]', RIBBON_TIPS.ff],
    ['.rib-mode', RIBBON_TIPS.mode],
    ['.rib-track', RIBBON_TIPS.track],
    ['.rib-faces', RIBBON_TIPS.face],
    ['.rib-hold', RIBBON_TIPS.hold],
    ['.rib-life', RIBBON_TIPS.life],
  ];
  for (const [sel, tip] of map) {
    const el = ribbon.querySelector(sel);
    if (el && tip) bindTip(el, tip.title, tip.body);
  }
  ribbon.querySelectorAll('[data-rate-step]').forEach((el) => {
    const tip = el.dataset.rateStep === '-1' ? RIBBON_TIPS.slower : RIBBON_TIPS.faster;
    bindTip(el, tip.title, tip.body);
  });
}

function bindTimeRibbon() {
  const ribbon = document.getElementById('timeribbon');
  if (!ribbon || ribbon.dataset.bound) return;
  ribbon.dataset.bound = '1';
  ribbon.addEventListener('click', (e) => {
    if (e.target.closest('[data-time-pause]')) {
      e.preventDefault();
      togglePause();
      return;
    }
    if (e.target.closest('[data-time-ff]')) {
      e.preventDefault();
      toggleFastForward();
      return;
    }
    const face = e.target.closest('[data-clock-face]');
    if (face) {
      e.preventDefault();
      applyClockFace(face.dataset.clockFace);
      return;
    }
    const hold = e.target.closest('[data-season-hold]');
    if (hold) {
      e.preventDefault();
      applySeasonHold(hold.dataset.seasonHold);
      return;
    }
    const life = e.target.closest('[data-life-speed]');
    if (life) {
      e.preventDefault();
      applyLifeSpeed(life.dataset.lifeSpeed);
      return;
    }
    const livedSeason = e.target.closest('[data-lived-season]');
    if (livedSeason) {
      e.preventDefault();
      applyLivedSeasonHold(livedSeason.dataset.livedSeason);
      return;
    }
    const skyRate = e.target.closest('[data-lived-sky-rate]');
    if (skyRate) {
      e.preventDefault();
      applyLivedSkyRate(skyRate.dataset.livedSkyRate);
      return;
    }
    const dayRate = e.target.closest('[data-lived-day-rate]');
    if (dayRate) {
      e.preventDefault();
      applyLivedDayRate(dayRate.dataset.livedDayRate);
      return;
    }
    const step = e.target.closest('[data-rate-step]');
    if (step) {
      e.preventDefault();
      applyTimeRate(+step.dataset.rateStep);
    }
  });
  ribbon.addEventListener('change', (e) => {
    const eraSel = e.target.closest('[data-era-select]');
    if (eraSel) {
      applyEra(eraSel.value);
      return;
    }
    const rateSel = e.target.closest('[data-rate-select]');
    if (rateSel) applyTimeRate(rateSel.value);
  });
  ribbon.addEventListener('input', (e) => {
    const range = e.target.closest('[data-lived-season-range]');
    if (!range) return;
    ribbon.dataset.seasonDrag = '1';
    const deg = +range.value || 0;
    const val = ribbon.querySelector('[data-lived-season-val]');
    if (val) val.textContent = `${deg}°`;
    applyLivedSeasonDeg(deg);
  });
  ribbon.addEventListener('change', (e) => {
    const range = e.target.closest('[data-lived-season-range]');
    if (!range) return;
    delete ribbon.dataset.seasonDrag;
    applyLivedSeasonDeg(+range.value || 0);
  });
  ribbon.addEventListener('pointerup', (e) => {
    if (e.target.closest('[data-lived-season-range]')) delete ribbon.dataset.seasonDrag;
  });
}

/** The most populous living body, described from its own genome, plus the sense this
 *  world actually delivers. Nothing here is a lookup — every word is expressed. */

// Frame-loop element handles — looked up once, not 60× a second.
let _lvEl = null, _rungEl = null;

function update(t) {
  const dt = Math.min(0.05, (t - lastT) / 1000 || 0);
  lastT = t;
  S._t = t;
  stepDescent(S, t);
  if (S.paused) {
    S.sunAng += dt * (S.dayWatch ? 0.42 : 0.055);
  }
  presentAdvance(dt * (S.dayWatch ? 2.2 : 1));
  if (isLivedClock(W)) livedTick(W, dt * (S.dayWatch ? 1.6 : 1));
  stepFlow(dt * (S.dayWatch ? 1.8 : 1));
  presentAgents();
  uploadEntities();
  const hunting = S.localSeek === 'life' && S.localPin < 0 && !S.follow;
  const glance = hunting ? huntGlance() : -1;
  const missileCell = followFlightCell();
  const face = S.follow?.cell >= 0 ? S.follow.cell
    : glance >= 0 ? glance
    : missileCell >= 0 ? missileCell
    : ((S.faceUntil > (S._t || 0)) ? S.faceCell : -1);
  if (face >= 0) faceToward(face, dt);

  // Origin ceremony — formation sketch owns the frame until the sphere is born.
  if (S.originSketch) {
    const prevPh = S.originSketch.phase;
    S.originSketch.tick(dt);
    if (S.originSketch.phase !== prevPh && S.originSketch.caption) {
      const c = S.originSketch.caption;
      showMoment(c.title, c.body, 'Esc skips · formation writes the sphere');
    }
    // Slow tumble so the cloud reads in 3D.
    qAxis(tmpQ, 0, 1, 0, 0.22 * dt);
    qmul(S.q, S.q, tmpQ);
    qnorm(S.q);
    if (S.originSketch.done) finishOriginCeremony();
    S._fa++;
    return;
  }

  // Cinematic follow: ease camera in toward the warhead.
  if (missileCell >= 0) {
    const want = clamp(Math.min(S.camDist, 2.15), 1.55, 2.4);
    S.camDist += (want - S.camDist) * Math.min(1, dt * 1.4);
    requestFace(missileCell, 900);
  }

  // Spin inertia — planet resists. Item 11.
  if (!grabbing && !dragging && !panning && !S.toolDrag) {
    const av = S.angVel;
    if (Math.abs(av[0]) + Math.abs(av[1]) > 1e-4) {
      qAxis(tmpQ, 0, 1, 0, av[1] * dt * 2.2); qmul(S.q, tmpQ, S.q);
      qAxis(tmpQ, 1, 0, 0, av[0] * dt * 2.2); qmul(S.q, tmpQ, S.q);
      qnorm(S.q);
      av[0] *= Math.pow(0.15, dt); // damping
      av[1] *= Math.pow(0.15, dt);
    } else if (!S.paused && !grabbing && face < 0) {
      qAxis(tmpQ, 0, 1, 0, S.spin * dt);
      qmul(S.q, S.q, tmpQ);
      qnorm(S.q);
    }
  } else if (!S.paused && !grabbing && !dragging && !panning && face < 0) {
    qAxis(tmpQ, 0, 1, 0, S.spin * dt);
    qmul(S.q, S.q, tmpQ);
    qnorm(S.q);
  }

  // Day length drives visual spin
  S.spin = 0.035 / Math.max(0.2, W.rotationPeriod || 1);
  S.activeTool = activeTool;

  if (!S.paused) {
    if (W.fastForward) {
      const halt = shouldHaltFF(W);
      if (halt) {
        W.fastForward = false;
        showMoment('Anomaly', halt.label, formatAge(W.ageYr));
      }
    }
    simAcc += dt * (W.fastForward ? 4 : 1);
    let simRan = false;
    // Decoupled tick; cap catch-up so a slow tick cannot steal the frame (E32).
    const maxCatchUp = (W._msSim > 12 || W.fastForward) ? 1 : 2;
    let caught = 0;
    while (simAcc > 0.09 && caught < maxCatchUp) {
      simAcc -= 0.09;
      caught++;
      const t0 = performance.now();
      simTick(); // agentsTick + fireTick run inside it now — see world.js
      takeAllocCount();
      simRan = true;
      uploadEntities();
      if (W._buildsDirty) { needGeom(); W._buildsDirty = false; }
      else if (W.year % 4000 < 200) needGeom(); // occasional elev rebuild for erosion/sculpt
      const elapsed = performance.now() - t0;
      W._msSim = elapsed;
      if (elapsed > 12) {
        noteDroppedTicks(W, Math.max(1, (simAcc / 0.09) | 0));
        simAcc = 0;
        break;
      } // never block frames — but record the miss
      S.simAlpha = 0;
    }
    if (simAcc > 0.09) {
      noteDroppedTicks(W, Math.max(1, (simAcc / 0.09) | 0));
      simAcc = 0;
    }
    /* Colour bake budget (E70): full rebake after sim; skip alpha tween if last bake was heavy. */
    const colourBudget = 6;
    if (simRan) refreshColours(1);
    S.simAlpha = Math.min(1, S.simAlpha + dt * 11);
    if (!simRan && S.simAlpha < 0.99 && (W._msColour == null || W._msColour < colourBudget)) {
      refreshColours(S.simAlpha);
    }
  }

  if (geomDirty) { rebuildGeometry(); refreshColours(1); geomDirty = false; }

  S.camDist = clamp(S.camDist, camDistMin(W), CAM_DIST_MAX);
  const alt = xrSession
    ? (camWorld ? (Math.hypot(camWorld[0] - S.posXR[0], camWorld[1] - S.posXR[1], camWorld[2] - S.posXR[2]) / S.scaleXR - 1) : 1.2)
    : (S.camDist - 1);
  S.detail = clamp(1 - (alt - 0.08) / 1.2, 0, 1);
  /* Beings at every scale, not only from the ground.
     This used to read "Hide sprites at orbit — Earth biomes carry the look":
     `entFade` was forced to 0 above alt 0.85 on any Earth-like world and
     multiplied by 0.55 twice below it, so the animal layer was invisible from
     orbit and at 30% opacity in the regional view. That is a defensible look for
     a calibration render and the wrong one for a planet whose point is that it
     is alive. There is a floor now, and sprites grow with distance
     (`S.entGain`) so a being stays a few pixels across instead of shrinking to
     nothing — the layer thins with altitude rather than vanishing. */
  S.entFade = clamp(1 - (alt - 0.38) / 1.6, 0.34, 1);
  if (W.rule?.earthLike) S.entFade *= 0.82;
  if (alt > 0.9) S.entFade *= 0.72;
  else if (alt > 0.5) S.entFade *= 0.86;
  // Roughly constant apparent size out to orbit, then held so it cannot bloat.
  S.entGain = clamp(1 + Math.min(alt, 1.6) * 1.35, 1, 3.2);
  S.tier = alt > 8 ? 'Dot' : alt > 1.1 ? 'Orbital' : alt > 0.45 ? 'Regional' : alt > 0.16 ? 'Local' : 'Surface';
  brushForTier(S.tier === 'Dot' ? 'Orbital' : S.tier, S.camDist);
  const rungEl = _rungEl || (_rungEl = document.getElementById('scalerung'));
  if (rungEl) {
    const rung = scaleRung(S.camDist, W.noSurface);
    const down = W.noSurface && S.camDist < 1.08 ? formatDescent(S.camDist, W) : '';
    rungEl.textContent = down ? `${rung} · ${down}` : rung;
  }

  // Eye adaptation across scale / terminator (next hdr item)
  const nightish = Math.max(0, Math.min(1, (alt < 0.2 ? 0.15 : 0) + (W.gases?.dust || 0) * 0.3));
  const baseExpo = clamp(0.85 + Math.log2(Math.max(0.05, W.solar || 1)) * 0.12, 0.55, 1.85);
  // Nuclear blast: a brief exposure kick — never bleach the whole frame.
  const blastPunch = Math.min(0.55, (W._blastPunch || 0) + (W._blastFlash || 0) * 0.18);
  S.exposureTarget = baseExpo * (1.15 - nightish * 0.25) * (S.ceremonyUntil > performance.now() ? 1.08 : 1)
    * (1 + blastPunch * 0.28);
  /* Pupil lag: slower adaptation than the old near-instant phys (blast still snaps). */
  S.exposure = (S.exposure ?? S.exposureTarget) + (S.exposureTarget - (S.exposure ?? S.exposureTarget)) * Math.min(1, dt * (blastPunch > 0.15 ? 3.2 : 0.55));

  audioUpdate(S._localFocus);

  if (!xrSession) {
    const lv = _lvEl || (_lvEl = document.getElementById('localview'));
    if (lv) {
      const hoverKey = S.localLegendLock || S.localHoverKey;
      // A laid-out box already proves the panel is displayed; the old
      // getComputedStyle() forced a style recalc on every frame.
      const lvOn = lv.offsetWidth > 8 && lv.offsetHeight > 8;
      const patch = lvOn ? drawLocalView(lv, S.inspect, {
        radius: S.localRadius,
        pin: S.localPin,
        seek: S.localSeek,
        highlightGuild: S.highlightGuild,
        hoverKey,
        hoverCell: S.localHoverCell,
        simAlpha: S.simAlpha,
        followId: S.follow?.id,
        net: S.canvasMode,
        cueKind: (S.localCueUntil && performance.now() < S.localCueUntil) ? S.localCueKind : null,
        exposure: S.exposure,
      }) : null;
      const prevFocus = S._localFocus;
      updateLocalHighlight(patch, S.localGlobe);
      S._localFocus = patch?.focus ?? -1;
      S._localPatch = patch;
      if (S.follow) {
        let live = null;
        for (let i = 0; i < ENT.n; i++) {
          if (ENT.meta[i]?.id === S.follow.id && !ENT.meta[i].dead) { live = ENT.meta[i]; break; }
        }
        S.follow = live || followTarget();
        if (S.follow?.cell >= 0 && S.localPin !== S.follow.cell) S.localPin = S.follow.cell;
      }
      // First-person drone feed (§136): W.dark.droneFocus / _localFocusCell → pin.
      if (W.dark?.droneFocus >= 0 || (W.dark?._localFocusCell | 0) >= 0) {
        const dc = (W.dark._localFocusCell | 0) >= 0
          ? (W.dark._localFocusCell | 0)
          : (W.drones?.[W.dark.droneFocus | 0]?.cell ?? -1);
        if (dc >= 0 && S.localPin !== dc) S.localPin = dc;
      }
      // Cinematic camera follow missile (§Q): W.dark.followFlight → pin to flight cell.
      if ((W.dark?.followFlight | 0) >= 0 && W.flight?.length) {
        const fi = W.dark.followFlight | 0;
        const f = W.flight[fi] || W.flight.find((x) => !x.dead);
        if (f && !f.dead) {
          const at = Math.min((f.path?.length || 1) - 1, Math.floor(f.at || 0));
          const fc = f.path?.[at] ?? f.to ?? f.from;
          if (fc >= 0) S.localPin = fc | 0;
        }
      }
      if (patch?.status) patch.status.behind = cellFacingZ(patch.focus) < 0.1;
      syncLocalChrome(patch, hoverKey);
      if ((S.localGlobe === 'wash' || S.localGlobe === 'both') && S._localFocus !== prevFocus) {
        refreshColours(1);
      }
      maybeDayMoment(S._localFocus);
      checkLessonProgress();
    }
  }

  tickThoughtVoice(dt);

  if (!S.pitchShot && !doorIsOpen()) maybeTeachWindow(t);

  S._fa++;
  if (t - S._ft > HUD_CADENCE_MS.hud) {
    S.fps = Math.round((S._fa * 1000) / (t - S._ft));
    S._fa = 0; S._ft = t;
    updateHUD();
  }
}

function desktopRay(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
  const ndcY = -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
  const eye = [0, 0.28, S.camDist];
  const asp = rect.width / Math.max(1, rect.height);
  return lookRay(ndcX, ndcY, eye, [0, 0, 0], [0, 1, 0], CAM_FOV, asp);
}

function desktopPick(clientX, clientY) {
  const { origin, dir } = desktopRay(clientX, clientY);
  return pickCell(origin, dir, planetPos(), 1, S.q);
}

let _previewRaf = 0;
function requestPreview() {
  if (_previewRaf) return;
  _previewRaf = requestAnimationFrame(() => {
    _previewRaf = 0;
    refreshColours(S.simAlpha ?? 1);
  });
}

function desktopTablePick(clientX, clientY) {
  if (!TABLE.enabled) return null;
  const { origin, dir } = desktopRay(clientX, clientY);
  return pickTableSlotRay(TABLE, origin, dir, [0, -1.15, 0], 0.38, 0.12);
}

function onToolResult(res) {
  if (!res) return;
  if (res.error) showErr(res.error);
  if (res.refused) showErr(res.note || 'Life refused');
  if (res.needCommit || res.needConfirm) {
    startCommitHold(res.cell ?? 0);
    return;
  }
  if (res.orbitFlash) S.orbitFlash = (S._t || performance.now()) + 5500;
  if (res.ok && (res.note || (res.orbitFlash && res.said))) {
    showMoment(res.note ? 'Orbit' : 'Lever', res.note || res.said, formatAge(W.ageYr));
  }
  if (res.ok) {
    playEvent(activeTool === 'meteor' ? 'impact' : (activeTool === 'seed' || activeTool === 'seedGuild') ? 'seed' : 'tool', 0.6);
    const geomTools = new Set(['raise', 'lower', 'flatten', 'smooth', 'sharpen', 'roughen', 'crust', 'meteor', 'buster', 'volcano', 'quake', 'plume', 'lip', 'river', 'ice']);
    if (geomTools.has(activeTool)) needGeom();
    if (res.cell != null && res.cell >= 0) markTouch(W, res.cell);
    refreshColours(1);
    showReceiptToast(res);
    finishVandalHook(res);
    if (_playtest && (res.tool === 'ignite' || res.tool === 'meteor' || activeTool === 'ignite' || activeTool === 'meteor')) {
      _playtest.noteAct(res.tool || activeTool);
    }
  }
  if (res.cell != null && activeTool === 'inspect') {
    inspectAt(res.cell, res);
  }
  if (res.sample) {
    S.lastSample = res.sample;
    setDockTab('lab');
    setSuiteDesk('lab', 'station');
    refreshLab();
  }
  updateHUD();
}

/** Pin a cell, face it, and open the Lab station readout. */
function inspectAt(cell, payload = null) {
  if (cell == null || cell < 0) return;
  const data = payload?.h != null ? payload : inspectCell(cell);
  S.inspect = data?.cell != null ? data : { ...inspectCell(cell), cell };
  lookAtCell(cell, { ms: 1800 });
  setTool('inspect');
  setDockTab('lab');
  setSuiteDesk('lab', 'station');
  if (S.localGlobe === 'wash' || S.localGlobe === 'both') refreshColours(1);
  updateHUD();
}

/** Swing the globe so `cell` faces the camera, and pin the mini-map there. */
function lookAtCell(cell, opts = {}) {
  if (cell == null || cell < 0) return;
  const c = cell | 0;
  S.localPin = c;
  S.localSeek = 'stay'; // hold the mini-map on this spot (don't hunt life)
  S.follow = null;
  if (W.dark) {
    W.dark.followFlight = -1;
    W.dark.droneFocus = -1;
    W.dark._localFocusCell = -1;
  }
  S.inspect = { ...(inspectCell(c) || {}), cell: c };
  S._localFocus = c;
  S.kbCursor = c;
  setLocalHover(c);
  resetCamPan();
  S.angVel[0] = 0;
  S.angVel[1] = 0;
  requestFace(c, opts.ms ?? 2400);
  if (opts.zoom !== false && S.camDist > 2.6) {
    S.camDist = Math.max(2.05, S.camDist * 0.82);
  }
  syncSeekSeg();
  if (S.localGlobe === 'wash' || S.localGlobe === 'both' || S.localGlobe === 'rim') {
    refreshColours(1);
  }
  if (_playtest && (S.localExpanded || opts.descend)) _playtest.noteDescend();
  updateHUD();
}

function planetCanvasFocused() {
  return typeof document !== 'undefined' && document.activeElement === canvas;
}

function announcePlanet(msg, opts = {}) {
  const text = String(msg || '');
  if (!text) return;
  // M18 — do not spam the live region on every WASD step.
  if (opts.throttleMs) {
    const now = performance.now();
    if (now - (S._planetLiveAt || 0) < opts.throttleMs && text === S.planetLive) return;
    if (now - (S._planetLiveAt || 0) < opts.throttleMs * 0.5 && opts.soft) return;
    S._planetLiveAt = now;
  }
  S.planetLive = text;
  const el = document.getElementById('planetLive');
  if (el) el.textContent = text;
}

function ensureKbCursor() {
  if (S.kbCursor >= 0) return S.kbCursor;
  const seed = S._localFocus >= 0 ? S._localFocus
    : (S.localPin >= 0 ? S.localPin : (S.localHoverCell >= 0 ? S.localHoverCell : 0));
  S.kbCursor = seed | 0;
  return S.kbCursor;
}

function setKbCursor(cell, opts = {}) {
  if (cell == null || cell < 0) return;
  S.kbCursor = cell | 0;
  S.localHoverCell = S.kbCursor;
  setLocalHover(S.kbCursor);
  S._localFocus = S.kbCursor;
  if (opts.announce) {
    const sea = (W.h?.[S.kbCursor] ?? 0) < (W.seaLevel ?? 0);
    announcePlanet(`Cursor ${sea ? 'ocean' : 'land'} cell ${S.kbCursor}`, { throttleMs: 900, soft: true });
  }
}

function moveKbCursor(dx, dy) {
  const base = ensureKbCursor();
  const next = stepFocus(base, dx, dy);
  setKbCursor(next, { announce: true });
  requestFace(next, 700);
  updateHUD();
}

function spinPlanet(yaw, pitch) {
  const step = 0.09;
  if (yaw) {
    qAxis(tmpQ, 0, 1, 0, yaw * step);
    qmul(S.q, tmpQ, S.q);
    qnorm(S.q);
  }
  if (pitch) {
    qAxis(tmpQ, 1, 0, 0, pitch * step);
    qmul(S.q, tmpQ, S.q);
    qnorm(S.q);
  }
  S.angVel[0] = 0;
  S.angVel[1] = 0;
  S.faceUntil = 0;
}

function zoomPlanet(dir) {
  const factor = 1 + Math.sign(dir) * (S.camDist > 8 ? 0.14 : 0.09);
  S.camDist = clamp(S.camDist * factor, camDistMin(W), CAM_DIST_MAX);
  const rung = document.getElementById('scalerung');
  if (rung) rung.textContent = scaleRung(S.camDist, W.noSurface);
}

function descendKeyboard() {
  const cell = ensureKbCursor();
  lookAtCell(cell, { ms: 1800, descend: true, zoom: true });
  S.localExpanded = true;
  if (S.localParked) unparkLocalMap();
  const reduce = typeof matchMedia === 'function'
    && matchMedia('(prefers-reduced-motion: reduce)').matches;
  beginDescent(S, W, { focusCell: cell, reducedMotion: reduce });
  syncOrbitBreadcrumb(document, () => {
    S.localExpanded = false;
    returnToOrbit(S, { reducedMotion: reduce });
    syncOrbitBreadcrumb(document);
    try { applyLocalLayout(); } catch { expected('ORR-EXPECTED-LAYOUT', 'local layout'); }
    syncChromeFabs();
  });
  try { applyLocalLayout(); } catch { expected('ORR-EXPECTED-LAYOUT', 'local layout'); }
  const last = W.receipts?.[W.receipts.length - 1]?.tool;
  armLocalCue(cell, last);
  const t = W.meanTemp != null ? ` · meanT ${(W.meanTemp).toFixed(2)}` : '';
  const life = W.meanLife != null ? ` · life ${(W.meanLife * 100).toFixed(0)}%` : '';
  announcePlanet(`Descended to cell ${cell}${t}${life}`);
  showErr('Local map — Esc steps back');
}

/** Fire local-map cue pulse + sprite motion for a few seconds. */
function armLocalCue(cell, prefer = null, opts = {}) {
  import('./sim/localCue.js').then(({ localMotionCue }) => {
    const cue = localMotionCue(W, cell, 3, prefer);
    if (!cue) return;
    S.localCueKind = cue.kind;
    S.localCueUntil = performance.now() + 4500;
    if (opts.silent || !cue.line) return;
    const title = opts.title || 'Local';
    const sub = opts.sub || 'Motion on the map.';
    const show = () => {
      if (cue.kind === 'place' && opts.skipPlace) return;
      showMoment(title, cue.line, sub);
    };
    if (opts.delayMs) setTimeout(show, opts.delayMs);
    else show();
  }).catch(() => { expected('ORR-EXPECTED-LAZY', 'local cue'); });
}

/** M7 — apply the armed tool at the keyboard cursor. */
function applyToolAtKbCursor(opts = {}) {
  const cell = ensureKbCursor();
  const tool = TOOLS.find((t) => t.id === activeTool) || TOOLS[0];
  if (!tool) return;
  if (toolsUnlocked(W)[tool.id] === false) {
    showErr('Tool locked');
    announcePlanet(`${tool.name} locked`);
    return;
  }
  // Inspect / see → descend (Observe → Read). Shift forces descend for any tool.
  if (opts.forceDescend || tool.id === 'inspect' || tool.group === 'see') {
    descendKeyboard();
    return;
  }
  const extra = { ...(opts.extra || {}) };
  if (tool.id === 'solar' && extra.delta == null) extra.delta = 0.05;
  if (tool.id === 'buster' || tool.irreversible) {
    // Irreversible tools still need the hold/confirm path — arm a toast instead.
    showErr(`${tool.name}: click the globe to commit (hold where required)`);
    lookAtCell(cell, { ms: 900, zoom: false });
    announcePlanet(`${tool.name} armed at ${cell} — click to commit`);
    return;
  }
  onToolResult(useToolAt(cell, extra));
  announcePlanet(`${tool.name} at cell ${cell}`);
}

function showReceiptToast(res) {
  const el = document.getElementById('receipt');
  if (!el) return;
  const last = W.receipts?.[W.receipts.length - 1];
  const said = res.said || res.note;
  if (!last && !res.pay && !said) return;
  const title = said || last?.intent || last?.tool || activeTool;
  const sub = last?.expected && last.expected !== said ? last.expected : '';
  const notable = !!(last && ['ignite', 'meteor', 'nuke', 'raise', 'lower', 'co2', 'solar', 'buster'].includes(last.tool));
  const canUndo = !!(W._actUndo && notable);
  /* Fork twin is art-face affordance, not a verb for every brush stroke. On
     phone the toast already eats the lower third — offering fork on every
     receipt made accidental twins the default. Notable acts only, and a
     cooldown so it does not reappear every tap. */
  const phone = isPhone();
  const forkCooldownMs = phone ? 120000 : 45000;
  const now = performance.now();
  const cooled = (now - (showReceiptToast._lastForkOffer || 0)) >= forkCooldownMs;
  const offerFork = notable && cooled;
  if (offerFork) showReceiptToast._lastForkOffer = now;
  el.innerHTML = `<b>${title}</b>`
    + (sub ? `<br><small>${sub}</small>` : '')
    + (last?.cost ? ` · −${last.cost}` : '')
    + (res.settling ? `<br><small>settles: ${res.settling}</small>` : '')
    + ((canUndo || offerFork)
      ? `<br><span class="receipt-acts">`
        + (canUndo ? `<button type="button" id="receiptUndo" class="receipt-btn">What if I hadn’t</button> ` : '')
        + (offerFork ? `<button type="button" id="receiptFork" class="receipt-btn">Fork twin</button>` : '')
        + `</span>`
      : '');
  el.classList.add('show');
  el.querySelector('#receiptUndo')?.addEventListener('click', () => {
    try {
      const snap = W._actUndo;
      if (!snap) return;
      loadRunMeta(snap);
      W._actUndo = null;
      showMoment('Counterfactual', 'Before that act', 'The tape rewound one intervention.');
      needGeom();
      refreshColours(1);
      updateHUD();
    } catch (e) {
      showMoment('Couldn’t rewind', String(e.message || e), '');
    }
    el.classList.remove('show');
  });
  el.querySelector('#receiptFork')?.addEventListener('click', async () => {
    try {
      const { captureRun, forkRunObject, applyRun } = await import('./sim/run.js');
      const parent = captureRun(last?.tool || 'act');
      const child = forkRunObject(`what-if-${last?.tool || 'x'}`, parent);
      applyRun(child);
      needGeom();
      refreshColours(1);
      updateHUD();
      refreshLab();
      showMoment('Twin forked', child.label, `Seed ${child.seed} — same land, forked RNG from here.`);
    } catch (e) {
      showMoment('Fork failed', String(e.message || e), '');
    }
    el.classList.remove('show');
  });
  clearTimeout(showReceiptToast._t);
  const holdMs = phone ? (offerFork || canUndo ? 5500 : 3200) : 9000;
  showReceiptToast._t = setTimeout(() => el.classList.remove('show'), holdMs);
}

function startCommitHold(cell) {
  const ring = document.getElementById('commitring');
  S.commitHold = { cell, t0: performance.now(), ms: 2800 };
  if (ring) {
    ring.classList.add('show');
    ring.querySelector('.cr-label').textContent = 'Hold to commit — irreversible';
  }
  const tick = () => {
    if (!S.commitHold) return;
    const p = (performance.now() - S.commitHold.t0) / S.commitHold.ms;
    if (ring) ring.style.setProperty('--p', clamp(p, 0, 1));
    if (p >= 1) {
      const c = S.commitHold.cell;
      cancelCommitHold(true);
      onToolResult(useToolAt(c, { commit: true, confirm: true }));
      playEvent('buster', 1);
      needGeom();
      return;
    }
    S.commitHold.raf = requestAnimationFrame(tick);
  };
  S.commitHold.raf = requestAnimationFrame(tick);
}

function cancelCommitHold(done) {
  if (S.commitHold?.raf) cancelAnimationFrame(S.commitHold.raf);
  S.commitHold = null;
  document.getElementById('commitring')?.classList.remove('show');
}


/* ---------- boot UI ---------- */
export function boot() {
  endBootDeferral();
  // P21/P41 — opt-in asserts via ?assert=1 (wrap only when requested — Proxy costs generate)
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('assert') === '1') enableWorldAsserts(W, true);
    if (q.get('profile') === '1') W._profileTicks = true;
  } catch { expected('ORR-EXPECTED-URL', 'assert param'); }
  const cvs = document.getElementById('c');
  const bootN = parseInt(document.getElementById('simN')?.value || '96', 10);
  if (bootN !== N && N_ALLOWED.includes(bootN)) changeResolution(bootN);
  const bootSubd = parseInt(document.getElementById('globeSubd')?.value || '2', 10);
  const rec = recommendGlobeSubd(bootN);
  const subdEl = document.getElementById('globeSubd');
  if (rec < bootSubd && subdEl) {
    subdEl.value = String(rec);
    setGlobeSubd(rec);
  } else if (GLOBE_SUBD_ALLOWED.includes(bootSubd) && bootSubd !== GLOBE_SUBD) {
    setGlobeSubd(bootSubd);
  }
  remeshPlanet();
  initGL(cvs);
  // Q41 — start the frame loop before docks/generate so sky clears onto the canvas early.
  requestAnimationFrame(desktopFrame);

  setupCatalogue();
  setupGodPanel();
  setupClimatePanel();
  setupPlatesPanel();
  setupTips();
  setupReveal();

  APP.cvs = cvs;
  const { adoptTool, closeKbdSheet, openKbdSheet } = wireBootPanels(APP);
  APP.adoptTool = adoptTool;
  APP.closeKbdSheet = closeKbdSheet;
  APP.openKbdSheet = openKbdSheet;
  const { syncLocalLayout, pinLocal } = wireLocalAndInput(APP);
  // R43 — pointer / touch / XR `act` lands here (keyboard handled in bindPlanetKeys).
  onIntent('act', (i) => {
    if (i.source === 'keyboard') return;
    const cell = i.payload?.cell;
    if (cell == null || cell < 0) return;
    onToolResult(useToolAt(cell, i.payload.opts || {}));
  });

  const applyPitchShot = (id) => runPitchShot(id, {
    S, RULESETS, LOCAL_SIZE_M, setPaused, closeLandPicker, closeDoor,
    refreshColours, applyScalePreset, setDockTab, setSuiteDesk, showMoment,
    momentRGB, applyOverlayChoice, pinLocal, findCoastalCell, syncLocalLayout,
    fillCat, logCatalogueValidation, renderCatalogue, enterOverlayFocus,
    updateHUD, holdMoment: (v) => { setPitchHoldMoment(v); },
    findCatalogueByName: (name) => Cat?.CATALOGUE_WORLDS?.find((x) => x.b === name) || null,
    loadCatalogueItem, setRuleset,
  });

  initXR({
    gl, W, S, hands, tmpQ, TABLE,
    get activeTool() { return activeTool; },
    update, drawScene, showErr, audioInit, installDarkAudioBus,
    desktopFrame, setRuleset, loadTableSlot, RULESETS,
    get grabbing() { return grabbing; },
    set grabbing(v) { grabbing = v; },
  });
  setupXRModule();
  initHUD({
    S,
    refreshToolGates, bindRibbonTips, refreshLivedRibbonDom,
    announceNewMoments, refreshWorldModeStrip, showMoment,
    ensureDarkUi,
    darkHud: () => _darkHud,
    darkSpec: () => _darkSpec,
    refreshClimatePanel, refreshPlatesPanel,
  });
  // Catalogue validate deferred until first Worlds open / pitch worlds (K17).

  const gardened = maybeGardenReturn();
  let openingPinned = false;
  if (!gardened) {
    const opening = isDemoMode()
      ? { seed: 20260808, landscape: 'familiar', pinned: false }
      : pickOpening();
    openingPinned = !!opening.pinned;
    const bootRule = isDemoMode()
      ? (RULESETS.find((r) => r.id === 'thrive') || RULESETS[0])
      : RULESETS[0];
    const showWelcome = !gardened && !isDemoMode() && !isPlaytestMode() && !shouldOfferDoor();
    applyOpening(opening, { rule: bootRule, welcome: showWelcome });
    if (isDemoMode()) setLifeSpeed(2);
  }
  let pitch = null;
  try { pitch = new URLSearchParams(location.search).get('pitch'); } catch { expected('ORR-EXPECTED-URL', 'pitch'); }
  try {
    if (new URLSearchParams(location.search).get('profile') === '1') W._profileBag = true;
  } catch { expected('ORR-EXPECTED-URL', 'profile'); }
  if (pitch) void applyPitchShot(pitch);
  else if (isPlaytestMode()) {
    setPaused(false);
    skipReveal();
    markDoorSeen();
    document.getElementById('reveal')?.setAttribute('hidden', '');
    _playtest = mountPlaytestUI({ build: 'local' });
    if (!vandalDone()) startVandalHook({ demo: true });
    else showMoment('Playtest', 'One Strike act', 'Ignite or Meteor, then descend into the map.');
  } else if (isDemoMode()) {
    setPaused(false);
    paintLessonChip();
    if (!vandalDone()) startVandalHook({ demo: true });
    else {
      showMoment('Demo', 'Strike first', 'Ignite or Meteor — then open the local map. Tour is optional.');
    }
  } else if (!gardened && !vandalDone()) {
    setPaused(false);
    skipReveal();
    markDoorSeen();
    hideDockForOverlay();
    document.getElementById('reveal')?.setAttribute('hidden', '');
    startVandalHook();
  } else if (!gardened && !openingPinned && shouldOfferDoor()) {
    setPaused(true);
    setSuiteDesk('tools', 'land');
    skipReveal();
    hideDockForOverlay();
    openLandPicker({
      firstVisit: true,
      pause: true,
      onDone: () => {
        skipReveal();
        openDoor();
        paintLessonChip();
      },
    });
  }
  addEventListener('pagehide', persistGardenLeave);
  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistGardenLeave();
  });
  // desktopFrame already started after initGL (Q41)
  const quads = (6 * globeN() * globeN()).toLocaleString();
  console.log(`[orrery] foundations rebuild · ${NC.toLocaleString()} cells · ${quads} globe quads (${effectiveGlobeSubd()}× mesh) · ${(vIdx.length / 3).toLocaleString()} tris`);
}

function resize() {
  const gov = frameGovernorState();
  const d = pixelBudgetDpr(innerWidth, innerHeight, {
    phone: isPhone(),
    shedLevel: gov.shedLevel,
  });
  S._dpr = d;
  const w = Math.floor(innerWidth * d), h = Math.floor(innerHeight * d);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    W._canvasMpx = +((w * h) / 1e6).toFixed(2);
    W._dpr = d;
  }
}
addEventListener('resize', resize);

function desktopFrame(t) {
  if (xrSession) return;
  requestAnimationFrame(desktopFrame);
  const frameT0 = performance.now();
  resize();
  const simT0 = performance.now();
  update(t);
  const simMs = performance.now() - simT0;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, canvas.width, canvas.height);
  const sky = W.rule.sky;
  gl.clearColor(sky[0], sky[1], sky[2], 1);
  gl.clearDepth(1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  const eye = [0, 0.28, S.camDist];
  m4persp(PROJ, CAM_FOV, canvas.width / canvas.height, 0.02, 900);
  m4lookAt(VIEW, eye, [0, 0, 0], [0, 1, 0]);
  const drawT0 = performance.now();
  drawScene(PROJ, VIEW, eye, false, S, hands);
  const drawMs = performance.now() - drawT0;
  const frameMs = performance.now() - frameT0;
  W._msFrame = frameMs;
  W._msRender = drawMs;
  W._msSimFrame = simMs;
  const gov = recordFrameMs(frameMs, 16.7);
  W._frameGov = gov;
}


boot();

