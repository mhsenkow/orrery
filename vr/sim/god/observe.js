/** Watching rather than acting — time UI, bookmarks, let-it-run.
 *  Backlog obs 126–137. */

import { W } from '../../world.js';
import { formatAge, adaptiveTickYears } from '../time.js';
import { isModernEarth } from '../ruleMode.js';

/** Years advanced per simulation tick. Adaptive follows geologic era. */
export const TIME_RATES = [
  { id: 'auto', label: 'Adaptive', dtYr: null },
  { id: 'season', label: '1 yr', dtYr: 1 },
  { id: 'decade', label: '10 yr', dtYr: 10 },
  { id: 'century', label: '100 yr', dtYr: 100 },
  { id: 'kyr', label: '1 kyr', dtYr: 1e3 },
  { id: '10kyr', label: '10 kyr', dtYr: 1e4 },
  { id: '100kyr', label: '100 kyr', dtYr: 1e5 },
  { id: 'myr', label: '1 Myr', dtYr: 1e6 },
  { id: '10myr', label: '10 Myr', dtYr: 1e7 },
];

const FIXED_RATES = TIME_RATES.filter((r) => r.dtYr != null);

export function formatTickYears(dtYr) {
  const dt = Math.max(0, +dtYr || 0);
  if (dt >= 1e6) {
    const v = dt / 1e6;
    return `${v >= 10 || Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1)} Myr/tick`;
  }
  if (dt >= 1e3) {
    const v = dt / 1e3;
    return `${v >= 10 || Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1)} kyr/tick`;
  }
  if (dt >= 1) return `${dt | 0} yr/tick`;
  if (dt > 0) return `${dt.toFixed(2)} yr/tick`;
  return '—';
}

export function setTimeRate(id) {
  const r = TIME_RATES.find((x) => x.id === id) || TIME_RATES[0];
  W.timeRateId = r.id;
  W.fixedDtYr = r.dtYr;
  if (isModernEarth(W.rule) && r.dtYr != null && r.dtYr > 200) {
    // Holocene Earth stays on human-scale clocks unless deep time is enabled
    return setTimeRate('decade');
  }
  if (r.dtYr != null) W.dtYr = r.dtYr;
  else W.dtYr = adaptiveTickYears(W.ageYr || 0, {});
  return r;
}

/**
 * Step the clock. dir > 0 → more years/tick (faster deep time);
 * dir < 0 → fewer years/tick (slower). Past the fast end returns to Adaptive;
 * the slow end clamps at 1 yr.
 */
export function cycleTimeRate(dir = 1) {
  const id = W.timeRateId || 'auto';
  const cur = TIME_RATES.find((x) => x.id === id);
  const step = dir < 0 ? -1 : 1;

  if (!cur || cur.dtYr == null) {
    const dt = W.dtYr || adaptiveTickYears(W.ageYr || 0, {});
    if (step > 0) {
      const next = FIXED_RATES.find((r) => r.dtYr > dt * 1.01);
      const pick = (next || FIXED_RATES[FIXED_RATES.length - 1]).id;
      if (isModernEarth(W.rule) && (TIME_RATES.find((r) => r.id === pick)?.dtYr || 0) > 200) {
        return setTimeRate('decade');
      }
      return setTimeRate(pick);
    }
    const prev = [...FIXED_RATES].reverse().find((r) => r.dtYr < dt * 0.99);
    return setTimeRate((prev || FIXED_RATES[0]).id);
  }

  const i = FIXED_RATES.findIndex((r) => r.id === id);
  const ni = i + step;
  if (ni < 0) return setTimeRate(FIXED_RATES[0].id);
  if (ni >= FIXED_RATES.length) return setTimeRate('auto');
  const pick = FIXED_RATES[ni].id;
  if (isModernEarth(W.rule) && FIXED_RATES[ni].dtYr > 200) return setTimeRate('decade');
  return setTimeRate(pick);
}

