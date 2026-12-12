/** Boot-time wiring for tool desk, dock tabs, view/look controls, and keyboard sheet.
 *  Extracted from vr/main.js (#18). */

import { clamp, showErr } from './math.js';
import { N_ALLOWED, N, cellKm } from './sphere.js';
import { W, generate, chronLog, downloadSave, changeResolution, rerollTerrain } from './world.js';
import { freshSeed } from './sim/rng.js';
import { worldIdOf } from './sim/seedword.js';
import { detectEnding, finaleArtefact, formatFinaleMarkdown } from './sim/finale.js';
import { darkEnabled } from './sim/darkGate.js';
import { expected } from './sim/report.js';
import { refreshColours, remeshPlanet, setGlobeSubd, GLOBE_SUBD_ALLOWED, globeN, globeVertexCount, recommendGlobeSubd, effectiveGlobeSubd } from './render.js';
import { TOOLS, setTool, activeTool, setScarcityMode, SCARCITY, scarcityMeta } from './tools.js';
import { rulesetFromGenesis, applyGenesisToWorld, genesisFromPanel } from './sim/god/genesis.js';
import { cycleGaiaButton, gaiaDriveOf, gaiaModeMeta } from './sim/god/observe.js';
import { loadShelf } from './sim/god/shelf.js';
import { tipForTool } from './sim/god/tips.js';
import { decorateButton, iconSVG } from './sim/god/icons.js';
import { scaleRung, applyScalePreset, eorefById } from './sim/eoref.js';
import { keymapHelpLines } from './sim/keymap.js';
import { exportChronicle } from './chronicle.js';
import { exportPaper } from './sim/instruments.js';
import { toolsUnlocked } from './sim/glossary.js';
import { overlaysForPicker } from './sim/overlay.js';
import { downloadInstrumentPng } from './sim/exportPng.js';
import { syncTableFromShelf } from './sim/orreryTable.js';
import { getGpgpu } from './sim/gpgpu/index.js';
import { updateHUD } from './hud.js';
import { PHONE_MQ, isPhone, syncPhoneUiClass, bindPhoneDockDrag } from './phoneLayout.js';
import { setCalmLights } from './planetPalette.js';

