/** Tooltip engine, overlay picker, suite desk filter, and world mode strip.
 *  Extracted from vr/main.js (#18). */

import { N } from './sphere.js';
import { W } from './world.js';
import { darkEnabled } from './sim/darkGate.js';
import { refreshColours, setOverlayMode } from './render.js';
import { SCARCITY, scarcityMeta } from './tools.js';
import { gaiaModeMeta } from './sim/god/observe.js';
import { tipForId, SUITE_TIPS } from './sim/god/tips.js';
import { decorateButton, iconSVG, DOCK_TAB_ICONS } from './sim/god/icons.js';
import { overlayById } from './sim/overlay.js';

export function createTipsController(APP) {
function setupTips() {
  // Play / World / chrome controls by id
  const ids = [
    'guildsel', 'brushmask', 'brushsnap', 'brushhard',
    'godundo', 'godredo', 'godcull', 'godwatch', 'godbookmark',
    'scenariosel', 'scenariostart', 'lessonchip', 'tourbtn', 'landpickcontinue',
    'genesisname', 'genesisseed', 'genesispreset', 'genesisland',
    'genesisrand', 'genesisgo', 'dailyseed', 'godshelf', 'godshare',
    'budget', 'autopilot',
    'pause', 'newseed', 'catbtn', 'catprev', 'catnext', 'worldchip',
    'docktoggle', 'dockfab', 'dockshrink', 'localfab', 'localpark', 'vrbtn', 'tourbtn',
    'opacity', 'grid', 'xray', 'xrayAmt', 'viewClear', 'viewGhost', 'viewOrbitGuides', 'viewOpenKey', 'viewThought', 'viewThoughtMind', 'viewCalmLights', 'viewWatchOrigin',
    'lookPhoto', 'lookDiagram', 'cloudFree', 'canvasmode', 'rerolland', 'landshape', 'landpickbtn',
    'layeradd', 'layerdup', 'layerdel', 'layerup', 'layerdown', 'layerflatten',
    'layeropacity', 'layerblend', 'layerpaint', 'layerclipland', 'layerclearmask',
    'genesisplates', 'genesiswater', 'genesislandfrac', 'genesissolvent', 'genesischirality', 'genesisorigindiff', 'origindiff',
    'simN', 'globeSubd', 'orreryTable', 'export',
    'labRefresh', 'labPaper', 'labSave', 'labFinale', 'labPng', 'labDual', 'labDiag',
    'catsort', 'catcsv',
    'climDay', 'climTilt', 'climSeason', 'climMoonOn', 'climMoonMass', 'climMoonDist',
    'stormGenesis', 'stormStrict', 'stormSize', 'stormVigor',
    'rockHeat', 'rockMag',
    'localkeybtn',
    'localSeek',
  ];
  for (const id of ids) {
    const el = document.getElementById(id);
    const tip = tipForId(id);
    if (el && tip) bindTip(el, tip.title, tip.body);
  }
  // Labels that wrap controls
  document.querySelectorAll('#pane-god label[for], #pane-tools label[for], #pane-view label[for], #pane-climate label[for], #pane-rock label[for], #pane-sandbox label[for]').forEach((lab) => {
    const tip = tipForId(lab.htmlFor);
    if (tip) bindTip(lab, tip.title, tip.body);
  });
  // Dock tabs — icon stacked above label (Sky metaphor for all)
  const tabTips = {
    tools: ['Tools', 'The verbs — raise land, seed life, strike. Select one, then right-click the planet (phone: tap). Looking and cores live in Lab.'],
    god: ['Play', 'This run: undo, watch, optional goals, and a named world. Brush and seed settings live with the tools they change. Time lives on the ribbon.'],
    climate: ['Sky', 'Atmosphere desks: circulation & tides, storm track, coast flood risk, spin A/B compare.'],
    rock: ['Rock', 'Core, plates, boundaries, fire, crust age — interiors drive dynamos and lids.'],
    view: ['View', 'Look, field overlays, x-ray cut, and orbit guides. Overlays live here — Sky/Rock only jump to one.'],
    lab: ['Lab', 'Station first: inspect a cell, take a core. Then the instruments — redox tower, Keeling, diversity, transit.'],
    sandbox: ['World', 'Energy mode, Gaia, resolution, and the archive for this run.'],
  };
  const tabLabels = {
    tools: 'Tools', god: 'Play', climate: 'Sky', rock: 'Rock', view: 'View', lab: 'Lab', sandbox: 'World',
  };
  document.querySelectorAll('.dock-tabs button').forEach((b) => {
    const tab = b.dataset.tab;
    const t = tabTips[tab];
    if (t) bindTip(b, t[0], t[1]);
    const icon = DOCK_TAB_ICONS[tab];
    if (icon && !b.querySelector('.ico')) {
      decorateButton(b, icon, tabLabels[tab] || b.textContent.trim());
    }
  });

  // Topbar chrome — icons on phone (labels hide ≤900px).
  for (const [id, icon, label] of [
    ['tourbtn', 'chronicle', 'Tour'],
    ['catbtn', 'planet', 'Worlds'],
    ['newseed', 'genesisrand', 'Reseed'],
    ['docktoggle', 'menu', 'Menu'],
    ['dockfab', 'menu', 'Menu'],
    ['localpark', 'eye', 'Tuck'],
  ]) {
    const el = document.getElementById(id);
    if (el && !el.querySelector('.ico')) decorateButton(el, icon, label);
  }
  {
    const lf = document.getElementById('localfab');
    if (lf) {
      lf.innerHTML = `${iconSVG('localmap')}<span class="localfab-peek" aria-hidden="true"></span><span class="btn-label">Map</span>`;
    }
  }

  // Suite desk tabs (Play / View / Lab / World / Tools)
  const suiteMeta = {
    tools: {
      land: ['raise', 'Land'],
      life: ['seedGuild', 'Life'],
      strike: ['meteor', 'Strike'],
      evil: ['plague', 'Evil'],
    },
    god: {
      aim: ['godwatch', 'Run'],
      challenge: ['challenge', 'Challenge'],
      genesis: ['genesis', 'Genesis'],
    },
    view: {
      look: ['appear', 'Look'],
      layers: ['survey', 'Layers'],
      slice: ['slice', 'Slice'],
      guides: ['orbitguides', 'Guides'],
    },
    lab: {
      station: ['station', 'Station'],
      all: ['tablab', 'All'],
      tower: ['o2', 'Tower'],
      curves: ['curves', 'Curves'],
      survey: ['survey', 'Survey'],
      notes: ['notes', 'Notes'],
    },
    sandbox: {
      modes: ['modes', 'Modes'],
      archive: ['archive', 'Archive'],
    },
  };
  document.querySelectorAll('.suite-desk-tab').forEach((b) => {
    const suite = b.dataset.suite;
    const desk = b.dataset.desk;
    if (desk === 'evil' && !darkEnabled()) {
      b.hidden = true;
      b.setAttribute('aria-hidden', 'true');
      return;
    }
    const meta = suiteMeta[suite]?.[desk];
    if (meta) decorateButton(b, meta[0], meta[1]);
    const tip = SUITE_TIPS[suite]?.[desk];
    if (tip) bindTip(b, tip.title, tip.body);
    b.addEventListener('click', () => setSuiteDesk(suite, desk));
  });
  if (!darkEnabled()) {
    const evilPanel = document.querySelector('.suite-desk[data-desk-panel="evil"]');
    if (evilPanel) evilPanel.hidden = true;
  }

  // Section headings with icons
  document.querySelectorAll('[data-sec-icon]').forEach((el) => {
    const id = el.dataset.secIcon;
    const label = el.textContent.trim();
    el.innerHTML = `${iconSVG(id)}<span>${label}</span>`;
  });

  // Play / World action icons
  const iconIds = [
    'godundo', 'godredo', 'godcull', 'godwatch', 'godbookmark',
    'scenariostart', 'genesisrand', 'genesisgo', 'dailyseed',
    'godshelf', 'godshare', 'budget', 'autopilot',
  ];
  for (const id of iconIds) {
    const el = document.getElementById(id);
    if (!el || el.querySelector('.ico')) continue;
    const label = el.textContent.trim();
    decorateButton(el, id, label);
  }
  const extraIcons = [
    ['labRefresh', 'refresh', 'Refresh'],
    ['labPaper', 'paper', 'Paper'],
    ['labSave', 'save', 'Save'],
    ['labFinale', 'finale', 'Finale'],
    ['labPng', 'png', 'PNG'],
    ['labDual', 'dual', 'Dual'],
    ['labDiag', 'keys', 'Diagnostics'],
    ['orreryTable', 'table', 'Table'],
    ['export', 'chronicle', 'Chronicle'],
  ];
  for (const [id, icon, label] of extraIcons) {
    const el = document.getElementById(id);
    if (!el || el.querySelector('.ico')) continue;
    decorateButton(el, icon, label);
  }

  document.querySelectorAll('#catkinds button').forEach((b) => {
    if (b.dataset.id === 'TYPE') {
      bindTip(b, 'Types', 'Synthetic Type worlds — Earth, Vermis, Selene, Ares, Venus, Titan, Europa, Daisy. Calibration worlds, not archive rows.');
    } else if (b.dataset.id === 'BODY') {
      bindTip(b, 'Bodies', 'Real planets and moons from the catalogue. Physics they still need is listed on the detail card.');
    }
  });
  const overlayJumps = [
    ['rockOverlayPlates', 'plates'],
    ['rockOverlayBounds', 'bounds'],
    ['rockOverlayCrust', 'crust'],
    ['stormOverlay', 'storm'],
  ];
  for (const [id, oid] of overlayJumps) {
    const el = document.getElementById(id);
    const o = overlayById(oid);
    if (el && o?.tip) bindTip(el, o.label, o.tip);
  }
  bindOverlayTips();
}

/** Switch a suite sub-desk (Tools / Play / View / Lab / World). */
function setSuiteDesk(suite, desk) {
  document.querySelectorAll(`.suite-desk-tab[data-suite="${suite}"]`).forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset.desk === desk ? 'true' : 'false');
  });
  if (suite === 'lab') {
    APP.S.labDesk = desk;
    applyLabFilter();
    return;
  }
  document.querySelectorAll(`.suite-desk[data-suite-panel="${suite}"]`).forEach((p) => {
    const on = p.dataset.deskPanel === desk;
    p.classList.toggle('on', on);
    p.hidden = !on;
  });
  if (suite === 'sandbox' && desk === 'modes') refreshWorldModeStrip();
}

