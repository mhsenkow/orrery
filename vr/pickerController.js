/** Moment announcer, Land picker, Genesis report, URL opening, and Local Key modal.
 *  Extracted from vr/main.js (#18). */

import { expected } from './sim/report.js';
import { NC, NBR } from './sphere.js';
import { ruleForEra } from './sim/timePanel.js';
import { W, RULESETS, formatAge } from './world.js';
import { landscapeById, drawLandscapeThumb, nameWorld } from './sim/landscapes.js';
import { resolvePlayLandscape } from './sim/playLandscape.js';
import { freshSeed } from './sim/rng.js';
import { encodeWorldId, decodeWorldId, parseWorldInput, worldIdOf } from './sim/seedword.js';
import { canvas, refreshColours } from './render.js';
import { rulesetFromGenesis, applyGenesisToWorld, genesisFromPanel } from './sim/god/genesis.js';
import { dialogFocusables } from './sim/focusTrap.js';
import { closeConflictingModals } from './sim/uiTiers.js';
import { playEvent } from './audio.js';
import { momentRGB, legendGlossary } from './sim/lifeColour.js';
import { resetThought } from './sim/thought.js';
import { explainDrama } from './sim/glossary.js';
import { updateHUD } from './hud.js';

export function createPickerController(APP) {
let _announcedMoments = new Set();
let _announcedDrama = new Set();
let _momentTimer = 0;

function announceNewMoments() {
  const moments = W.moments || {};
  for (const [key, m] of Object.entries(moments)) {
    if (_announcedMoments.has(key)) continue;
    _announcedMoments.add(key);
    const firstLife = /life|cell|abiogen|luca|photosynth/i.test(key + m.label);
    showMoment(firstLife ? 'The first life' : 'First occurrence', m.label, formatAge(m.ageYr), momentRGB(key));
    playEvent(firstLife ? 'first' : 'seed', firstLife ? 1.1 : 0.85);
    if (firstLife) {
      APP.S.ceremonyUntil = performance.now() + 4500;
      document.body.classList.add('ceremony');
      setTimeout(() => document.body.classList.remove('ceremony'), 4500);
      // Soft pause the rush so the moment lands
      const was = APP.S.paused;
      APP.S.paused = true;
      setTimeout(() => { APP.S.paused = was; }, 2200);
    }
    break;
  }
  const eras = W.chron?.eras || [];
  if (eras.length) {
    const last = eras[eras.length - 1];
    const ek = `era:${last.name}:${last.start}`;
    if (!_announcedMoments.has(ek) && eras.length > 0) {
      _announcedMoments.add(ek);
      if (eras.length > 1) showMoment('New age', last.name, formatAge(last.start), momentRGB(ek));
    }
  }
  const drama = explainDrama(W);
  if (drama?.title) {
    const dk = `drama:${drama.title}`;
    if (!_announcedDrama.has(dk)) {
      _announcedDrama.add(dk);
      showMoment(drama.title, drama.body, drama.settle || '');
    }
  }
}

let _pitchHoldMoment = false;

function showMoment(kicker, title, sub, rgb = null) {
  const el = document.getElementById('moment');
  if (!el) return;
  el.querySelector('.m-kicker').textContent = kicker;
  el.querySelector('.m-title').textContent = title;
  el.querySelector('.m-sub').textContent = sub || '';
  const chip = el.querySelector('.m-chip');
  if (chip) {
    if (rgb) {
      chip.style.background = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      chip.style.boxShadow = `0 0 28px rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.55)`;
      chip.hidden = false;
    } else {
      chip.hidden = true;
    }
  }
  el.classList.add('show');
  clearTimeout(_momentTimer);
  if (!_pitchHoldMoment) _momentTimer = setTimeout(() => el.classList.remove('show'), 4200);
}

function resetMomentAnnouncer() {
  _announcedMoments = new Set();
  _announcedDrama = new Set();
  resetThought();
}

let _teachT0 = 0;
function maybeTeachWindow(t) {
  if (APP._taughtAlive) return;
  if (APP.doorIsOpen()) { _teachT0 = 0; return; }
  if (!_teachT0) _teachT0 = t || 0;
  if ((t || 0) - _teachT0 < 1100) return;
  APP._taughtAlive = true;
  try {
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  } catch { expected('ORR-EXPECTED-MEDIA', 'matchMedia'); }
  let best = -1, score = -1;
  for (let c = 0; c < NC; c++) {
    if (W.h[c] < W.seaLevel || (W.ice[c] || 0) > 0.4) continue;
    let coast = false;
    for (let k = 0; k < 4; k++) {
      const n = NBR[c * 4 + k];
      if (n >= 0 && W.h[n] < W.seaLevel) { coast = true; break; }
    }
    if (!coast) continue;
    const s = (W.life[c] || 0) * 2.2 + (W.moist[c] || 0) + (W.build[c] || 0) * 1.4;
    if (s > score) { score = s; best = c; }
  }
  if (best < 0) return;
  if (APP.S.localSeek !== 'life') APP.S.localPin = best;
  else APP.S.localPin = -1;
  APP.S.localGlobe = 'rim';
  if (APP.S.localRadius < 8) APP.S.localRadius = 8;
  APP.requestFace(best);
  showMoment('The window', 'This patch is the rim on the globe.', 'Click a being to follow · Shift+D watches a day');
  refreshColours(1);
}

function syncLandscapeUi(id, suggestLand = false) {
  APP.S.landscape = id;
  for (const elId of ['landshape', 'genesisland']) {
    const el = document.getElementById(elId);
    if (el) el.value = id;
  }
  const landBlurb = document.getElementById('landshapeblurb');
  if (landBlurb) landBlurb.textContent = landscapeById(id).blurb;
  if (suggestLand) {
    const ls = landscapeById(id);
    if (ls.land != null) {
      const landf = document.getElementById('genesislandfrac');
      if (landf) {
        landf.value = Math.round(ls.land * 100);
        landf.dispatchEvent(new Event('input'));
      }
    }
  }
}

/** Openings — hand-checked (seed, archetype) pairs.
 *  Boot used to be `APP.runGenerate(20260808, RULESETS[0])`: one constant, so every
 *  first run this project has ever shown was the same planet. A URL `?seed=` or
 *  `?land=` or `?world=` still pins it exactly, so a shared link is reproducible. */
const OPENINGS = [
  { seed: 20260808, landscape: 'familiar' },
  { seed: 1043, landscape: 'shattered' },
  { seed: 88117, landscape: 'twoworlds' },
  { seed: 4402, landscape: 'archipelago' },
  { seed: 71230, landscape: 'pangaea' },
  { seed: 5150, landscape: 'belt' },
  { seed: 33871, landscape: 'inland' },
  { seed: 9004, landscape: 'polar' },
  { seed: 61207, landscape: 'highland' },
  { seed: 2718, landscape: 'ridge' },
];

const WORLD_HIST_KEY = 'orrery-world-ids';

function rememberWorldId(id) {
  if (!id) return;
  try {
    const prev = JSON.parse(localStorage.getItem(WORLD_HIST_KEY) || '[]');
    const next = [id, ...prev.filter((x) => x !== id)].slice(0, 12);
    localStorage.setItem(WORLD_HIST_KEY, JSON.stringify(next));
  } catch { expected('ORR-EXPECTED-STORAGE', 'private mode'); }
}

function worldHistory() {
  try { return JSON.parse(localStorage.getItem(WORLD_HIST_KEY) || '[]'); }
  catch { return []; }
}

function confirmLeaveLand() {
  if (!W._sculpted) return true;
  return typeof confirm === 'function'
    ? confirm('This world has carved land that is not in the seed. Leave it?')
    : true;
}

function genesisSummary(g, Wref = W) {
  const rep = Wref._landReport;
  const n = Wref.plates?.length || g.nPlates;
  const land = rep ? `${(rep.landFrac * 100).toFixed(0)}% land · ${rep.count} masses` : '';
  return `${landscapeById(g.landscape).name} · ${n} plates · ${land}`;
}

function refreshGenesisReport(g) {
  const el = document.getElementById('genesisreport');
  if (!el || !W._landReport) return;
  const rep = W._landReport;
  const n = W.plates?.length || g.nPlates;
  const seedNote = g.seedLabel ? `"${g.seedLabel}" → ${g.seed}` : String(g.seed);
  el.textContent = `Built ${landscapeById(g.landscape).name} · ${n} plates · `
    + `water ${(g.waterInventory || 1).toFixed(2)}× · `
    + `${(rep.landFrac * 100).toFixed(0)}% land (${rep.count} masses) · seed ${seedNote}`;
}

function readUrlOpening() {
  let q = null;
  try { q = new URLSearchParams(location.search); } catch { return null; }
  const world = q.get('world');
  if (world) {
    const d = decodeWorldId(world) || parseWorldInput(world);
    if (d?.seed != null) {
      return { seed: d.seed, landscape: d.landscape || 'auto', epoch: d.epoch || null, pinned: true };
    }
  }
  const urlSeed = parseInt(q.get('seed') || '', 10);
  const urlLand = q.get('land');
  const urlEra = q.get('era');
  if (Number.isFinite(urlSeed) || urlLand || urlEra) {
    return {
      seed: Number.isFinite(urlSeed) ? urlSeed >>> 0 : freshSeed(),
      landscape: urlLand && landscapeById(urlLand).id === urlLand ? urlLand : 'auto',
      epoch: urlEra || null,
      pinned: true,
    };
  }
  return null;
}

function pickOpening() {
  const pinned = readUrlOpening();
  if (pinned) return pinned;
  const weighted = OPENINGS.filter((o) => o.landscape !== 'auto');
  const pool = weighted.length ? weighted.concat(OPENINGS) : OPENINGS;
  return { ...pool[(Math.random() * pool.length) | 0], pinned: false };
}

function applyOpening(opening, opts = {}) {
  const base = opts.rule || W.rule || RULESETS[0];
  const g = genesisFromPanel(document);
  g.seed = opening.seed;
  g.landscape = resolvePlayLandscape(opening.landscape, base);
  g.rulesetId = base.id || 'terra';
  if (!g.name) g.name = opening.name || nameWorld(g.seed, g.landscape);
  const born = rulesetFromGenesis(g);
  const rule = opening.epoch ? ruleForEra(born, opening.epoch) : born;
  APP.S.landscape = g.landscape;
  APP.runGenerate(opening.seed, rule, {
    afterMeta() {
      W.worldName = g.name;
      applyGenesisToWorld(W, g);
      APP.S.genesis = g;
      rememberWorldId(worldIdOf(W));
      syncLandscapeUi(g.landscape);
      const seedEl = document.getElementById('genesisseed');
      if (seedEl) seedEl.value = encodeWorldId(opening.seed, g.landscape, opening.epoch);
      refreshGenesisReport(g);
      updateHUD();
      if (opts.welcome) {
        const rep = W._landReport;
        const masses = rep ? `${rep.count} landmasses · ${(rep.landFrac * 100).toFixed(0)}% ocean` : '';
        showMoment(
          'Holocene Earth',
          g.name,
          `${landscapeById(g.landscape).name} — familiar blue marble, invented coastlines. ${masses} Tap a coast · open the map top-right.`,
        );
      }
    },
  });
}

function pickerCandidates(current) {
  const out = [];
  const seen = new Set();
  const add = (seed, landscape) => {
    const id = encodeWorldId(seed, landscape);
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ seed, landscape, id, name: nameWorld(seed, landscape) });
  };
  if (current) add(current.seed, current.landscape);
  for (const o of OPENINGS) add(o.seed, o.landscape);
  const extras = ['shattered', 'twoworlds', 'archipelago', 'inland', 'highland', 'ridge', 'pangaea'];
  let n = 0;
  while (out.length < 9 && n < 24) {
    add(freshSeed(), extras[n % extras.length]);
    n++;
  }
  return out.slice(0, 9);
}