export function wireBootPanels(APP) {
  const TOOL_DESK = {
    land: 'land',
    life: 'life',
    dis: 'strike',
    clim: 'strike',
    evil: 'evil',
  };
  const deskEls = {
    land: document.getElementById('toolsLand'),
    life: document.getElementById('toolsLife'),
    strike: document.getElementById('toolsStrike'),
    evil: document.getElementById('toolsEvil'),
    clim: document.getElementById('toolsClimate'),
    see: document.getElementById('toolsSample'),
  };
  const syncToolPress = () => {
    document.querySelectorAll(APP.TOOL_BTN_SEL)
      .forEach((x) => x.setAttribute('aria-pressed', x.dataset.id === activeTool ? 'true' : 'false'));
    APP.syncToolRail();
  };
  const adoptTool = (t) => {
    setTool(t.id);
    syncToolPress();
    APP.refreshGuildHint();
    const phone = isPhone();
    if (t.group === 'see') {
      // Inspect is also spin-the-globe — don't yank the dock open.
      if (t.id !== 'inspect') {
        APP.setDockTab('lab', { open: !phone });
        APP.setSuiteDesk('lab', 'station');
      }
      if (phone) APP.setPhoneDock(false);
      return;
    }
    // Arm the verb on its desk, then on phone tuck the sheet so the globe is free to tap.
    APP.setDockTab('tools', { open: !phone });
    APP.setSuiteDesk('tools', TOOL_DESK[t.group] || 'land');
    if (phone) APP.setPhoneDock(false);
  };
  TOOLS.forEach((t) => {
    if (t.group === 'evil' && !darkEnabled()) return;
    const b = document.createElement('button');
    decorateButton(b, t.id, t.name);
    b.dataset.id = t.id;
    const tip = tipForTool(t.id);
    const meta = [
      t.key ? `Key ${t.key.toUpperCase()}` : null,
      t.drag ? 'Drag to stroke' : (t.group === 'clim' ? 'Whole planet' : 'Click the planet'),
      t.irreversible ? 'Hold to commit' : null,
      t.cost ? `Listed cost ~${t.cost}` : 'Free',
    ].filter(Boolean).join(' · ');
    if (tip) APP.bindTip(b, tip.title, tip.body, meta);
    else b.title = meta;
    b.onclick = () => {
      if (toolsUnlocked(W)[t.id] === false) return;
      adoptTool(t);
    };
    if (t.id === 'inspect') b.setAttribute('aria-pressed', 'true');
    const host = t.group === 'clim' ? deskEls.clim
      : t.group === 'see' ? deskEls.see
      : deskEls[TOOL_DESK[t.group] || 'land'];
    host?.appendChild(b);
    // Inspect is the default look — also first on Land so it is not buried in Lab.
    if (t.id === 'inspect' && deskEls.land && host !== deskEls.land) {
      const landBtn = b.cloneNode(true);
      landBtn.onclick = b.onclick;
      if (tip) APP.bindTip(landBtn, tip.title, tip.body, meta);
      deskEls.land.prepend(landBtn);
    }
  });

  const viewOverlays = document.getElementById('viewOverlays');
  if (viewOverlays) {
    viewOverlays.innerHTML = overlaysForPicker().map((o) =>
      `<button type="button" data-overlay="${o.id}">${iconSVG(o.icon || 'inspect')}<span class="btn-label">${o.label}</span></button>`
    ).join('');
    viewOverlays.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-overlay]');
      if (!btn) return;
      APP.applyOverlayChoice(btn.dataset.overlay);
    });
    APP.syncViewOverlayButtons('none');
    APP.bindOverlayTips();
  }

  /* Calm lights: remembered; first-run defaults ON (photosensitivity). */
  const CALM_KEY = 'orrery-calm-lights';
  let calmStored = null;
  try { calmStored = localStorage.getItem(CALM_KEY); } catch { expected('ORR-EXPECTED-STORAGE', 'calm-lights read'); }
  APP.S.calmLights = calmStored == null ? true : calmStored === '1';
  setCalmLights(APP.S.calmLights);
  const viewCalm = document.getElementById('viewCalmLights');
  if (viewCalm) {
    viewCalm.setAttribute('aria-pressed', APP.S.calmLights ? 'true' : 'false');
    viewCalm.addEventListener('click', () => {
      APP.S.calmLights = !APP.S.calmLights;
      setCalmLights(APP.S.calmLights);
      viewCalm.setAttribute('aria-pressed', APP.S.calmLights ? 'true' : 'false');
      try { localStorage.setItem(CALM_KEY, APP.S.calmLights ? '1' : '0'); } catch { expected('ORR-EXPECTED-STORAGE', 'calm-lights write'); }
      refreshColours(1);
    });
  }
  const viewOrigin = document.getElementById('viewWatchOrigin');
  if (viewOrigin) {
    viewOrigin.addEventListener('click', () => {
      APP.watchOriginCeremony?.();
    });
  }

  const viewGuides = document.getElementById('viewOrbitGuides');
  if (viewGuides) {
    decorateButton(viewGuides, 'orbitguides', 'Axis guides');
    viewGuides.setAttribute('aria-pressed', APP.S.orbitGuides ? 'true' : 'false');
    viewGuides.addEventListener('click', () => {
      APP.S.orbitGuides = !APP.S.orbitGuides;
      viewGuides.setAttribute('aria-pressed', APP.S.orbitGuides ? 'true' : 'false');
    });
  }
  const viewThought = document.getElementById('viewThought');
  if (viewThought) {
    decorateButton(viewThought, 'viewThought', 'Thought');
    viewThought.setAttribute('aria-pressed', APP.S.thoughtOn ? 'true' : 'false');
    viewThought.addEventListener('click', () => {
      APP.S.thoughtOn = !APP.S.thoughtOn;
      viewThought.setAttribute('aria-pressed', APP.S.thoughtOn ? 'true' : 'false');
      if (!APP.S.thoughtOn) {
        const el = document.getElementById('thought');
        if (el) { el.classList.remove('show'); el.hidden = true; }
      }
    });
  }
  const viewThoughtMind = document.getElementById('viewThoughtMind');
  if (viewThoughtMind) {
    decorateButton(viewThoughtMind, 'viewThoughtMind', 'Local mind');
    viewThoughtMind.addEventListener('click', async () => {
      const mind = await APP.loadThoughtMind();
      mind.onMindStatus(APP.updateThoughtMindHint);
      if (APP.S.thoughtMind && mind.mindStatus().ready) {
        APP.S.thoughtMind = false;
        await mind.unloadMind();
        APP.updateThoughtMindHint(mind.mindStatus());
        return;
      }
      APP.S.thoughtMind = true;
      APP.S.thoughtOn = true;
      document.getElementById('viewThought')?.setAttribute('aria-pressed', 'true');
      APP.updateThoughtMindHint({ status: 'loading', progress: 'Starting…' });
      const ok = await mind.ensureMind();
      APP.S.thoughtMind = ok;
      APP.updateThoughtMindHint(mind.mindStatus());
    });
    // Resume: auto-load only when prepackaged weights are present; CDN needs a click.
    queueMicrotask(async () => {
      try {
        const mind = await APP.loadThoughtMind();
        mind.onMindStatus(APP.updateThoughtMindHint);
        if (mind.mindPrefOn() && (await mind.probeLocalModel())) {
          APP.updateThoughtMindHint({ status: 'loading', progress: 'Loading prepackaged mind…' });
          const ok = await mind.ensureMind();
          APP.S.thoughtMind = ok;
          APP.updateThoughtMindHint(mind.mindStatus());
        } else if (mind.mindPrefOn()) {
          const hint = document.getElementById('viewThoughtMindHint');
          if (hint) {
            hint.textContent = 'Local mind was on — click to restore from browser cache (or prepack with npm run cernunnos:fetch).';
          }
        } else {
          APP.updateThoughtMindHint(mind.mindStatus());
        }
      } catch {
        APP.updateThoughtMindHint({ status: 'off' });
      }
    });
  }
  document.getElementById('viewOpenKey')?.addEventListener('click', () => {
    if (APP.localKeyOpen()) APP.closeLocalKey();
    else APP.openLocalKey();
  });
  {
    const kbdHint = document.getElementById('viewKeysKbd');
    if (kbdHint) {
      kbdHint.innerHTML = keymapHelpLines()
        .map((line) => line.replace(/</g, '&lt;'))
        .join('<br>');
    }
    document.getElementById('kbdSheetClose')?.addEventListener('click', () => {
      closeKbdSheet();
    });
    document.getElementById('kbdSheet')?.addEventListener('click', (ev) => {
      if (ev.target?.id === 'kbdSheet') closeKbdSheet();
    });
  }

  function closeKbdSheet() {
    const sheet = document.getElementById('kbdSheet');
    if (!sheet || sheet.hidden) return;
    sheet.hidden = true;
    APP.restoreOverlayFocus();
  }

  function openKbdSheet() {
    const sheet = document.getElementById('kbdSheet');
    if (!sheet) return;
    sheet.hidden = false;
    const body = sheet.querySelector('.kbd-body');
    if (body) {
      body.innerHTML = keymapHelpLines()
        .map((l) => `<p>${l.replace(/</g, '&lt;')}</p>`)
        .join('');
    }
    APP.enterOverlayFocus(sheet, '#kbdSheetClose');
  }

  // Dock tabs
  document.querySelectorAll('.dock-tabs button').forEach((b) => {
    b.onclick = () => APP.setDockTab(b.dataset.tab);
  });
  document.getElementById('docktoggle')?.addEventListener('click', () => {
    const dock = document.getElementById('dock');
    const btn = document.getElementById('docktoggle');
    if (!dock) return;
    if (isPhone()) {
      APP.setPhoneDock(!dock.classList.contains('is-open'));
      return;
    }
    APP.flashChromeFast(dock);
    dock.classList.toggle('collapsed');
    const open = !dock.classList.contains('collapsed');
    btn?.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn?.setAttribute('aria-pressed', open ? 'true' : 'false');
    APP.syncChromeFabs();
  });
  const toggleDockFromFab = () => {
    const dock = document.getElementById('dock');
    if (!dock) return;
    if (isPhone()) {
      APP.setPhoneDock(!dock.classList.contains('is-open'));
      return;
    }
    APP.flashChromeFast(dock);
    dock.classList.toggle('collapsed');
    const open = !dock.classList.contains('collapsed');
    document.getElementById('docktoggle')?.setAttribute('aria-expanded', open ? 'true' : 'false');
    APP.syncChromeFabs();
  };
  document.getElementById('dockfab')?.addEventListener('click', toggleDockFromFab);
  document.getElementById('dockshrink')?.addEventListener('click', () => {
    if (isPhone()) APP.setPhoneDock(false);
    else {
      const dock = document.getElementById('dock');
      APP.flashChromeFast(dock);
      dock?.classList.add('collapsed');
      document.getElementById('docktoggle')?.setAttribute('aria-expanded', 'false');
      APP.syncChromeFabs();
    }
  });
  bindPhoneDockDrag(document.getElementById('dockSheetBar'), {
    onDismiss: () => APP.setPhoneDock(false),
  });
  document.getElementById('dockscrim')?.addEventListener('click', () => {
    if (isPhone()) APP.setPhoneDock(false);
  });
  document.getElementById('toolrailArm')?.addEventListener('click', () => {
    const tool = TOOLS.find((t) => t.id === activeTool);
    const desk = tool?.group === 'see' ? null : (TOOL_DESK[tool?.group] || 'land');
    if (tool?.group === 'see' && tool.id !== 'inspect') {
      APP.setDockTab('lab');
      APP.setSuiteDesk('lab', 'station');
    } else {
      APP.setDockTab('tools');
      APP.setSuiteDesk('tools', desk || 'land');
    }
    if (isPhone()) APP.setPhoneDock(true);
  });
  document.getElementById('toolrailClear')?.addEventListener('click', () => {
    const inspect = TOOLS.find((t) => t.id === 'inspect');
    if (inspect) adoptTool(inspect);
    else {
      setTool('inspect');
      syncToolPress();
      if (isPhone()) APP.setPhoneDock(false);
    }
  });
  if (typeof matchMedia === 'function') {
    const phoneQ = matchMedia(PHONE_MQ);
    const onPhone = (e) => {
      syncPhoneUiClass();
      const dock = document.getElementById('dock');
      const btn = document.getElementById('docktoggle');
      if (!dock) return;
    if (phoneQ.matches) {
      dock.classList.remove('collapsed');
      APP.setPhoneDock(false);
      } else {
        document.getElementById('dockscrim')?.classList.remove('on');
        document.getElementById('ui')?.classList.remove('phone-dock-open');
        dock.classList.remove('is-open');
        btn?.setAttribute('aria-expanded', dock.classList.contains('collapsed') ? 'false' : 'true');
        APP.syncChromeFabs();
      }
      APP.syncToolRail();
    };
    phoneQ.addEventListener('change', onPhone);
    syncPhoneUiClass();
    if (phoneQ.matches) APP.setPhoneDock(false);
    else APP.syncChromeFabs();
  }
  APP.syncToolRail();
  APP.syncChromeFabs();

  document.getElementById('newseed').onclick = () => {
    if (!APP.confirmLeaveLand()) return;
    const g = genesisFromPanel(document);
    g.seed = freshSeed();
    g.rulesetId = W.rule?.id || 'terra';
    const rule = rulesetFromGenesis(g);
    APP.runGenerate(g.seed, rule);
    applyGenesisToWorld(W, g);
    APP.S.genesis = g;
    APP.syncLandscapeUi(g.landscape);
    APP.rememberWorldId(worldIdOf(W));
    APP.refreshGenesisReport(g);
    APP.showMoment('Reseed', g.name, APP.genesisSummary(g));
  };
  document.getElementById('budget').onclick = () => {
    const modes = [SCARCITY.free, SCARCITY.observe, SCARCITY.budgeted];
    const cur = W.scarcityMode || (W.budgetMode ? SCARCITY.budgeted : SCARCITY.free);
    const next = modes[(modes.indexOf(cur) + 1) % modes.length];
    setScarcityMode(next);
    const meta = scarcityMeta(next);
    APP.refreshWorldModeStrip();
    updateHUD();
    APP.showMoment('Your power', meta.label, meta.blurb);
  };
  document.getElementById('autopilot').onclick = () => {
    cycleGaiaButton(W);
    const meta = gaiaModeMeta(W);
    chronLog(W.year, 'gaia', 0, 1,
      W.autopilot ? `Gaia ${meta.label} ON — ${gaiaDriveOf(W).aim}` : 'Gaia autopilot OFF');
    APP.refreshWorldModeStrip();
    updateHUD();
    APP.showMoment('Planet autopilot', meta.label, meta.blurb);
  };
  document.getElementById('simN')?.addEventListener('change', (e) => {
    const n = parseInt(e.target.value, 10);
    if (!N_ALLOWED.includes(n)) return;
    try {
      changeResolution(n);
      const rec = recommendGlobeSubd(n);
      const subdEl = document.getElementById('globeSubd');
      if (rec < parseInt(subdEl?.value || '2', 10)) {
        subdEl.value = String(rec);
        setGlobeSubd(rec);
      }
      remeshPlanet();
      const eng = getGpgpu();
      if (eng?.ok) {
        eng.destroySlot('primary');
        eng.createSlot('primary', { N: n });
      }
      APP.runGenerate(W.seed, W.rule);
      const eff = effectiveGlobeSubd(n);
      const quads = (6 * globeN() * globeN()).toLocaleString();
      const cap = eff < parseInt(subdEl?.value || '2', 10) ? ` · mesh capped at ${eff}×` : '';
      const pace = n >= 384 ? ' · ticks will drop to hold the frame' : n >= 256 ? ' · heavy CPU' : '';
      APP.showMoment('Resolution', `N=${n}`, `~${cellKm(n)} km/cell · ${(6 * n * n).toLocaleString()} cells · ${quads} quads${cap}${pace}`);
    } catch (err) {
      showErr(String(err.message || err));
    }
  });
  document.getElementById('globeSubd')?.addEventListener('change', (e) => {
    const s = parseInt(e.target.value, 10);
    if (!GLOBE_SUBD_ALLOWED.includes(s)) return;
    try {
      setGlobeSubd(s);
      remeshPlanet();
      const eff = effectiveGlobeSubd();
      const quads = (6 * globeN() * globeN()).toLocaleString();
      const cap = eff < s ? ` (capped to ${eff}×)` : '';
      APP.showMoment('Globe mesh', `${s}×${cap}`, `${globeVertexCount().toLocaleString()} verts · ${quads} quads`);
    } catch (err) {
      showErr(String(err.message || err));
    }
  });
  document.getElementById('orreryTable')?.addEventListener('click', () => {
    APP.TABLE.enabled = !APP.TABLE.enabled;
    document.getElementById('orreryTable').setAttribute('aria-pressed', APP.TABLE.enabled ? 'true' : 'false');
    if (APP.TABLE.enabled) syncTableFromShelf(APP.TABLE, W);
    APP.showMoment('Orrery table', APP.TABLE.enabled ? 'On' : 'Off',
      APP.TABLE.enabled ? `${APP.TABLE.slots.length} worlds · click to load` : '');
  });
  document.getElementById('export').onclick = () => {
    const text = exportChronicle(W.chron, W.rule.name, W);
    const blob = new Blob([text], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `orrery-${W.rule.id}-${W.seed}.md`;
    a.click();
  };
  document.getElementById('labRefresh')?.addEventListener('click', APP.refreshLab);
  document.getElementById('labPaper')?.addEventListener('click', () => {
    const text = exportPaper(W, W.chron);
    const blob = new Blob([text], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `orrery-paper-${W.rule.id}-${W.seed}.md`;
    a.click();
  });
  document.getElementById('labSave')?.addEventListener('click', () => downloadSave());
  document.getElementById('labFinale')?.addEventListener('click', () => {
    const art = finaleArtefact(W, detectEnding(W) || undefined);
    const md = formatFinaleMarkdown(art);
    const blob = new Blob([md], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `orrery-finale-${W.seed}.md`;
    a.click();
    APP.showMoment(art.ending.title, art.worldName, art.ageLabel);
  });
  document.getElementById('labPng')?.addEventListener('click', async () => {
    const svg = document.querySelector('#labstats svg');
    if (!svg) return;
    try {
      await downloadInstrumentPng(svg, `orrery-lab-${W.seed}.png`, `${W.rule?.name || 'world'} · ${W.seed}`);
    } catch (e) {
      showErr(String(e.message || e));
    }
  });
  document.getElementById('labDual')?.addEventListener('click', () => {
    const status = document.getElementById('status');
    try {
      const worker = new Worker(new URL('./sim/worker.js', import.meta.url), { type: 'module' });
      const seed = W.seed;
      const ruleId = W.rule?.id || 'terra';
      worker.onmessage = (ev) => {
        const msg = ev.data || {};
        if (msg.type === 'ready') {
          worker.postMessage({ type: 'generate', seed, ruleId, deepTime: !!W.rule?.deepTime });
          return;
        }
        if (msg.type === 'generated') {
          worker.postMessage({ type: 'tick', ticks: 24 });
          return;
        }
        if (msg.type === 'tickDone') {
          const localHint = ((W.meanTemp * 1e6 + W.meanLife * 1e3) | 0);
          if (status) {
            status.textContent = `Dual-run worker hash ${msg.hashHint} · main ~${localHint} · age ${msg.ageYr?.toFixed?.(0) ?? msg.ageYr}`;
          }
          worker.terminate();
        }
        if (msg.type === 'error') {
          showErr(msg.message);
          worker.terminate();
        }
      };
      worker.postMessage({ type: 'init' });
      if (status) status.textContent = 'Dual-run worker starting…';
    } catch (e) {
      showErr('Worker unavailable: ' + (e.message || e));
    }
  });
  document.getElementById('labDiag')?.addEventListener('click', async () => {
    const { diagnosticsText, SESSION_ID } = await import('./sim/report.js');
    const { loadShelf } = await import('./sim/god/shelf.js');
    // Warm the timing ring so the paste includes subsystem means (E2).
    W._profileTicks = true;
    const shelf = loadShelf();
    const shelfLine = shelf.length
      ? shelf.slice(0, 8).map((e) => `${e.label || e.ruleId || '?'}@${e.seed ?? ''}`).join('; ')
      : '(empty)';
    const ms = W._ms;
    const msLine = ms
      ? Object.entries(ms)
        .sort((a, b) => b[1].mean - a[1].mean)
        .slice(0, 8)
        .map(([k, v]) => `${k}:${v.mean.toFixed(2)}`)
        .join(' ')
      : '—';
    const text = diagnosticsText({
      session: SESSION_ID,
      seed: W.seed,
      rule: W.rule?.id,
      n: W._simN || '—',
      worldId: W.worldId || '—',
      climate: W._gpgpu && !W._gpgpuOff ? 'gpgpu' : 'cpu',
      gpgpuMs: W._gpgpuMs ?? '—',
      ageYr: W.ageYr,
      tick: W._tickIndex | 0,
      droppedTicks: W._droppedTicks || 0,
      dropReason: W._dropReason || '—',
      msFrame: W._msFrame != null ? W._msFrame.toFixed(2) : '—',
      msSim: W._msSim != null ? Number(W._msSim).toFixed(2) : '—',
      msColour: W._msColour != null ? Number(W._msColour).toFixed(2) : '—',
      msRender: W._msRender != null ? Number(W._msRender).toFixed(2) : '—',
      canvasMpx: W._canvasMpx ?? '—',
      dpr: W._dpr ?? '—',
      calm: APP.S.calmLights ? 'on' : 'off',
      profile: msLine,
      dark: darkEnabled() ? 'on' : 'off',
      shelf: `${shelf.length} · ${shelfLine}`,
    });
    try {
      await navigator.clipboard?.writeText(text);
      showErr(
        (W._droppedTicks
          ? `Diagnostics copied · ${W._droppedTicks} dropped ticks`
          : 'Diagnostics copied'),
      );
    } catch {
      showErr('Diagnostics ready — clipboard blocked');
      console.info(text);
    }
  });
  const opacityEl = document.getElementById('opacity');
  const opacityVal = document.getElementById('opacityVal');
  const xrayEl = document.getElementById('xray');
  const xrayAmt = document.getElementById('xrayAmt');
  const xrayVal = document.getElementById('xrayVal');
  const xrayRow = document.getElementById('xrayRow');
  const gridEl = document.getElementById('grid');
  const gridVal = document.getElementById('gridVal');
  const syncView = () => {
    APP.S.opacity = clamp((+opacityEl.value) / 100, 0.15, 1);
    opacityVal.textContent = `${opacityEl.value}%`;
    const on = xrayEl.checked;
    xrayRow.style.opacity = on ? '1' : '0.45';
    xrayRow.style.pointerEvents = on ? 'auto' : 'none';
    // Checkbox alone does nothing at Cut 0 — bump to a visible cutaway when enabling
    if (on && +xrayAmt.value < 5) {
      xrayAmt.value = '45';
    }
    APP.S.xray = on ? clamp((+xrayAmt.value) / 100, 0, 0.85) : 0;
    xrayVal.textContent = `${xrayAmt.value}%`;
    APP.S.grid = clamp((+gridEl.value) / 100, 0, 1);
    gridVal.textContent = APP.S.grid < 0.01 ? 'off' : `${gridEl.value}%`;
  };
  opacityEl.addEventListener('input', syncView);
  xrayEl.addEventListener('change', () => {
    if (xrayEl.checked && +xrayAmt.value < 5) xrayAmt.value = '45';
    syncView();
  });
  xrayAmt.addEventListener('input', syncView);
  gridEl.addEventListener('input', syncView);
  document.getElementById('viewClear')?.addEventListener('click', () => {
    opacityEl.value = '100';
    gridEl.value = '0';
    syncView();
  });
  document.getElementById('viewGhost')?.addEventListener('click', () => {
    opacityEl.value = '40';
    syncView();
  });
  const applyViewScale = (id) => {
    const p = applyScalePreset(APP.S, id);
    if (!p) return;
    if (id === 'iss') APP.S.localRadius = Math.max(APP.S.localRadius, 12);
    document.querySelectorAll('#viewScale [data-scale]').forEach((b) => {
      b.setAttribute('aria-pressed', b.dataset.scale === id ? 'true' : 'false');
    });
    const rung = document.getElementById('scalerung');
    if (rung) rung.textContent = scaleRung(APP.S.camDist, W.noSurface);
  };
  document.getElementById('viewScale')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-scale]');
    if (b) applyViewScale(b.dataset.scale);
  });
  const showEoref = (id) => {
    const ref = eorefById(id);
    const box = document.getElementById('eoref');
    const img = document.getElementById('eorefImg');
    const cap = document.getElementById('eorefCap');
    if (!box || !img) return;
    img.src = ref.url;
    img.alt = `${ref.label} — ${ref.credit}`;
    if (cap) cap.textContent = `${ref.label} · ${ref.credit}. ${ref.note}`;
    box.classList.add('on');
    if (ref.preset) applyViewScale(ref.preset);
  };
  const hideEoref = () => {
    const box = document.getElementById('eoref');
    if (!box) return;
    box.classList.remove('on');
  };
  document.getElementById('viewEoref')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-eoref]');
    if (b) showEoref(b.dataset.eoref);
  });
  document.getElementById('eorefHide')?.addEventListener('click', hideEoref);
  document.getElementById('eorefClose')?.addEventListener('click', hideEoref);
  const syncLook = () => {
    document.getElementById('lookPhoto')?.setAttribute('aria-pressed', APP.S.lookMode === 'photo' ? 'true' : 'false');
    document.getElementById('lookDiagram')?.setAttribute('aria-pressed', APP.S.lookMode === 'diagram' ? 'true' : 'false');
    document.getElementById('cloudFree')?.setAttribute('aria-pressed', APP.S.cloudFree ? 'true' : 'false');
  };
  document.getElementById('lookPhoto')?.addEventListener('click', () => { APP.S.lookMode = 'photo'; syncLook(); });
  document.getElementById('lookDiagram')?.addEventListener('click', () => { APP.S.lookMode = 'diagram'; syncLook(); });
  document.getElementById('cloudFree')?.addEventListener('click', () => { APP.S.cloudFree = !APP.S.cloudFree; syncLook(); });
  syncLook();
  const canvasBtn = document.getElementById('canvasmode');
  const syncCanvas = () => {
    W._canvasMode = !!APP.S.canvasMode;
    canvasBtn?.setAttribute('aria-pressed', APP.S.canvasMode ? 'true' : 'false');
  };
  canvasBtn?.addEventListener('click', () => {
    APP.S.canvasMode = !APP.S.canvasMode;
    syncCanvas();
    if (APP.S.canvasMode) {
      APP.applyOverlayChoice('crust');
      setTool('raise');
      APP.setSuiteDesk('tools', 'land');
      document.querySelectorAll(APP.TOOL_BTN_SEL).forEach((x) => {
        x.setAttribute('aria-pressed', x.dataset.id === 'raise' ? 'true' : 'false');
      });
      APP.syncToolRail();
      APP.S.localExpanded = true;
      syncLocalLayout?.();
      showErr('Canvas: cube net on the map. Left-drag to paint. Plates frozen.');
    } else {
      showErr('Canvas off — geology ticks again.');
    }
  });
  document.getElementById('rerolland')?.addEventListener('click', () => {
    if (W.rule) W.rule.landscape = APP.S.landscape || 'auto';
    const r = rerollTerrain();
    if (r?.ok) {
      refreshColours(1);
      APP.needGeom();
      const rep = r.report;
      showErr(rep
        ? `New continents · ${rep.count} landmasses · ${(rep.landFrac * 100).toFixed(0)}% land`
        : 'Same climate, new continents.');
      APP.rememberWorldId(worldIdOf(W));
      updateHUD();
      APP.refreshLayerPanel();
    } else showErr(r?.note || 'Could not reroll land');
  });
  document.getElementById('landpickbtn')?.addEventListener('click', () => APP.openLandPicker({ pause: true }));
  document.getElementById('landpickclose')?.addEventListener('click', () => {
    if (APP._landPickDone) APP.finishLandPicker();
    else APP.closeLandPicker();
  });
  document.getElementById('landpickcontinue')?.addEventListener('click', () => APP.finishLandPicker());
  document.getElementById('tourbtn')?.addEventListener('click', APP.onTourButton);
  document.getElementById('localkeybtn')?.addEventListener('click', () => {
    if (APP.localKeyOpen()) APP.closeLocalKey();
    else APP.openLocalKey();
  });
  document.getElementById('localkeyclose')?.addEventListener('click', () => APP.closeLocalKey());
  syncView();


  return { adoptTool, closeKbdSheet, openKbdSheet };
}
