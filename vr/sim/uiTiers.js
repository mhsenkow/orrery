// @provenance look
/** UI density tier curation (Play / Lab / Instrument) & single-modal contract.
 *  Keeps the default Play surface calm while letting researchers unlock Lab
 *  controls and raw Instrument telemetry without adding static HTML bloat. */

import { provenanceChipSummary } from './playability.js';

export const UI_TIERS = Object.freeze(['play', 'lab', 'instrument']);

const TIER_RANK = Object.freeze({ play: 0, lab: 1, instrument: 2 });

/** Minimum UI tier at which each dock tab in vr/index.html is surfaced. */
export const DOCK_TAB_TIERS = Object.freeze({
  tools: 'play',
  god: 'play',
  view: 'play',
  climate: 'lab',
  rock: 'lab',
  lab: 'lab',
  sandbox: 'instrument',
});

/** Declarative modal contract for every role="dialog" overlay in vr/index.html. */
export const MODAL_CONTRACTS = Object.freeze([
  Object.freeze({ id: 'door', closeId: 'doorskip', openClass: 'open', usesHidden: false }),
  Object.freeze({ id: 'landpick', closeId: 'landpickclose', openClass: 'open', usesHidden: false }),
  Object.freeze({ id: 'localkey', closeId: 'localkeyclose', openClass: 'open', usesHidden: false }),
  Object.freeze({ id: 'catpanel', closeId: 'catclose', openClass: 'open', usesHidden: false }),
  Object.freeze({ id: 'kbdSheet', closeId: 'kbdSheetClose', openClass: null, usesHidden: true }),
]);

export function normalizeTier(tier) {
  return Object.prototype.hasOwnProperty.call(TIER_RANK, tier) ? tier : 'play';
}

export function isTabVisibleInTier(tabId, tier = 'play') {
  const minTier = DOCK_TAB_TIERS[tabId];
  if (!minTier) return true;
  return TIER_RANK[normalizeTier(tier)] >= TIER_RANK[minTier];
}

export function visibleTabsForTier(tier = 'play') {
  const t = normalizeTier(tier);
  return Object.keys(DOCK_TAB_TIERS).filter((id) => isTabVisibleInTier(id, t));
}

/** Apply Play / Lab / Instrument tier visibility to dock tabs and root attr. */
export function applyUiTier(doc, tier = 'play') {
  const t = normalizeTier(tier);
  if (!doc) return t;
  doc.documentElement?.setAttribute?.('data-ui-tier', t);
  const btns = doc.querySelectorAll?.('[data-tab]') || [];
  for (const btn of btns) {
    const id = btn.getAttribute('data-tab');
    const show = isTabVisibleInTier(id, t);
    btn.hidden = !show;
    btn.setAttribute('aria-hidden', show ? 'false' : 'true');
  }
  return t;
}

/** Enforce single-modal invariant: opening `keepId` closes all other modals. */
export function closeConflictingModals(doc, keepId) {
  if (!doc) return [];
  const closed = [];
  for (const c of MODAL_CONTRACTS) {
    if (c.id === keepId) continue;
    const el = doc.getElementById?.(c.id);
    if (!el) continue;
    if (c.usesHidden) {
      if (!el.hidden) {
        el.hidden = true;
        closed.push(c.id);
      }
    } else if (c.openClass && el.classList?.contains?.(c.openClass)) {
      el.classList.remove(c.openClass);
      closed.push(c.id);
    }
  }
  return closed;
}

/** Mount a compact Play / Lab / Instrument tier switcher into the View bar or topbar. */
export function mountUiTierControl(doc, initialTier = 'lab', onChange = null) {
  if (!doc) return null;
  let current = normalizeTier(initialTier);
  const host = doc.querySelector?.('#docktabs') || doc.querySelector?.('#topbar');
  if (!host) {
    applyUiTier(doc, current);
    return { getTier: () => current, setTier: (t) => { current = applyUiTier(doc, t); } };
  }
  let wrap = doc.querySelector?.('[data-orrery-tier-ctl]');
  if (!wrap) {
    wrap = doc.createElement('div');
    wrap.setAttribute('data-orrery-tier-ctl', '1');
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', 'Interface density');
    wrap.style.cssText = 'display:inline-flex;gap:3px;padding:2px;margin:4px 0 2px;border:1px solid rgba(255,255,255,0.12);border-radius:6px;background:rgba(10,14,22,0.72);font:600 10px/1 system-ui,sans-serif;letter-spacing:.04em;';
    for (const tier of UI_TIERS) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.dataset.tier = tier;
      b.textContent = tier.toUpperCase();
      b.style.cssText = 'border:0;border-radius:4px;padding:3px 6px;cursor:pointer;background:transparent;color:#9aa8be;font:inherit;';
      b.addEventListener('click', () => setTier(tier));
      wrap.appendChild(b);
    }
    const chip = doc.createElement('span');
    chip.setAttribute('data-orrery-prov-chip', '1');
    chip.style.cssText = 'display:none;margin-left:4px;padding:3px 6px;border-radius:4px;background:rgba(36,54,82,0.55);color:#b7d3f5;font:500 9px/1 ui-monospace,monospace;white-space:nowrap;';
    chip.title = 'Physics constant provenance (measured / fitted / invented)';
    chip.textContent = provenanceChipSummary({ measured: 84, fitted: 108, invented: 17 });
    wrap.appendChild(chip);
    host.parentNode?.insertBefore?.(wrap, host);
  }
  const paint = () => {
    for (const b of wrap.querySelectorAll('button[data-tier]')) {
      const active = b.dataset.tier === current;
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
      b.style.background = active ? 'rgba(65,125,220,0.34)' : 'transparent';
      b.style.color = active ? '#eef4ff' : '#9aa8be';
    }
    const chip = wrap.querySelector?.('[data-orrery-prov-chip]');
    if (chip) chip.style.display = current === 'instrument' ? 'inline-block' : 'none';
  };
  const setTier = (t) => {
    current = applyUiTier(doc, t);
    paint();
    onChange?.(current);
    return current;
  };
  setTier(current);
  return { getTier: () => current, setTier };
}
