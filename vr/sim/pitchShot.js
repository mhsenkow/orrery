// @provenance look
/** Deterministic camera + world presets for headless visual capture (?pitch=...).
 *  Covers both marketing shots (hud/currents/local/worlds) and the 8 visual-ledger
 *  planetary regression views (earth-orbit, terminator, weather, local, venus, mars,
 *  europa, daisyworld). */

export const VISUAL_VIEWS = Object.freeze([
  { id: 'earth-orbit', pitch: 'hud', query: 'demo=1&skipOrigin=1&seed=20260808&land=auto' },
  { id: 'earth-terminator', pitch: 'terminator', query: 'demo=1&skipOrigin=1&seed=20260808&land=auto' },
  { id: 'earth-weather', pitch: 'currents', query: 'demo=1&skipOrigin=1&seed=20260808&land=auto' },
  { id: 'earth-localview', pitch: 'local', query: 'demo=1&skipOrigin=1&seed=20260808&land=auto' },
  { id: 'venus-orbit', pitch: 'venus', query: 'demo=1&skipOrigin=1&seed=42' },
  { id: 'mars-orbit', pitch: 'mars', query: 'demo=1&skipOrigin=1&seed=42' },
  { id: 'europa-orbit', pitch: 'europa', query: 'demo=1&skipOrigin=1&seed=42' },
  { id: 'daisyworld-orbit', pitch: 'daisy', query: 'demo=1&skipOrigin=1&seed=42' },
]);

export async function runPitchShot(id, ctx) {
  const {
    S, RULESETS, LOCAL_SIZE_M, setPaused, closeLandPicker, closeDoor,
    refreshColours, applyScalePreset, setDockTab, setSuiteDesk, showMoment,
    momentRGB, applyOverlayChoice, pinLocal, findCoastalCell, syncLocalLayout,
    fillCat, logCatalogueValidation, renderCatalogue, enterOverlayFocus,
    updateHUD, holdMoment, findCatalogueByName, loadCatalogueItem, setRuleset,
  } = ctx;

  S.pitchShot = true;
  holdMoment(true);
  setPaused(true);
  /* Capture stability: Calm lights + fixed exposure so ledger / pitch frames
     do not inherit operator-toggled glare or weather-streak strobe. */
  S.calmLights = true;
  S.exposure = 1.05;
  S.exposureTarget = 1.05;
  closeLandPicker();
  closeDoor();
  document.getElementById('catpanel')?.classList.remove('open');
  document.getElementById('catbtn')?.setAttribute('aria-pressed', 'false');
  document.getElementById('dock')?.classList.remove('collapsed');
  document.getElementById('reveal')?.setAttribute('hidden', '');
  S.localGlobe = 'rim';

  const catName = id === 'venus' ? 'Venus' : id === 'mars' ? 'Mars' : id === 'europa' ? 'Europa' : null;
  if (catName) {
    await fillCat();
    const item = findCatalogueByName(catName);
    if (item) await loadCatalogueItem(item);
    setPaused(true);
    applyScalePreset(S, 'hold');
    setDockTab('tools');
    setSuiteDesk('tools', 'land');
    applyOverlayChoice('none');
    S.localExpanded = false;
    S.sunAng = 0.65;
  } else if (id === 'daisy') {
    const idx = RULESETS.findIndex((r) => r.daisyworld);
    if (idx >= 0) setRuleset(idx);
    setPaused(true);
    applyScalePreset(S, 'hold');
    setDockTab('tools');
    setSuiteDesk('tools', 'land');
    applyOverlayChoice('none');
    S.localExpanded = false;
    S.sunAng = 0.65;
  } else if (id === 'hud') {
    applyScalePreset(S, 'hold');
    setDockTab('tools');
    setSuiteDesk('tools', 'land');
    showMoment('First occurrence', 'First free oxygen', 'present', momentRGB('firstOxygen'));
  } else if (id === 'terminator') {
    applyScalePreset(S, 'hold');
    setDockTab('tools');
    setSuiteDesk('tools', 'land');
    applyOverlayChoice('none');
    S.localExpanded = false;
    S.sunAng = 1.65;
  } else if (id === 'currents') {
    applyScalePreset(S, 'hold');
    setDockTab('view');
    setSuiteDesk('view', 'layers');
    applyOverlayChoice('current');
    S.localExpanded = false;
    S.localSize = LOCAL_SIZE_M;
    pinLocal(findCoastalCell());
    syncLocalLayout();
  } else if (id === 'local') {
    applyScalePreset(S, 'hold');
    setDockTab('tools');
    setSuiteDesk('tools', 'land');
    applyOverlayChoice('none');
    S.localExpanded = true;
    S.localSize = LOCAL_SIZE_M;
    pinLocal(findCoastalCell());
    syncLocalLayout();
  } else if (id === 'worlds') {
    applyScalePreset(S, 'hold');
    setDockTab('tools');
    setSuiteDesk('tools', 'land');
    applyOverlayChoice('none');
    await fillCat();
    logCatalogueValidation();
    document.getElementById('catpanel')?.classList.add('open');
    document.getElementById('catbtn')?.setAttribute('aria-pressed', 'true');
    await renderCatalogue();
    enterOverlayFocus(document.getElementById('catpanel'), '#catclose');
  }

  updateHUD();
  refreshColours(1);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    globalThis.__orreryPitchReady = true;
  }));
}