/** Snapshot for the ribbon / dock — rate name + effective tick length. */
export function timeClockInfo(Wref = W) {
  const r = TIME_RATES.find((x) => x.id === (Wref.timeRateId || 'auto')) || TIME_RATES[0];
  const dt = Wref.dtYr != null
    ? Wref.dtYr
    : (r.dtYr != null ? r.dtYr : adaptiveTickYears(Wref.ageYr || 0, {}));
  return { id: r.id, rate: r.label, dt: formatTickYears(dt), dtYr: dt };
}

export function initObserve(W) {
  W.bookmarks = W.bookmarks || [];
  W.letItRun = false;
  W.fastForward = false;
  W.stopOnAnomaly = true;
  W.ambientMode = false;
  W.gaiaLog = W.gaiaLog || [];
  W.gaiaDrive = W.gaiaDrive || 'regulator';
  W.gaiaObjective = null;
  W.gaiaLastAct = null;
  W.gaiaTipProx = 0;
  W.timeRateId = W.timeRateId || 'auto';
  if (W.fixedDtYr === undefined) {
    const r = TIME_RATES.find((x) => x.id === W.timeRateId) || TIME_RATES[0];
    W.fixedDtYr = r.dtYr;
  }
}

/** Fast-forward stops at anomalies. Item 127. */
export function shouldHaltFF(W) {
  if (!W.fastForward || !W.stopOnAnomaly) return false;
  // New moment
  for (const m of Object.values(W.moments || {})) {
    if (m && !m._ffSeen) {
      m._ffSeen = true;
      return { reason: 'moment', label: m.label };
    }
  }
  if (W.state !== W._ffState) {
    const prev = W._ffState;
    W._ffState = W.state;
    if (prev) return { reason: 'state', label: `${prev} → ${W.state}` };
  }
  if ((W.tree?.extinctions?.length || 0) > (W._ffExt || 0)) {
    W._ffExt = W.tree.extinctions.length;
    const last = W.tree.extinctions[W.tree.extinctions.length - 1];
    return { reason: 'extinction', label: last?.name || 'extinction' };
  }
  return false;
}

/** Bookmark current state metadata (not full snapshot). Item 133. */
export function addBookmark(label = '') {
  const b = {
    id: Date.now(),
    label: label || formatAge(W.ageYr),
    ageYr: W.ageYr,
    year: W.year,
    seed: W.seed,
    state: W.state,
    meanLife: W.meanLife,
    meanTemp: W.meanTemp,
    camera: null,
  };
  W.bookmarks = W.bookmarks || [];
  W.bookmarks.push(b);
  if (W.bookmarks.length > 40) W.bookmarks.shift();
  return b;
}

/** Autopilot as character. Item 129 — implementation in gaiaDrive.js. */
export { gaiaPolicyTick, cycleGaiaButton, gaiaDriveOf, gaiaModeMeta, tipProximity, GAIA_DRIVES } from './gaiaDrive.js';

/** Notification threshold moves with clock. Item 135. */
export function noticeThreshold(W) {
  const dt = W.dtYr || 200;
  if (dt > 1e6) return 'high'; // almost everything is an event
  if (dt > 1e4) return 'med';
  return 'low';
}

export function setLetItRun(on) {
  W.letItRun = !!on;
  W.ambientMode = !!on;
}

/** Unified Two-Clock Auto-Slow Watch contract (Wave 3 #7).
 *  Module-scoped ledger (no undeclared W.* keys) tracking when deep-time watch
 *  automatically steps down to human-scale pace on major planetary events. */
const _autoSlow = {
  enabled: true,
  active: false,
  reason: '',
  label: '',
  prevFace: 'years',
  prevRateId: 'auto',
  lastState: null,
  lastExtCount: 0,
  lastMomentCount: 0,
};

export function resetAutoSlowWatch(Wref = W) {
  _autoSlow.active = false;
  _autoSlow.reason = '';
  _autoSlow.label = '';
  _autoSlow.lastState = Wref?.state || null;
  _autoSlow.lastExtCount = Wref?.tree?.extinctions?.length || 0;
  _autoSlow.lastMomentCount = Object.keys(Wref?.moments || {}).length;
}