function applyLabFilter() {
  const desk = APP.S.labDesk || 'station';
  const stats = document.getElementById('stats');
  if (stats) stats.hidden = desk !== 'station';
  document.querySelectorAll('#labstats .lab-card').forEach((card) => {
    const cat = card.dataset.labCat || 'notes';
    if (desk === 'station') card.hidden = cat !== 'sample';
    else card.hidden = desk !== 'all' && cat !== desk;
  });
}

function bindOverlayTips() {
  document.querySelectorAll('[data-overlay]').forEach((b) => {
    const o = overlayById(b.dataset.overlay);
    if (o?.tip) bindTip(b, o.label, o.tip);
  });
}

function applyOverlayChoice(mode) {
  setOverlayMode(mode || 'none');
  refreshColours(1);
  syncViewOverlayButtons(mode || 'none');
}

function syncViewOverlayButtons(mode) {
  document.querySelectorAll('#viewOverlays button, #climOverlays button, #coastOverlays button, #rockAgeOverlays button').forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset.overlay === mode ? 'true' : 'false');
  });
  const hint = document.getElementById('viewOverlayHint');
  if (hint) {
    const o = overlayById(mode);
    hint.textContent = o ? `${o.label}${mode === 'none' ? '' : ' painted on the globe'}.` : '';
  }
}

