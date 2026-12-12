// @provenance look
/** Unified severity-tiered, non-overlapping notification stack for ORRERY.
 *  Replaces overlapping ad-hoc toast/error popups with:
 *   - severity tiers: info < receipt < milestone < warn < error
 *   - reading-length dwell time (pauseable on hover/focus)
 *   - 800 ms deduplication and max-visible cap (3) without clobbering errors
 *  Pure state store is headless-testable in Node; DOM renderer mounts cleanly. */

export const SEVERITY_RANK = Object.freeze({
  info: 0,
  receipt: 1,
  milestone: 2,
  warn: 3,
  error: 4,
});

const SEVERITY_MULT = Object.freeze({
  info: 1.0,
  receipt: 1.05,
  milestone: 1.25,
  warn: 1.35,
  error: 1.75,
});

export const MAX_VISIBLE_TOASTS = 3;
export const DEDUPE_MS = 800;

/** Reading-length dwell calculation (~215 wpm + severity padding, clamped). */
export function computeDwellMs(message, severity = 'info') {
  const text = String(message || '').trim();
  const words = text ? text.split(/\s+/).length : 0;
  const base = 2200 + words * 280;
  const mult = SEVERITY_MULT[severity] ?? 1.0;
  return Math.round(Math.max(2600, Math.min(10000, base * mult)));
}

const monotonicNow = () => (typeof performance !== 'undefined' ? performance.now() : 0);

/** Pure, deterministic toast stack state engine (injectable clock for tests). */
export function createToastStore({ now = monotonicNow, maxVisible = MAX_VISIBLE_TOASTS } = {}) {
  let seq = 0;
  const items = []; // sorted oldest -> newest

  function prune(t = now()) {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (!it.paused && t >= it.expiresAt) items.splice(i, 1);
    }
  }

  function push({ message, title = '', severity = 'info', dwellMs = null }) {
    const t = now();
    prune(t);
    const sev = Object.prototype.hasOwnProperty.call(SEVERITY_RANK, severity) ? severity : 'info';
    const msg = String(message || '').trim();
    if (!msg && !title) return null;

    // Deduplicate identical recent message
    const dup = items.find((it) => it.message === msg && it.severity === sev && (t - it.createdAt) <= DEDUPE_MS);
    const dwell = dwellMs != null ? Math.max(800, dwellMs) : computeDwellMs(`${title} ${msg}`, sev);
    if (dup) {
      dup.count++;
      dup.remainingMs = dwell;
      dup.expiresAt = t + dwell;
      return dup;
    }

    const item = {
      id: ++seq,
      title: String(title || ''),
      message: msg,
      severity: sev,
      rank: SEVERITY_RANK[sev],
      createdAt: t,
      dwellMs: dwell,
      remainingMs: dwell,
      expiresAt: t + dwell,
      paused: false,
      count: 1,
    };
    items.push(item);

    // Enforce maxVisible cap by evicting lowest-severity oldest item first
    while (items.length > maxVisible) {
      let victimIdx = 0;
      for (let i = 1; i < items.length - 1; i++) {
        if (items[i].rank < items[victimIdx].rank) victimIdx = i;
      }
      items.splice(victimIdx, 1);
    }
    return item;
  }

  function pause(id) {
    const t = now();
    const it = items.find((x) => x.id === id);
    if (!it || it.paused) return false;
    it.paused = true;
    it.remainingMs = Math.max(400, it.expiresAt - t);
    return true;
  }

  function resume(id) {
    const t = now();
    const it = items.find((x) => x.id === id);
    if (!it || !it.paused) return false;
    it.paused = false;
    it.expiresAt = t + it.remainingMs;
    return true;
  }

  function dismiss(id) {
    const idx = items.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    items.splice(idx, 1);
    return true;
  }

  function clear() {
    items.length = 0;
  }

  function list() {
    prune(now());
    return items.slice().sort((a, b) => b.rank - a.rank || b.createdAt - a.createdAt);
  }

  return { push, pause, resume, dismiss, clear, list, prune };
}

const SEV_ACCENT = {
  info: '#6ca8ff',
  receipt: '#59d3a8',
  milestone: '#f0c45a',
  warn: '#f2994a',
  error: '#f06262',
};

/** Mount a non-overlapping toast stack container onto document.body. */
export function mountToastStack(doc) {
  const store = createToastStore();
  if (!doc?.body) return { store, push: (o) => store.push(o), render: () => {} };

  let host = doc.querySelector('[data-orrery-toasts]');
  if (!host) {
    host = doc.createElement('div');
    host.setAttribute('data-orrery-toasts', '1');
    host.setAttribute('aria-live', 'polite');
    host.style.cssText = 'position:fixed;top:64px;right:16px;z-index:92;display:flex;flex-direction:column;gap:8px;max-width:340px;pointer-events:none;';
    doc.body.appendChild(host);
  }

  let timer = null;
  function schedule() {
    if (timer) clearTimeout(timer);
    const active = store.list().filter((x) => !x.paused);
    if (!active.length) return;
    const soonest = Math.min(...active.map((x) => Math.max(50, x.expiresAt - monotonicNow())));
    timer = setTimeout(render, soonest + 20);
  }

  function render() {
    const list = store.list();
    host.textContent = '';
    for (const it of list) {
      const card = doc.createElement('div');
      card.setAttribute('role', it.severity === 'error' ? 'alert' : 'status');
      card.style.cssText = `pointer-events:auto;background:rgba(12,17,27,0.92);color:#e7eefc;border:1px solid rgba(255,255,255,0.12);border-left:3px solid ${SEV_ACCENT[it.severity] || '#6ca8ff'};border-radius:8px;padding:8px 10px;font:12px/1.35 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.45);display:flex;justify-content:space-between;gap:8px;align-items:flex-start;`;
      const body = doc.createElement('div');
      if (it.title) {
        const strong = doc.createElement('strong');
        strong.textContent = it.title;
        strong.style.cssText = 'display:block;font-size:11px;letter-spacing:.04em;text-transform:uppercase;opacity:.82;margin-bottom:2px;';
        body.appendChild(strong);
      }
      const span = doc.createElement('span');
      span.textContent = it.count > 1 ? `${it.message} (×${it.count})` : it.message;
      body.appendChild(span);
      const close = doc.createElement('button');
      close.type = 'button';
      close.setAttribute('aria-label', 'Dismiss notification');
      close.textContent = '×';
      close.style.cssText = 'border:0;background:transparent;color:#9aa8be;cursor:pointer;font:700 14px/1 system-ui,sans-serif;padding:0 2px;';
      close.addEventListener('click', () => { store.dismiss(it.id); render(); });
      card.addEventListener('mouseenter', () => store.pause(it.id));
      card.addEventListener('mouseleave', () => { store.resume(it.id); schedule(); });
      card.append(body, close);
      host.appendChild(card);
    }
    schedule();
  }

  return {
    store,
    push(opts) {
      const it = store.push(opts);
      render();
      return it;
    },
    dismiss(id) {
      store.dismiss(id);
      render();
    },
    clear() {
      store.clear();
      render();
    },
    render,
  };
}