export function setAutoSlowEnabled(on) {
  _autoSlow.enabled = Boolean(on);
  return _autoSlow.enabled;
}

/** Inspect live world state and auto-slow deep-time clocks when a major event hits. */
export function evaluateAutoSlow(Wref = W, { setClockFaceFn = null, setTimeRateFn = setTimeRate } = {}) {
  if (!_autoSlow.enabled || !Wref) return null;
  const dtYr = Wref.dtYr || 1;
  const momentCount = Object.keys(Wref.moments || {}).length;
  const extCount = Wref.tree?.extinctions?.length || 0;
  const sevStorm = (Wref.storms || []).find((s) => (s.cat || 0) >= 4);

  let trigger = null;
  if (_autoSlow.lastState && Wref.state && Wref.state !== _autoSlow.lastState) {
    trigger = { reason: 'state', label: `${_autoSlow.lastState} → ${Wref.state}` };
  } else if (extCount > _autoSlow.lastExtCount) {
    const last = Wref.tree.extinctions[extCount - 1];
    trigger = { reason: 'extinction', label: last?.name || 'Mass extinction' };
  } else if (momentCount > _autoSlow.lastMomentCount) {
    const vals = Object.values(Wref.moments || {});
    const newest = vals[vals.length - 1];
    trigger = { reason: 'moment', label: newest?.label || 'New milestone' };
  } else if (sevStorm && dtYr >= 10) {
    trigger = { reason: 'storm', label: `${sevStorm.name || 'Superstorm'} Cat ${sevStorm.cat}` };
  }

  _autoSlow.lastState = Wref.state || _autoSlow.lastState;
  _autoSlow.lastExtCount = extCount;
  _autoSlow.lastMomentCount = momentCount;

  if (!trigger || dtYr <= 1) return null;
  _autoSlow.prevFace = Wref.clockFace || 'years';
  _autoSlow.prevRateId = Wref.timeRateId || 'auto';
  _autoSlow.active = true;
  _autoSlow.reason = trigger.reason;
  _autoSlow.label = trigger.label;
  if (setTimeRateFn) setTimeRateFn('season');
  if (setClockFaceFn && trigger.reason === 'storm') setClockFaceFn(Wref, 'now');
  return autoSlowStatus();
}

/** Restore the prior fast clock rate & face after inspecting an auto-slowed event. */
export function resumeFromAutoSlow(Wref = W, { setClockFaceFn = null, setTimeRateFn = setTimeRate } = {}) {
  if (!_autoSlow.active) return false;
  const prevFace = _autoSlow.prevFace;
  const prevRate = _autoSlow.prevRateId;
  _autoSlow.active = false;
  _autoSlow.reason = '';
  _autoSlow.label = '';
  if (setClockFaceFn) setClockFaceFn(Wref, prevFace);
  if (setTimeRateFn) setTimeRateFn(prevRate);
  return true;
}

export function autoSlowStatus() {
  return {
    enabled: _autoSlow.enabled,
    active: _autoSlow.active,
    reason: _autoSlow.reason,
    label: _autoSlow.label,
    prevFace: _autoSlow.prevFace,
    prevRateId: _autoSlow.prevRateId,
  };
}

/** Unified two-clock contract snapshot for HUD & tests. */
export function clockContractSnapshot(Wref = W) {
  const face = Wref?.clockFace === 'now' || Wref?._livedActive ? 'now' : 'years';
  const rate = timeClockInfo(Wref);
  return {
    face,
    rateId: rate.id,
    rateLabel: rate.rate,
    dtText: face === 'now' ? '1 day/tick (lived)' : rate.dt,
    dtYr: face === 'now' ? 1 / 365.25 : rate.dtYr,
    autoSlow: autoSlowStatus(),
  };
}
