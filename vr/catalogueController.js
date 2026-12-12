/** Worlds catalogue drawer, ruleset picker, and exoplanet CSV import.
 *  Extracted from vr/main.js (#18). */

import { mergeRunRule } from './sim/ruleMode.js';
import { W, RULESETS } from './world.js';
import { parseWorldCsv } from './sim/exophysics.js';
import { makeWorldRecord, applyRecordToRule } from './sim/worldRecord.js';

export function createCatalogueController(APP) {
function setRuleset(i) {
  const r = RULESETS[i];
  if (!r) return;
  APP.S.catalogueId = null;
  clearCatalogueSelection();
  /* A ruleset that declares its own clock owns it. Carrying the previous
     world's deepTime / startAgeGa into Earth Thrive turned the demo Earth into a
     lifeless deep-time run, because the Holocene biosphere is only seeded on the
     modern path. */
  const ownsClock = !!r.thrive || r.startAgeGa != null;
  APP.runGenerate(W.seed, ownsClock
    ? mergeRunRule(r)
    : mergeRunRule(r, { deepTime: W.rule?.deepTime, startAgeGa: W.rule?.startAgeGa }));
}

function clearCatalogueSelection() {
  const list = document.getElementById('catlist');
  if (!list) return;
  [...list.querySelectorAll('.cat-item')].forEach((b) => b.setAttribute('aria-pressed', 'false'));
}

async function loadCatalogueItem(item) {
  if (!item || item.k !== 'BODY') return;
  await APP.fillCat();
  const r = APP.getCat().rulesetFromCatalogue(item);
  if (!r) return;
  APP.S.catalogueId = item.id;
  const list = document.getElementById('catlist');
  if (list) {
    [...list.querySelectorAll('.cat-item')].forEach((b) =>
      b.setAttribute('aria-pressed', b.dataset.id === String(item.id) ? 'true' : 'false'));
  }
  const detail = document.getElementById('catdetail');
  if (detail) {
    const wr = r.worldRecord;
    let params = '';
    if (wr) {
      const bits = [
        wr.radius?.v != null ? `${Number(wr.radius.v.toPrecision(3))} R⊕` : null,
        wr.mass?.v != null ? `${Number(wr.mass.v.toPrecision(3))} ${wr.massProv === 'Msini' ? 'M⊕ sin i' : 'M⊕'}` : null,
        wr.S?.v != null ? `APP.S=${Number(wr.S.v.toPrecision(3))}` : null,
        wr.teq?.v != null ? `T<sub>eq</sub> ${wr.teq.v | 0} K` : null,
        wr.press?.v != null ? `${wr.press.v} bar` : null,
        wr.tidallyLocked ? 'locked' : null,
        wr.contested ? '⚠ contested' : null,
      ].filter(Boolean);
      params = `<br><span style="color:#c8b56f">${bits.join(' · ')}</span>`
        + (wr.assumptions?.length ? `<br><span style="color:#6f7c93">assumed: ${wr.assumptions.join(', ')}</span>` : '');
    }
    detail.classList.add('show');
    detail.innerHTML =
      `<b>${item.b || item.t}</b> · playable now<br>${item.d}${params}` +
      (item.p?.length ? `<br><span style="color:#7f8ca6">deeper physics needs ${item.p.map((p) => `<code>${p}</code>`).join(' ')}</span>` : '');
  }
  APP.runGenerate(W.seed, mergeRunRule(r, {
    deepTime: r.earthLike ? W.rule?.deepTime : false,
    startAgeGa: r.earthLike ? W.rule?.startAgeGa : undefined,
  }));
}

async function stepCatalogueWorld(dir) {
  await APP.fillCat();
  const next = APP.getCat().adjacentCatalogueWorld(APP.S.catalogueId ?? APP.getCat().CATALOGUE_WORLDS[0]?.id, dir);
  if (next) await loadCatalogueItem(next);
}

async function renderCatalogue() {
  const list = document.getElementById('catlist');
  const meta = document.getElementById('catmeta');
  if (!list) return;
  const q = (APP.S.catQuery || '').trim().toLowerCase();
  const cat = APP.S.catFilter || 'all';
  const kind = APP.S.catKind || 'TYPE';
  list.innerHTML = '';

  const match = (hay) => !q || hay.toLowerCase().includes(q);

  if (kind === 'TYPE') {
    RULESETS.forEach((r, i) => {
      if (!match(`${r.name} ${r.blurb} ${r.id}`)) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-item BODY';
      b.dataset.rule = r.id;
      b.setAttribute('aria-pressed', !APP.S.catalogueId && W.rule?.id === r.id ? 'true' : 'false');
      b.innerHTML =
        `<span class="cid">${r.id}</span>` +
        `<span class="ct">${r.name}</span>` +
        `<span class="cm">Type · synthetic · play</span>`;
      b.title = r.blurb;
      b.onclick = () => setRuleset(i);
      list.appendChild(b);
    });
  }

  if (kind === 'BODY') {
    if (!APP.getCat()) await APP.fillCat();
    const items = APP.getCat().CATALOGUE.filter((x) => {
      if (x.k !== 'BODY') return false;
      if (cat !== 'all' && x.c !== cat) return false;
      if (!q) return true;
      const hay = `${x.t} ${x.d} ${x.b} ${x.s} ${(x.p || []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
    const sort = APP.S.catSort || 'id';
    if (sort !== 'id') {
      items.sort((a, b) => {
        const ra = a.k === 'BODY' ? APP.getCat().recordForCatalogueItem(a) : null;
        const rb = b.k === 'BODY' ? APP.getCat().recordForCatalogueItem(b) : null;
        if (sort === 'dist') return (ra?.distPc?.v ?? 9e9) - (rb?.distPc?.v ?? 9e9);
        if (sort === 'obs') return (rb?.observability?.v ?? 0) - (ra?.observability?.v ?? 0);
        if (sort === 'known') {
          const ka = ra ? (ra.gaps?.length || 0) + (ra.assumptions?.length || 0) : 99;
          const kb = rb ? (rb.gaps?.length || 0) + (rb.assumptions?.length || 0) : 99;
          return ka - kb;
        }
        return 0;
      });
    }
    for (const x of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `cat-item ${x.k}`;
      b.dataset.id = String(x.id);
      b.setAttribute('aria-pressed', APP.S.catalogueId === x.id ? 'true' : 'false');
      const label = x.b || x.t;
      b.innerHTML =
        `<span class="cid">${x.id}</span>` +
        `<span class="ct">${label}</span>` +
        `<span class="cm">${APP.getCat().CATALOGUE_KIND[x.k]} · ${x.e} · i${x.i}` +
        (x.k === 'BODY' ? ' · play' : '') + `</span>`;
      b.title = x.d;
      b.onclick = () => { void loadCatalogueItem(x); };
      list.appendChild(b);
    }
    if (meta) {
      const worlds = items.length;
      meta.textContent = `${list.children.length} shown · ${worlds} on this shelf · ${APP.getCat().CATALOGUE_WORLDS.length} bodies`;
    }
    return;
  }

  if (meta) meta.textContent = `${list.children.length} planet types · Earth is the calibration world`;
}

function setupCatalogue() {
  const panel = document.getElementById('catpanel');
  const btn = document.getElementById('catbtn');
  const close = document.getElementById('catclose');
  const cats = document.getElementById('catcats');
  const kinds = document.getElementById('catkinds');
  const tools = document.getElementById('cattools');
  const q = document.getElementById('catq');
  if (!panel || !btn || !cats) return;
  const showBodyFilters = (on) => {
    cats.hidden = !on;
    if (tools) tools.hidden = !on;
  };

  let shelvesBuilt = false;
  const BODY_CAT_LABEL = {
    sol: 'Solar Sys', moons: 'Moons', temperate: 'Temperate', furnace: 'Furnace',
    giant: 'Giants', arch: 'Systems', dark: 'Dark',
  };

  const addCat = (id, label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.id = id;
    b.setAttribute('aria-pressed', APP.S.catFilter === id ? 'true' : 'false');
    b.onclick = () => {
      APP.S.catFilter = id;
      [...cats.children].forEach((x) =>
        x.setAttribute('aria-pressed', x.dataset.id === id ? 'true' : 'false'));
      void renderCatalogue();
    };
    cats.appendChild(b);
  };

  const buildShelves = () => {
    if (shelvesBuilt || !APP.getCat()) return;
    shelvesBuilt = true;
    for (const c of APP.getCat().CATALOGUE_CATS) {
      if (!APP.getCat().CATALOGUE.some((x) => x.c === c.id && x.k === 'BODY')) continue;
      addCat(c.id, BODY_CAT_LABEL[c.id] || c.id);
    }
  };

  const openWithCatalogue = async () => {
    await APP.fillCat();
    buildShelves();
    APP.logCatalogueValidation();
    await renderCatalogue();
  };

  const toggle = async (open) => {
    const on = open ?? !panel.classList.contains('open');
    if (on === panel.classList.contains('open')) return;
    if (on) await openWithCatalogue();
    panel.classList.toggle('open', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (on) APP.enterOverlayFocus(panel, '#catclose');
    else APP.restoreOverlayFocus();
  };
  btn.onclick = () => { void toggle(); };
  document.getElementById('worldchip')?.addEventListener('click', () => { void toggle(true); });
  if (close) close.onclick = () => { void toggle(false); };
  document.getElementById('catprev')?.addEventListener('click', () => { void stepCatalogueWorld(-1); });
  document.getElementById('catnext')?.addEventListener('click', () => { void stepCatalogueWorld(1); });

  if (kinds) {
    kinds.innerHTML = '';
    for (const [id, label] of [['TYPE', 'Types'], ['BODY', 'Bodies']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.id = id;
      b.setAttribute('aria-pressed', APP.S.catKind === id ? 'true' : 'false');
      b.onclick = async () => {
        APP.S.catKind = id;
        [...kinds.children].forEach((x) =>
          x.setAttribute('aria-pressed', x.dataset.id === id ? 'true' : 'false'));
        showBodyFilters(id === 'BODY');
        if (id === 'BODY') {
          await APP.fillCat();
          buildShelves();
          APP.logCatalogueValidation();
        }
        await renderCatalogue();
      };
      kinds.appendChild(b);
    }
  }
  showBodyFilters(APP.S.catKind === 'BODY');

  addCat('all', 'All shelves');
  q?.addEventListener('input', () => {
    APP.S.catQuery = q.value;
    void renderCatalogue();
  });
  document.getElementById('catsort')?.addEventListener('change', (e) => {
    APP.S.catSort = e.target.value;
    void renderCatalogue();
  });
  document.getElementById('catcsv')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const rows = parseWorldCsv(text);
    if (!rows.length) return;
    const seed = rows[0];
    const rec = makeWorldRecord(seed);
    const terra = RULESETS.find((r) => r.id === 'terra') || RULESETS[0];
    const rule = { ...terra, gases: { ...terra.gases }, atmo: terra.atmo?.slice?.(), sky: terra.sky?.slice?.() };
    applyRecordToRule(rule, rec);
    rule.name = rec.name;
    rule.blurb = `Player table · ${rows.length} row(s)`;
    APP.runGenerate(W.seed, rule);
  });
  // TYPE shelf only — BODY shelves wait for first open / kind switch (K17).
  void renderCatalogue();
}


  return { setRuleset, clearCatalogueSelection, loadCatalogueItem, stepCatalogueWorld, renderCatalogue, setupCatalogue };
}
