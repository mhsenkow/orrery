// @provenance look
/** Panel, modal, UI density tier, focus-trap, and toast-stack contract gate.
 *  Verifies:
 *   1. Every role="dialog" overlay in vr/index.html has an explicit Close button & accessible label.
 *   2. vr/main.js wires Escape cascade + trapTab / enterOverlayFocus for modal dialogs.
 *   3. Single-modal exclusivity via closeConflictingModals (no modal stacking).
 *   4. Play / Lab / Instrument UI tiers are strictly monotonic and cover 100% of dock tabs.
 *   5. Unified toastStack enforces reading-length dwell, pause-on-hover, dedupe, and non-overlap. */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  UI_TIERS, DOCK_TAB_TIERS, MODAL_CONTRACTS,
  visibleTabsForTier, isTabVisibleInTier, closeConflictingModals,
} from './uiTiers.js';
import {
  createToastStore, computeDwellMs, MAX_VISIBLE_TOASTS,
} from './toastStack.js';
import { trapTab } from './focusTrap.js';

const DIR = dirname(fileURLToPath(import.meta.url));
const VR = join(DIR, '..');
const html = readFileSync(join(VR, 'index.html'), 'utf8');
const mainJs = readFileSync(join(VR, 'main.js'), 'utf8');
const ctrlJs = [
  mainJs,
  readFileSync(join(VR, 'localPanelController.js'), 'utf8'),
  readFileSync(join(VR, 'pickerController.js'), 'utf8'),
].join('\n');

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// 1. Every role="dialog" in vr/index.html is in MODAL_CONTRACTS with Close button & accessible label
const dialogMatches = [...html.matchAll(/<div[^>]*\bid="([^"]+)"[^>]*\brole="dialog"[^>]*>/g)];
ok('dialogs-found', dialogMatches.length >= 4, `found=${dialogMatches.length}`);
const contractById = new Map(MODAL_CONTRACTS.map((c) => [c.id, c]));

for (const m of dialogMatches) {
  const tag = m[0];
  const id = m[1];
  const contract = contractById.get(id);
  ok(`dialog-registered:${id}`, Boolean(contract), 'add to MODAL_CONTRACTS in uiTiers.js');
  ok(`dialog-a11y-label:${id}`, /\baria-label(ledby)?="/.test(tag), tag);
  if (contract) {
    const closeBtnRe = new RegExp(`<button[^>]*\\bid="${contract.closeId}"[^>]*>`);
    ok(`dialog-close-control:${id}`, closeBtnRe.test(html), `missing button#${contract.closeId}`);
  }
}

// 2. Escape cascade & focus trap wired across main + controllers
ok('main-imports-trapTab', /\btrapTab\b/.test(ctrlJs));
ok('main-handles-escape', /Escape/.test(ctrlJs) && /enterOverlayFocus/.test(ctrlJs));

// 3. Single-modal exclusivity (no stacking)
{
  const makeFakeEl = (open, usesHidden) => {
    const classes = new Set(open && !usesHidden ? ['open'] : []);
    return {
      hidden: usesHidden ? !open : false,
      classList: {
        contains: (c) => classes.has(c),
        remove: (c) => classes.delete(c),
        add: (c) => classes.add(c),
      },
    };
  };
  const els = new Map([
    ['door', makeFakeEl(true, false)],
    ['landpick', makeFakeEl(true, false)],
    ['localkey', makeFakeEl(false, false)],
    ['catpanel', makeFakeEl(true, false)],
    ['kbdSheet', makeFakeEl(true, true)],
  ]);
  const fakeDoc = { getElementById: (id) => els.get(id) || null };
  const closed = closeConflictingModals(fakeDoc, 'catpanel');
  ok('single-modal-closed-others', closed.includes('door') && closed.includes('landpick') && closed.includes('kbdSheet'), closed.join(','));
  ok('single-modal-kept-target', els.get('catpanel').classList.contains('open'));
  ok('single-modal-hid-kbdsheet', els.get('kbdSheet').hidden === true);
}

// 4. Focus trap Tab wrap-around contract
{
  let focused = null;
  let prevented = false;
  const makeBtn = (name) => ({
    name,
    hasAttribute: () => false,
    getAttribute: () => null,
    focus: () => { focused = name; },
    ownerDocument: null,
  });
  const b1 = makeBtn('first');
  const b2 = makeBtn('last');
  const fakeDoc = { activeElement: b2, defaultView: null };
  b1.ownerDocument = fakeDoc;
  b2.ownerDocument = fakeDoc;
  const root = {
    ownerDocument: fakeDoc,
    contains: (el) => el === b1 || el === b2,
    querySelectorAll: () => [b1, b2],
  };
  const handled = trapTab(root, { key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true; } });
  ok('focus-trap-wraps-forward', handled && prevented && focused === 'first', `focused=${focused}`);
}

