/** Lab desk, Climate/Plates/God/Reveal panels, and SVG instruments.
 *  Extracted from vr/main.js (#18). */

import { showErr } from './math.js';
import { expected } from './sim/report.js';
import { NC, N, cellKm } from './sphere.js';
import { W, RULESETS, formatAge, treeSummary, serializeRun } from './world.js';
import { LANDSCAPES, nameWorld } from './sim/landscapes.js';
import { layoutTree, treeToSvg } from './sim/lifeGuide.js';
import { encodeWorldId, worldIdOf } from './sim/seedword.js';
import { skipReveal, campaignBlurb, loadLessonProgress } from './sim/teach.js';
import { refreshColours, setGuildHighlight } from './render.js';
import { climatePanelChrome, refreshClimatePanel, bindClimatePanel } from './sim/climatePanel.js';
import { openLimitsSheet } from './sim/limitsSheet.js';
import { platesPanelChrome, refreshPlatesPanel, bindPlatesPanel } from './sim/platesPanel.js';
import { activeTool, undoStroke, redoStroke, setSelectedGuild, selectedGuild, BRUSH, cullClade } from './tools.js';
import { GUILDS, speciesMemoryReadout } from './sim/redox.js';
import { SCENARIOS, CAMPAIGN, dailySeed } from './sim/god/scenario.js';
import { PRESETS, randomizeGenesis, rulesetFromGenesis, applyGenesisToWorld, genesisFromPanel } from './sim/god/genesis.js';
import { addBookmark, setLetItRun, gaiaDriveOf } from './sim/god/observe.js';
import { addToShelf, loadShelf } from './sim/god/shelf.js';
import { iconSVG } from './sim/god/icons.js';
import { originDigestSummary } from './sim/originSketch.js';
import { redoxGauge, keelingCurve, diversityCurve, whitakerPoints, transitSpectrum, phylogenyView } from './sim/instruments.js';
import { chartAreaSVG, redoxTowerSVG, spectrumSVG, whitakerSVG, coreStrataSVG, diversityStripSVG, synopticChartSVG } from './sim/viz.js';
import { defineTerm, READING_LIST } from './sim/glossary.js';
import { EARTH_DIVERSITY, earthOverlaySVG } from './sim/earthRecord.js';
import { tideBudget } from './sim/tides.js';
import { iceShellBudget } from './sim/iceshell.js';
import { syncTableFromShelf } from './sim/orreryTable.js';
import { updateHUD } from './hud.js';
import { isPhone } from './phoneLayout.js';