function refreshWorldModeStrip() {
  const strip = document.getElementById('worldModeStrip');
  if (!strip) return;
  const I = W.interior;
  const mode = W.scarcityMode || (W.budgetMode ? SCARCITY.budgeted : SCARCITY.free);
  const eMeta = scarcityMeta(mode);
  const gMeta = gaiaModeMeta(W);
  strip.innerHTML = `
    <div class="clim-chip" title="${eMeta.blurb}"><span>Energy</span><b>${eMeta.label}</b></div>
    <div class="clim-chip" title="${gMeta.blurb}"><span>Gaia</span><b>${gMeta.label}</b></div>
    <div class="clim-chip" title="Simulation grid size — climate and life run here"><span>Sim N</span><b>${N}</b></div>
    <div class="clim-chip" title="Tectonic lid: mobile plates vs stagnant"><span>Lid</span><b>${I?.lidMode || '—'}</b></div>
    <div class="clim-chip" title="Magnetosphere strength — aurora and atmosphere loss"><span>Field</span><b>${(W.magnetosphere ?? 0).toFixed(2)}</b></div>
    <div class="clim-chip" title="Mantle heat flow — volcanoes and plate vigor"><span>Heat</span><b>${I ? I.heatFlow.toFixed(2) : '—'}</b></div>
  `;
  const energyBlurb = document.getElementById('energyBlurb');
  const gaiaBlurb = document.getElementById('gaiaBlurb');
  if (energyBlurb) energyBlurb.textContent = eMeta.blurb;
  if (gaiaBlurb) gaiaBlurb.textContent = gMeta.blurb;
  const budgetBtn = document.getElementById('budget');
  if (budgetBtn) {
    budgetBtn.setAttribute('aria-pressed', mode !== SCARCITY.free ? 'true' : 'false');
    decorateButton(budgetBtn, 'budget', eMeta.label);
  }
  const gaiaBtn = document.getElementById('autopilot');
  if (gaiaBtn) {
    gaiaBtn.setAttribute('aria-pressed', W.autopilot ? 'true' : 'false');
    decorateButton(gaiaBtn, 'autopilot', gMeta.label);
  }
}