// 5. Play / Lab / Instrument UI tier coverage & monotonicity
const htmlTabs = [...html.matchAll(/data-tab="([^"]+)"/g)].map((m) => m[1]);
ok('dock-tabs-found', htmlTabs.length >= 6, `tabs=${htmlTabs.join(',')}`);
for (const tab of htmlTabs) {
  ok(`tab-tiered:${tab}`, Object.prototype.hasOwnProperty.call(DOCK_TAB_TIERS, tab), 'missing in DOCK_TAB_TIERS');
}
const playTabs = visibleTabsForTier('play');
const labTabs = visibleTabsForTier('lab');
const instTabs = visibleTabsForTier('instrument');
ok('tiers-three', UI_TIERS.length === 3);
ok('tiers-play-calm', playTabs.length < labTabs.length && playTabs.includes('tools'));
ok('tiers-monotonic-lab', playTabs.every((t) => labTabs.includes(t)) && labTabs.length < instTabs.length);
ok('tiers-monotonic-inst', labTabs.every((t) => instTabs.includes(t)) && instTabs.length === Object.keys(DOCK_TAB_TIERS).length);
ok('tiers-sandbox-instrument-only', !isTabVisibleInTier('sandbox', 'play') && !isTabVisibleInTier('sandbox', 'lab') && isTabVisibleInTier('sandbox', 'instrument'));

// 6. Unified toast stack contract (dwell, hover pause, dedupe, non-overlap, severity retention)
{
  let t = 1000;
  const store = createToastStore({ now: () => t });
  const shortDwell = computeDwellMs('Saved.', 'info');
  const longDwell = computeDwellMs('Water budget drifted after sudden orbital eccentricity shift across polar ice caps.', 'error');
  ok('toast-reading-dwell-scales', longDwell > shortDwell + 1500, `short=${shortDwell} long=${longDwell}`);

  const a = store.push({ message: 'Terra formed', severity: 'info' });
  const aDup = store.push({ message: 'Terra formed', severity: 'info' });
  ok('toast-dedupe', aDup.id === a.id && aDup.count === 2);

  // Pause-on-hover keeps item alive past original expiry
  store.pause(a.id);
  t += 15000;
  ok('toast-hover-pause-holds', store.list().some((x) => x.id === a.id));
  store.resume(a.id);
  t += 15000;
  ok('toast-hover-resume-expires', store.list().length === 0);

  // Non-overlapping cap retains error over info
  store.push({ message: 'Critical save error', severity: 'error' });
  store.push({ message: 'Note 1', severity: 'info' });
  store.push({ message: 'Note 2', severity: 'receipt' });
  store.push({ message: 'Note 3', severity: 'milestone' });
  const cur = store.list();
  ok('toast-max-visible-cap', cur.length === MAX_VISIBLE_TOASTS, `len=${cur.length}`);
  ok('toast-severity-preserved', cur[0].severity === 'error' && cur.some((x) => x.message === 'Critical save error'));
}

console.log(`panel-contract: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