export function createLabPanelController(APP) {
function setupReveal() {
  const el = document.getElementById('reveal');
  if (el) el.hidden = true;
  skipReveal();
  document.getElementById('reveal')?.setAttribute('hidden', '');
  APP.S.lessonId = loadLessonProgress().current;
  document.getElementById('doorskip')?.addEventListener('click', () => { void APP.startLesson('hold-earth'); });
  document.getElementById('doorcontinue')?.addEventListener('click', APP.continueTour);
  document.getElementById('doorskipahead')?.addEventListener('click', APP.skipLessonAhead);
  document.getElementById('doorreset')?.addEventListener('click', APP.resetTour);
  document.getElementById('lessonchip')?.addEventListener('click', APP.onLessonChip);
  APP.paintCampaignTrack();
  APP.paintLessonChip();
}

function setupClimatePanel() {
  const pane = document.getElementById('pane-climate');
  if (!pane) return;
  pane.innerHTML = climatePanelChrome();
  bindClimatePanel({
    setOverlay: (mode) => APP.applyOverlayChoice(mode),
    showMoment: APP.showMoment,
    getInspectCell: () => APP.S.inspect?.cell ?? -1,
    onChange: () => {
      refreshColours(0.6);
      APP.S.spin = 0.035 / Math.max(0.2, W.rotationPeriod || 1);
    },
  });
}

function setupPlatesPanel() {
  const pane = document.getElementById('pane-rock');
  if (!pane) return;
  pane.innerHTML = platesPanelChrome();
  bindPlatesPanel({
    setOverlay: (mode) => APP.applyOverlayChoice(mode),
    showMoment: APP.showMoment,
    getInspectCell: () => APP.S.inspect?.cell ?? -1,
    onChange: () => { refreshColours(0.7); APP.needGeom(); },
  });
}

let refreshGuildHint = () => {};

function setupGodPanel() {
  const guildSel = document.getElementById('guildsel');
  if (guildSel) {
    const labels = {
      cyanobacteria: 'cyanobacteria (make O₂)',
      aerobe: 'aerobes (breathe O₂)',
      purpleSulfur: 'purple sulfur (early photosynthesis)',
      greenSulfur: 'green sulfur',
      methanogen: 'methanogens',
      fermenter: 'fermenters',
      decomposer: 'decomposers',
      chemolithotroph: 'vent chemolithotrophs',
    };
    guildSel.innerHTML = GUILDS.map((g) =>
      `<option value="${g.id}"${g.id === selectedGuild ? ' selected' : ''}>${labels[g.id] || g.id}</option>`).join('');
    refreshGuildHint = () => {
      const hint = document.getElementById('guildhint');
      if (!hint) return;
      const name = labels[guildSel.value] || guildSel.value;
      hint.textContent = activeTool === 'seedGuild'
        ? `Click the planet to plant ${name}.`
        : `Seed guild plants ${name}. Pick that verb, then click.`;
    };
    guildSel.onchange = () => { setSelectedGuild(guildSel.value); refreshGuildHint(); };
    refreshGuildHint();
  }
  const scen = document.getElementById('scenariosel');
  const syncScenarioBlurb = () => {
    const id = scen?.value;
    const s = SCENARIOS.find((x) => x.id === id);
    const el = document.getElementById('scenarioblurb');
    if (!el) return;
    const camp = id ? campaignBlurb(id) : '';
    const detail = s?.blurb || s?.objective || '';
    el.textContent = camp && camp !== id
      ? (detail && detail !== camp ? `${camp} ${detail}` : camp)
      : (detail || 'A short goal with limits — optional.');
  };
  if (scen) {
    const preferred = CAMPAIGN.map((id) => SCENARIOS.find((s) => s.id === id)).filter(Boolean);
    const rest = SCENARIOS.filter((s) => !CAMPAIGN.includes(s.id));
    const ordered = [...preferred, ...rest];
    scen.innerHTML = ordered.map((s) => {
      const blurb = campaignBlurb(s.id);
      const tip = blurb && blurb !== s.id ? blurb : (s.blurb || s.objective || '');
      return `<option value="${s.id}" title="${tip.replace(/"/g, '&quot;')}">${s.title}</option>`;
    }).join('');
    scen.onchange = syncScenarioBlurb;
    syncScenarioBlurb();
  }
  document.getElementById('scenariostart')?.addEventListener('click', () => {
    const id = document.getElementById('scenariosel')?.value;
    APP.beginScenario(id, { moment: true });
  });
  document.getElementById('godundo')?.addEventListener('click', () => {
    const r = undoStroke();
    if (r) { showErr(r.note); refreshColours(1); APP.needGeom(); APP.refreshLayerPanel(); }
    else showErr('Nothing to undo');
  });
  document.getElementById('godredo')?.addEventListener('click', () => {
    const r = redoStroke();
    if (r) { showErr(r.note); refreshColours(1); APP.needGeom(); APP.refreshLayerPanel(); }
    else showErr('Nothing to redo');
  });
  document.getElementById('godbookmark')?.addEventListener('click', () => {
    const b = addBookmark();
    APP.showMoment('Bookmark', b.label, formatAge(b.ageYr));
  });
  APP.bindTimeRibbon();
  document.getElementById('godwatch')?.addEventListener('click', () => {
    APP.S.letItRun = !APP.S.letItRun;
    setLetItRun(APP.S.letItRun);
    document.body.classList.toggle('letitrun', APP.S.letItRun);
    document.getElementById('godwatch')?.setAttribute('aria-pressed', APP.S.letItRun ? 'true' : 'false');
  });
  document.getElementById('godshelf')?.addEventListener('click', () => {
    addToShelf(W, serializeRun);
    if (APP.TABLE.enabled) syncTableFromShelf(APP.TABLE, W);
    APP.showMoment('Shelf', W.worldName || W.rule.name, `${loadShelf().length} worlds saved`);
  });
  document.getElementById('godshare')?.addEventListener('click', () => {
    const id = worldIdOf(W);
    let text = id;
    try {
      const u = new URL(location.href);
      u.searchParams.set('world', id);
      u.searchParams.delete('seed');
      u.searchParams.delete('land');
      text = `${id}\n${u.toString()}`;
    } catch { expected('ORR-EXPECTED-URL', 'no location'); }
    navigator.clipboard?.writeText(text);
    APP.showMoment('World id', 'Copied', id);
  });
  const mask = document.getElementById('brushmask');
  if (mask) {
    mask.onchange = () => { BRUSH.mask = mask.value || null; };
  }
  const snap = document.getElementById('brushsnap');
  if (snap) {
    snap.onchange = () => { BRUSH.snap = snap.value || null; };
  }
  document.getElementById('brushhard')?.addEventListener('input', (e) => {
    BRUSH.hardness = (+e.target.value) / 100;
  });
  const brushSym = document.getElementById('brushsym');
  if (brushSym) {
    brushSym.onchange = () => { BRUSH.symmetry = brushSym.value || null; };
  }
  APP.bindLayerPanel();
  const landOpts = LANDSCAPES.map((l) => `<option value="${l.id}">${l.name}</option>`).join('');
  const landSel = document.getElementById('landshape');
  const genLandSel = document.getElementById('genesisland');
  const landBlurb = document.getElementById('landshapeblurb');
  const syncLandPick = (id, suggestLand = false) => APP.syncLandscapeUi(id, suggestLand);
  if (landSel) {
    landSel.innerHTML = landOpts;
    landSel.value = APP.S.landscape || 'auto';
    syncLandPick(landSel.value);
    landSel.addEventListener('change', () => syncLandPick(landSel.value));
  }
  if (genLandSel) {
    genLandSel.innerHTML = landOpts;
    genLandSel.value = APP.S.landscape || 'auto';
    genLandSel.addEventListener('change', () => syncLandPick(genLandSel.value, true));
  }
  const presetSel = document.getElementById('genesispreset');
  if (presetSel) {
    presetSel.innerHTML = '<option value="">— preset —</option>' +
      PRESETS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
    presetSel.addEventListener('change', () => {
      if (presetSel.value !== 'no-plates') return;
      const plates = document.getElementById('genesisplates');
      if (plates) { plates.value = 1; plates.dispatchEvent(new Event('input')); }
    });
  }
  const bindRange = (id, valId, fmt, on) => {
    const el = document.getElementById(id);
    const lab = document.getElementById(valId);
    if (!el) return;
    const sync = () => { if (lab) lab.textContent = fmt(+el.value); on?.(+el.value); };
    el.addEventListener('input', sync);
    sync();
  };
  bindRange('genesisplates', 'genesisplatesVal', (v) => String(v));
  bindRange('genesiswater', 'genesiswaterVal', (v) => `${(v / 100).toFixed(2)}×`);
  bindRange('genesislandfrac', 'genesislandfracVal', (v) => `${v}%`);
  bindRange('genesisorigindiff', 'genesisorigindiffVal', (v) => `${(+v).toFixed(1)}×`);
  bindRange('origindiff', 'origindiffVal', (v) => {
    W.originDifficulty = +v;
    if (W.rule) W.rule.originDifficulty = +v;
    return `${(+v).toFixed(1)}×`;
  });
  document.getElementById('godcull')?.addEventListener('click', () => {
    let best = null;
    for (const id of W.tree?.living || []) {
      const n = W.tree.byId.get(id);
      if (n && (!best || (n.pop || 0) > (best.pop || 0))) best = n;
    }
    if (!best) { APP.showMoment('Cull', 'Nothing living', 'No lineage to remove.'); return; }
    const r = cullClade(best.id);
    APP.showMoment('Cull', r.name || best.name, r.ok ? `${r.killed || 0} cells cleared` : (r.note || 'failed'));
  });
  document.getElementById('genesisgo')?.addEventListener('click', () => {
    if (!APP.confirmLeaveLand()) return;
    const base = W.rule || RULESETS[0];
    const g = genesisFromPanel(document);
    g.rulesetId = base.id || 'terra';
    if (!g.name) g.name = nameWorld(g.seed, g.landscape);
    const rule = rulesetFromGenesis(g);
    // Genesis Create always plays formation (unless ?skipOrigin=1).
    let forceOrigin = true;
    try {
      if (new URL(location.href).searchParams.get('skipOrigin') === '1') forceOrigin = false;
    } catch { expected('ORR-EXPECTED-URL', 'genesis skipOrigin'); }
    APP.runGenerate(g.seed, rule, {
      forceOrigin,
      afterMeta() {
        APP.syncLandscapeUi(g.landscape);
        applyGenesisToWorld(W, g);
        APP.S.genesis = g;
        const seedEl = document.getElementById('genesisseed');
        if (seedEl) seedEl.value = g.seedLabel || encodeWorldId(g.seed, g.landscape);
        APP.rememberWorldId(worldIdOf(W));
        APP.refreshGenesisReport(g);
        APP.applyOverlayChoice('plates');
        APP.showMoment('Genesis', g.name, APP.genesisSummary(g, W) + (W.originDigest ? ` · ${originDigestSummary(W.originDigest)}` : ''));
      },
    });
  });
  document.getElementById('genesisrand')?.addEventListener('click', () => {
    const g = randomizeGenesis({ habitable: true });
    document.getElementById('genesisname').value = g.name;
    document.getElementById('genesisseed').value = encodeWorldId(g.seed, g.landscape);
    if (genLandSel) genLandSel.value = g.landscape;
    const plates = document.getElementById('genesisplates');
    const water = document.getElementById('genesiswater');
    const landf = document.getElementById('genesislandfrac');
    if (plates) { plates.value = g.nPlates; plates.dispatchEvent(new Event('input')); }
    if (water) { water.value = Math.round(g.waterInventory * 100); water.dispatchEvent(new Event('input')); }
    if (landf) { landf.value = Math.round((g.landFrac ?? g.continentFrac) * 100); landf.dispatchEvent(new Event('input')); }
  });
  document.getElementById('dailyseed')?.addEventListener('click', () => {
    if (!APP.confirmLeaveLand()) return;
    const g = genesisFromPanel(document);
    g.seed = dailySeed();
    g.rulesetId = W.rule?.id || 'terra';
    const rule = rulesetFromGenesis(g);
    APP.runGenerate(g.seed, rule);
    applyGenesisToWorld(W, g);
    APP.S.genesis = g;
    APP.syncLandscapeUi(g.landscape);
    APP.rememberWorldId(worldIdOf(W));
    APP.refreshGenesisReport(g);
    APP.showMoment('Daily world', g.name, APP.genesisSummary(g));
  });
}

function setDockTab(tab, opts = {}) {
  document.querySelectorAll('.dock-tabs button').forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset.tab === tab ? 'true' : 'false');
  });
  document.querySelectorAll('.dock-pane').forEach((p) => {
    p.classList.toggle('on', p.id === `pane-${tab}`);
  });
  const dock = document.getElementById('dock');
  dock?.classList.toggle('lab-mode', tab === 'lab');
  // Phone: open the sheet when browsing tabs; tool pick passes { open:false } so the globe stays free.
  if (isPhone() && opts.open !== false) APP.setPhoneDock(true);
  if (tab === 'lab') refreshLab();
  if (tab === 'climate') refreshClimatePanel({ forceChart: true });
  if (tab === 'rock') refreshPlatesPanel({ forceAll: true });
  if (tab === 'sandbox') {
    const modesOn = document.querySelector('.suite-desk[data-suite-panel="sandbox"][data-desk-panel="modes"].on');
    if (modesOn) APP.refreshWorldModeStrip();
  }
}