function closeLandPicker() {
  const panel = document.getElementById('landpick');
  panel?.classList.remove('open');
  resetLandPickerUi();
  restoreOverlayFocus();
}

/** Where Tab returns after closing a modal dialog (M14). */
let _overlayFocusRestore = null;

function enterOverlayFocus(root, preferSel = null) {
  if (!root) return;
  closeConflictingModals(document, root.id);
  _overlayFocusRestore = document.activeElement;
  requestAnimationFrame(() => {
    const prefer = preferSel ? root.querySelector(preferSel) : null;
    const list = dialogFocusables(root);
    const target = prefer || list[0];
    try { target?.focus({ preventScroll: true }); } catch { expected('ORR-EXPECTED-FOCUS', 'overlay focus'); }
  });
}

function restoreOverlayFocus() {
  const el = _overlayFocusRestore;
  _overlayFocusRestore = null;
  try {
    if (el && typeof el.focus === 'function' && document.contains(el)) {
      el.focus({ preventScroll: true });
    } else {
      canvas?.focus({ preventScroll: true });
    }
  } catch { expected('ORR-EXPECTED-FOCUS', 'restore overlay'); }
}

/** Topmost open dialog that should trap Tab. */
function activeOverlayRoot() {
  const kbd = document.getElementById('kbdSheet');
  if (kbd && !kbd.hidden) return kbd;
  const land = document.getElementById('landpick');
  if (land?.classList.contains('open')) return land;
  const cat = document.getElementById('catpanel');
  if (cat?.classList.contains('open')) return cat;
  const legend = document.getElementById('localkey');
  if (legend?.classList.contains('open')) return legend;
  return null;
}