let _tipTimer = 0;
function bindTip(el, title, body, meta = '') {
  if (!el || el.dataset.tipBound) return;
  el.dataset.tipBound = '1';
  el.removeAttribute('title'); // avoid native double-tip
  el.addEventListener('pointerenter', (e) => {
    clearTimeout(_tipTimer);
    _tipTimer = setTimeout(() => showTip(e.currentTarget, title, body, meta), 280);
  });
  el.addEventListener('pointerleave', () => {
    clearTimeout(_tipTimer);
    hideTip();
  });
  el.addEventListener('pointerdown', () => {
    clearTimeout(_tipTimer);
    hideTip();
  });
}

function showTip(anchor, title, body, meta = '') {
  const tip = document.getElementById('tip');
  if (!tip || !anchor) return;
  tip.querySelector('.tip-title').textContent = title;
  tip.querySelector('.tip-body').textContent = body;
  const metaEl = tip.querySelector('.tip-meta');
  if (metaEl) {
    metaEl.textContent = meta || '';
    metaEl.hidden = !meta;
  }
  tip.hidden = false;
  tip.classList.add('show');
  const r = anchor.getBoundingClientRect();
  const tw = tip.offsetWidth || 260;
  const th = tip.offsetHeight || 80;
  let left = r.right + 10;
  let top = r.top;
  if (left + tw > innerWidth - 8) left = Math.max(8, r.left - tw - 10);
  if (top + th > innerHeight - 8) top = Math.max(8, innerHeight - th - 8);
  if (top < 8) top = 8;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function hideTip() {
  const tip = document.getElementById('tip');
  if (!tip) return;
  tip.classList.remove('show');
  tip.hidden = true;
}


  return { setupTips, setSuiteDesk, applyLabFilter, bindOverlayTips, applyOverlayChoice, syncViewOverlayButtons, refreshWorldModeStrip, bindTip, showTip, hideTip };
}