function refreshLab() {
  const el = document.getElementById('labstats');
  if (!el) return;
  const gauge = redoxGauge(W);
  const chemMem = speciesMemoryReadout(W);
  const keeling = keelingCurve(W);
  const diver = diversityCurve(W);
  const whit = whitakerPoints(W, 280);
  const spec = transitSpectrum(W);
  const phy = phylogenyView(W);
  const co2s = keeling.slice(-80).map((p) => p.co2ppm);
  const divs = diver.slice(-80).map((p) => p.n);
  const ldg = W.latDiversity;
  const h = (icon, title) => `${iconSVG(icon)}<span>${title}</span>`;
  const card = (cat, icon, title, body, hero = false) =>
    `<div class="lab-card${hero ? ' lab-hero' : ''}" data-lab-cat="${cat}"><h3>${h(icon, title)}</h3>${body}</div>`;

  let sampleCard = '';
  if (APP.S.lastSample?.layers) {
    sampleCard = card('sample', 'core', 'Core sample',
      `${coreStrataSVG(APP.S.lastSample.layers)}
      <div class="lab-meta">cell <b>${APP.S.lastSample.cell}</b> · ${APP.S.lastSample.biome}
      ${APP.S.lastSample.proxies ? ` · δ¹³C <b>${APP.S.lastSample.proxies.d13C.toFixed(1)}</b> · pH <b>${APP.S.lastSample.proxies.pH.toFixed(2)}</b>` : ''}
      </div>`);
  } else if (APP.S.lastSample?.samples) {
    const ppm = APP.S.lastSample.samples.map((s) => s.co2 * 1e6);
    sampleCard = card('sample', 'icecore', 'Ice core',
      `${chartAreaSVG(ppm, { id: 'ice', color: '#9fc0ff', label: ' ppm', digits: 0 })}
      <div class="lab-meta">${APP.S.lastSample.note || ''}</div>`);
  }

  el.innerHTML =
    sampleCard +
    card('tower', 'o2', 'Redox tower',
      `${redoxTowerSVG(gauge, 300, APP.S.highlightGuild)}
      <div class="lab-meta">hover a guild to light it on the globe · high yield at top` +
      (chemMem.length
        ? `<br>chemistry memory · ${chemMem.map((s) =>
            `<b>${s.id}</b> ${s.mean.toFixed(3)}`).join(' · ')}`
        : '') +
      `</div>`, true) +
    card('curves', 'co2', 'Keeling curve',
      `${chartAreaSVG(co2s, { id: 'co2', color: '#e4b86a', label: ' ppm', digits: 0, h: 88, w: 280, axis: true })}
      <div class="lab-meta">atmospheric CO₂ · burial drives the long slope</div>`) +
    card('curves', 'seedGuild', 'Diversity',
      `${diversityStripSVG(phy, { w: 280, h: 56 })}
      ${chartAreaSVG(divs, { id: 'div', color: '#6fd6a4', digits: 0, h: 72, w: 280, axis: true })}
      ${earthOverlaySVG(
        diver.slice(-40).map((p) => ({ t: p.t || p.year || 0, v: (p.n || 0) / Math.max(1, Math.max(...divs, 1)) })),
        EARTH_DIVERSITY,
        { w: 280, h: 48 }
      )}
      <div class="lab-meta">clades <b>${phy.living}</b> living` +
      (W.endemicCount ? ` · endemic <b>${W.endemicCount}</b>` : '') +
      (ldg ? ` · LDG Δ<b>${ldg.gradient}</b>` : '') +
      ` · Earth curve in grey</div>`) +
    card('survey', 'seed', 'Tree',
      `${treeToSvg(layoutTree(W.tree, 280, 140)) || '<div class="lab-meta">No phylogeny yet.</div>'}` +
      `<div class="lab-meta">depth <b>${treeSummary(W.tree).maxDepth || 0}</b> · ${phy.living} living` +
      (W.foodWeb?.links?.length ? ` · ${W.foodWeb.links.length} trophic links` : '') +
      `</div>`) +
    card('survey', 'survey', 'Whittaker space',
      `${whitakerSVG(whit)}
      <div class="lab-meta">${whit.length} of ${NC} cells (~250 km each) in temperature–rainfall space</div>`) +
    card('survey', 'solar', 'Transit spectrum',
      `${spectrumSVG(spec.lines)}
      <div class="lab-meta">${spec.note}</div>`) +
    card('tower', 'autopilot', 'Gaia',
      `<div class="lab-meta">feedback <b>${(W.feedbackGain || 0).toFixed(2)}</b> · Medea <b>${((W.medeaScore || 0) * 100) | 0}</b>` +
      (W.carbon ? ` · Ω <b>${W.carbon.omegaAragonite.toFixed(2)}</b>` : '') +
      ` · mode <b>${W.gaiaMode || '—'}</b>` +
      ` · drive <b>${W.autopilot ? gaiaDriveOf(W).label : 'off'}</b>` +
      (W.gaiaFailed ? ` · <b style="color:#c44">overwhelmed</b>` : '') +
      (W.gaiaObjective ? `<br>aims to <b>${W.gaiaObjective}</b>` : '') +
      (W.gaiaLastAct ? `<br>last: ${W.gaiaLastAct}` : '') +
      (W.mood?.label ? ` · mood <b>${W.mood.label}</b>` : '') +
      `</div>`) +
    card('survey', 'weather', 'Synoptic chart',
      `${synopticChartSVG(W)}
      <div class="lab-meta">${W._windRegime || '—'} · spin reorganises banding · forecast limit ~2 weeks</div>`) +
    card('notes', 'moon', 'Tides & shells',
      `<div class="lab-meta">${(() => {
        const t = tideBudget(W);
        const ice = W.rule?.iceShell ? iceShellBudget(W.rule) : null;
        return `${t.note}` +
          (t.phase ? `<br>phase <b>${t.phase}</b>` : '') +
          (t.highInHours != null ? ` · high in ~<b>${t.highInHours}</b> h` : '') +
          (t.springsInDays != null ? ` · springs in <b>${t.springsInDays}</b> d` : '') +
          (t.meanRange != null ? ` · range <b>${t.meanRange}</b>` : '') +
          (ice ? `<br>ice-shell vents <b>${W._shellVentCount || 0}</b> · ${ice.note}` : '') +
          (W.civPop ? `<br>civ pop ~<b>${W.civPop | 0}</b>` : '');
      })()}</div>`) +
    card('notes', 'fork', 'Forked runs',
      `<div class="lab-meta" id="labRunsHost">Loading runs…</div>`) +
    card('notes', 'notes', 'Model limits',
      `<div class="lab-meta" id="labProvChip">Provenance…</div>
      <div class="lab-meta">Cube-sphere N=<b>${N}</b> (~${cellKm(N)} km/cell). Climate may run on GPGPU.
      O₂ from burial, not raw photosynthesis. Traits ≈11 floats, not genomes.
      <button type="button" id="labLimitsOpen" class="lab-linkbtn">limits summary</button>
      · <a href="../briefs/model-limits.md" target="_blank" rel="noopener">full limits</a>
      · water drift <b>${((W.waterDrift || 0) * 100).toFixed(1)}%</b>
      · save v<b>9</b> · seed <b>${W.seed}</b></div>
      <div id="labLimitsHost"></div>`) +
    card('notes', 'inspect', 'Glossary',
      `<div class="lab-meta">${['GOE', 'redox', 'NPP', 'euxinia', 'LUCA'].map((t) => {
        const d = defineTerm(t);
        return d ? `<div><b>${t}</b> — ${d}</div>` : '';
      }).join('')}
      <div style="margin-top:6px;color:var(--dim)">${READING_LIST.slice(0, 3).map((r) =>
        `${r.author}: <i>${r.title}</i>`).join(' · ')}</div></div>`);

  APP.applyLabFilter();
  wireGuildHover(el);
  const runsHost = el.querySelector('#labRunsHost');
  if (runsHost) {
    import('./sim/run.js').then(({ listRuns, applyRun }) => {
      const runs = listRuns().slice().reverse();
      if (!runs.length) {
        runsHost.innerHTML = 'No forks yet — <b>Fork twin</b> appears on notable receipts (Strike / climate / land), not every brush.';
        return;
      }
      runsHost.innerHTML = runs.slice(0, 8).map((r) =>
        `<div class="lab-runrow">`
        + `<button type="button" class="lab-linkbtn" data-run="${r.id}">${r.label || r.id}</button>`
        + ` <span style="color:var(--dim)">seed ${r.seed}`
        + (r.parentId ? ' · twin' : '')
        + `</span></div>`).join('');
      runsHost.querySelectorAll('[data-run]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const run = runs.find((x) => x.id === btn.getAttribute('data-run'));
          if (!run) return;
          try {
            applyRun(run);
            APP.needGeom();
            refreshColours(1);
            updateHUD();
            APP.showMoment('Loaded twin', run.label, `Seed ${run.seed}`);
            refreshLab();
          } catch (e) {
            APP.showMoment('Load failed', String(e.message || e), '');
          }
        });
      });
    }).catch(() => { runsHost.textContent = 'Run shelf unavailable.'; });
  }
  const limBtn = el.querySelector('#labLimitsOpen');
  const limHost = el.querySelector('#labLimitsHost');
  const chip = el.querySelector('#labProvChip');
  if (chip) {
    import('./sim/limitsSheet.js').then(({ loadLimitsSummary, provenanceChipText }) => {
      loadLimitsSummary().then((s) => {
        chip.textContent = provenanceChipText(s, W);
      }).catch(() => { chip.textContent = 'Provenance: run npm run provenance'; });
    }).catch(() => { expected('ORR-EXPECTED-LAZY', 'limits sheet'); });
  }
  if (limBtn && limHost) {
    limBtn.addEventListener('click', () => openLimitsSheet(limHost, W));
    try {
      if (!sessionStorage.getItem('orrery.limits.seen')) {
        sessionStorage.setItem('orrery.limits.seen', '1');
        openLimitsSheet(limHost, W);
      }
    } catch { expected('ORR-EXPECTED-STORAGE', 'limits.seen'); }
  }
}

function wireGuildHover(el) {
  el.querySelectorAll('[data-guild]').forEach((row) => {
    const id = row.getAttribute('data-guild');
    row.addEventListener('pointerenter', () => {
      APP.S.highlightGuild = id;
      setGuildHighlight(id);
      refreshColours(1);
      // Restyle tower without full lab rebuild
      el.querySelectorAll('[data-guild]').forEach((r) => {
        r.classList.toggle('on', r.getAttribute('data-guild') === id);
      });
    });
    row.addEventListener('pointerleave', () => {
      APP.S.highlightGuild = null;
      setGuildHighlight(null);
      refreshColours(1);
      el.querySelectorAll('[data-guild]').forEach((r) => r.classList.remove('on'));
    });
  });
}


  return { setupReveal, setupClimatePanel, setupPlatesPanel, refreshGuildHint: () => refreshGuildHint(), setupGodPanel, setDockTab, refreshLab, wireGuildHover };
}