function resetLandPickerUi() {
  APP._landPickDone = null;
  document.getElementById('landpickcontinue')?.setAttribute('hidden', '');
  const sub = document.getElementById('landpicksub');
  if (sub) {
    sub.textContent = 'Nine continent layouts. Same planet type. The four-word id under each globe is what you send someone.';
  }
}

function finishLandPicker() {
  const done = APP._landPickDone;
  APP._landPickDone = null;
  closeLandPicker();
  if (done) done();
}

function localKeyOpen() {
  return document.getElementById('localkey')?.classList.contains('open');
}

function closeLocalKey() {
  const panel = document.getElementById('localkey');
  if (!panel?.classList.contains('open')) return;
  panel.classList.remove('open');
  document.getElementById('localkeybtn')?.setAttribute('aria-pressed', 'false');
  APP.S.localLegendLock = null;
  restoreOverlayFocus();
}

function openLocalKey(focusId = null) {
  const panel = document.getElementById('localkey');
  const list = document.getElementById('localkeylist');
  const sub = document.getElementById('localkeysub');
  if (!panel || !list) return;
  closeLandPicker();
  if (sub) {
    sub.textContent = `One language. Fill colour is shared. Trees on the map are plants; green crosses on the globe are herds; amber is towns; gold rim is this map window.`;
  }
  const highlightable = new Set();
  for (const sec of legendGlossary(W)) {
    if (sec.highlight === false) continue;
    for (const e of sec.entries) {
      if (e.lock === false) continue;
      highlightable.add(e.id);
    }
  }
  const highlight = (focusId && highlightable.has(focusId)) ? focusId : null;
  if (highlight) {
    APP.S.localLegendLock = highlight;
    APP.S.localHoverKey = highlight;
  }
  list.innerHTML = '';
  const addSec = (title, blurb) => {
    const h = document.createElement('div');
    h.className = 'lk-sec';
    h.textContent = title;
    list.appendChild(h);
    if (blurb) {
      const p = document.createElement('p');
      p.className = 'lk-blurb';
      p.textContent = blurb;
      list.appendChild(p);
    }
  };
  const addGrid = (className) => {
    const g = document.createElement('div');
    g.className = 'lk-grid' + (className ? ` ${className}` : '');
    list.appendChild(g);
    return g;
  };
  const addRow = (parent, e) => {
    const canLock = e.lock !== false;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lk-row' + (canLock ? '' : ' nolock');
    b.dataset.key = e.id;
    const sw = document.createElement('i');
    const swatch = e.swatch || '';
    sw.className = 'lk-swatch' + (swatch ? ` ${swatch}` : '');
    const rgb = e.rgb || [180, 190, 200];
    const css = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
    const shapeOnly = /^(frame|hole|cross|rim|spark|wedge|dashes|tend|arc|glyph-tri|tree|scrub|roof)$/.test(swatch);
    if (!shapeOnly) sw.style.background = css;
    if (/cross|rim|light|streak|spark|wedge|dashes|leaf|tend|arc|glyph-|tree|scrub|block/.test(swatch) || !swatch) {
      sw.style.color = css;
    }
    const body = document.createElement('div');
    const where = e.where === 'globe' || e.where === 'map' ? e.where : '';
    const whereHtml = where
      ? `<span class="lk-where ${where}">${where}</span>`
      : '';
    body.innerHTML = `<div class="lk-name"><span>${e.tip || e.label}</span>${whereHtml}</div><div class="lk-why">${e.why || ''}</div>`;
    b.append(sw, body);
    const paintOn = () => {
      for (const row of list.querySelectorAll('.lk-row')) {
        row.classList.toggle('on', row.dataset.key === e.id);
      }
    };
    b.addEventListener('pointerenter', () => {
      if (canLock) {
        APP.S.localLegendLock = e.id;
        APP.S.localHoverKey = e.id;
      }
      paintOn();
    });
    b.addEventListener('pointerleave', () => {
      if (canLock && APP.S.localLegendLock === e.id) APP.S.localLegendLock = null;
    });
    b.addEventListener('click', () => {
      if (!canLock) {
        paintOn();
        return;
      }
      APP.S.localLegendLock = e.id;
      APP.S.localHoverKey = e.id;
      paintOn();
    });
    parent.appendChild(b);
  };
  for (const sec of legendGlossary(W)) {
    addSec(sec.title, sec.blurb);
    const grid = addGrid(sec.grid || '');
    for (const e of sec.entries) addRow(grid, e);
  }
  for (const row of list.querySelectorAll('.lk-row')) {
    row.classList.toggle('on', !!highlight && row.dataset.key === highlight);
  }
  panel.classList.add('open');
  document.getElementById('localkeybtn')?.setAttribute('aria-pressed', 'true');
  if (highlight) {
    list.querySelector(`.lk-row[data-key="${highlight}"]`)?.scrollIntoView({ block: 'nearest' });
  } else if (focusId) {
    list.querySelector(`.lk-row[data-key="${focusId}"]`)?.scrollIntoView({ block: 'nearest' });
    list.querySelector(`.lk-row[data-key="${focusId}"]`)?.classList.add('on');
  } else {
    list.scrollTop = 0;
  }
  enterOverlayFocus(panel, '#localkeyclose');
}

function openLandPicker(opts = {}) {
  const panel = document.getElementById('landpick');
  const grid = document.getElementById('landpickgrid');
  const foot = document.getElementById('landpickfoot');
  if (!panel || !grid) return;
  closeLocalKey();
  APP.closeDoor();
  APP._landPickDone = opts.onDone || null;
  const sub = document.getElementById('landpicksub');
  const cont = document.getElementById('landpickcontinue');
  if (opts.firstVisit) {
    cont?.removeAttribute('hidden');
    if (sub) {
      sub.textContent = 'Pick a continent layout — or keep the one behind this panel. Then continue to choose how to play.';
    }
  } else {
    cont?.setAttribute('hidden', '');
  }
  const current = {
    seed: (W.landSeed ?? W.seed) >>> 0,
    landscape: W._landscape || APP.S.landscape || 'auto',
  };
  const cards = pickerCandidates(current);
  grid.innerHTML = '';
  for (const c of cards) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lp-card';
    b.setAttribute('aria-pressed', c.seed === current.seed && c.landscape === current.landscape ? 'true' : 'false');
    const cvs = document.createElement('canvas');
    cvs.width = 160; cvs.height = 160;
    drawLandscapeThumb(cvs.getContext('2d'), c.seed, c.landscape, 160);
    const meta = document.createElement('div');
    meta.className = 'lp-meta';
    const idBits = c.id.split('.');
    const shortId = idBits[0].split('-').slice(0, 2).join('-') + (idBits[1] ? ` · ${idBits[1]}` : '');
    meta.innerHTML = `<div class="lp-name">${c.name}</div><div class="lp-id" title="${c.id}">${shortId}</div>`;
    b.append(cvs, meta);
    b.addEventListener('click', () => {
      if (!confirmLeaveLand()) return;
      applyOpening(c, { rule: W.rule });
      APP.setPaused(true);
      showMoment('Starting world', c.name, genesisSummary(APP.S.genesis || { landscape: c.landscape, nPlates: W.rule?.nPlates }));
      if (APP._landPickDone) {
        grid.querySelectorAll('.lp-card').forEach((x) => x.setAttribute('aria-pressed', 'false'));
        b.setAttribute('aria-pressed', 'true');
      } else {
        closeLandPicker();
      }
    });
    grid.appendChild(b);
  }
  const hist = worldHistory();
  if (foot) {
    const recent = hist.slice(0, 3).map((id) => {
      const p = id.split('.');
      return p[0].split('-').slice(0, 2).join('-') + (p[1] ? `.${p[1]}` : '');
    });
    foot.textContent = recent.length
      ? `Recent: ${recent.join(' · ')}`
      : 'The id under a globe is what you send someone.';
  }
  panel.classList.add('open');
  if (opts.pause) APP.setPaused(true);
  APP.hideDockForOverlay();
  enterOverlayFocus(panel, '#landpickclose');
}


  return {
    announceNewMoments, showMoment, resetMomentAnnouncer, maybeTeachWindow,
    syncLandscapeUi, rememberWorldId, worldHistory, confirmLeaveLand,
    genesisSummary, refreshGenesisReport, readUrlOpening, pickOpening,
    applyOpening, pickerCandidates, closeLandPicker, enterOverlayFocus,
    restoreOverlayFocus, activeOverlayRoot, resetLandPickerUi, finishLandPicker,
    localKeyOpen, closeLocalKey, openLocalKey, openLandPicker,
    isPitchHoldMoment: () => _pitchHoldMoment,
    setPitchHoldMoment: (v) => { _pitchHoldMoment = !!v; },
  };
}
