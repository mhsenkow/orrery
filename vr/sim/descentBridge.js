// @provenance look
/** Orbit <-> Localview Descent Continuity Bridge (Wave 2 #8).
 *  Synchronizes sun vector, analytic cloud shadow offset, coastline sea level,
 *  active storm tracks, and named herd/lineage IDs across an animated
 *  orbit-to-localview handoff with an Orbit Return Breadcrumb. */

import { clamp, qnlerp } from '../math.js';
import { DIR, NC } from '../sphere.js';

export const DESCENT_DURATION_MS = 520;

const _state = {
  descended: false,
  phase: 'orbit', // 'orbit' | 'descending' | 'local' | 'ascending'
  t0: 0,
  durationMs: DESCENT_DURATION_MS,
  originQ: new Float32Array([0, 0, 0, 1]),
  originCamDist: 3.1,
  originSunAng: 0.6,
  targetCamDist: 1.55,
  focusCell: -1,
  regionName: '',
  herdId: null,
  lineageId: null,
  seaLevel: 0,
  sunDir: new Float32Array([1, 0.3, 0]),
};

const monoMs = () => (typeof performance !== 'undefined' ? performance.now() : 0);

export function easeInOutCubic(u) {
  const x = clamp(u, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** Begin an animated descent from orbit into `focusCell`, preserving vantage & identity. */
export function beginDescent(S, W, opts = {}) {
  const now = opts.nowMs ?? monoMs();
  if (S?.q) _state.originQ.set(S.q);
  _state.originCamDist = Number.isFinite(S?.camDist) ? S.camDist : 3.1;
  _state.originSunAng = Number.isFinite(S?.sunAng) ? S.sunAng : 0.6;
  _state.targetCamDist = clamp(opts.targetCamDist ?? Math.min(_state.originCamDist, 1.58), 1.25, 2.4);
  _state.focusCell = opts.focusCell ?? (S?.localPin >= 0 ? S.localPin : -1);
  _state.regionName = String(opts.regionName || 'Surface patch').slice(0, 42);
  _state.herdId = opts.herdId ?? S?.follow?.id ?? S?.follow ?? null;
  _state.lineageId = opts.lineageId ?? S?.follow?.lineageId ?? null;
  _state.seaLevel = Number.isFinite(W?.seaLevel) ? W.seaLevel : 0;
  if (W?._sunDir) _state.sunDir.set(W._sunDir);
  _state.durationMs = opts.reducedMotion ? 0 : (opts.durationMs ?? DESCENT_DURATION_MS);
  _state.t0 = now;
  _state.descended = true;
  _state.phase = _state.durationMs <= 0 ? 'local' : 'descending';
  if (_state.durationMs <= 0 && S) S.camDist = _state.targetCamDist;
  return descentSnapshot();
}

/** Smoothly return to the saved orbital vantage from localview. */
export function returnToOrbit(S, opts = {}) {
  const now = opts.nowMs ?? monoMs();
  _state.durationMs = opts.reducedMotion ? 0 : (opts.durationMs ?? DESCENT_DURATION_MS);
  _state.t0 = now;
  _state.descended = false;
  _state.phase = _state.durationMs <= 0 ? 'orbit' : 'ascending';
  if (_state.durationMs <= 0 && S) {
    if (S.q) S.q.set(_state.originQ);
    S.camDist = _state.originCamDist;
  }
  return descentSnapshot();
}

/** Advance camera interpolation during descending/ascending handoff. */
export function stepDescent(S, nowMs = monoMs()) {
  if (!S || (_state.phase !== 'descending' && _state.phase !== 'ascending')) {
    return { active: false, phase: _state.phase, progress: _state.phase === 'local' ? 1 : 0 };
  }
  const u = _state.durationMs > 0 ? clamp((nowMs - _state.t0) / _state.durationMs, 0, 1) : 1;
  const e = easeInOutCubic(u);
  if (_state.phase === 'descending') {
    S.camDist = _state.originCamDist + (_state.targetCamDist - _state.originCamDist) * e;
    /* Two-sided cam blend: ease toward the saved origin face while closing in
       (ascent already lerped; descent previously only changed camDist). */
    if (S.q) qnlerp(S.q, S.q, _state.originQ, e * 0.35);
    if (u >= 1) _state.phase = 'local';
  } else {
    S.camDist = _state.targetCamDist + (_state.originCamDist - _state.targetCamDist) * e;
    if (S.q) qnlerp(S.q, S.q, _state.originQ, e);
    if (u >= 1) {
      if (S.q) S.q.set(_state.originQ);
      S.camDist = _state.originCamDist;
      _state.phase = 'orbit';
    }
  }
  return { active: _state.phase === 'descending' || _state.phase === 'ascending', phase: _state.phase, progress: e };
}

/** Compute synchronized 2D localview cloud shadow pixel offset matching globe shader sun angle. */
export function localCloudShadowOffset(W, focusCell, cellPx) {
  const s = W?._sunDir || _state.sunDir;
  const c = (focusCell >= 0 && focusCell < NC) ? focusCell : 0;
  const nx = DIR[c * 3], ny = DIR[c * 3 + 1], nz = DIR[c * 3 + 2];
  const ndl = nx * s[0] + ny * s[1] + nz * s[2];
  if (ndl <= 0.02) return { dx: 0, dy: 0, alpha: 0 };
  // East/North tangent frame at focus cell
  const ex = -nz, ez = nx;
  const eLen = Math.hypot(ex, ez) || 1;
  const eastDot = (s[0] * ex + s[2] * ez) / eLen;
  const northDot = s[1] - ny * ndl;
  const scale = clamp(0.45 / Math.max(ndl, 0.28), 0.25, 1.35) * cellPx;
  return {
    dx: -eastDot * scale,
    dy: northDot * scale,
    alpha: clamp(0.32 * Math.min(1, ndl * 2.2), 0, 0.36),
  };
}

/** Project active planetary storms onto the current localview patch cells. */
export function stormsInPatch(W, patch) {
  if (!W?.storms?.length || !patch?.pos) return [];
  const rad = patch.radius ?? (patch.side >> 1);
  const out = [];
  for (const s of W.storms) {
    const c = s.cell ?? s.c;
    if (c == null || !patch.pos.has(c)) continue;
    const [dx, dy] = patch.pos.get(c);
    out.push({
      id: s.id ?? `${c}`,
      name: s.name || 'Cyclone',
      cell: c,
      ix: dx + rad,
      iy: dy + rad,
      cat: s.cat ?? 1,
      wind: s.wind ?? 0.5,
      radiusCells: clamp(s.radius ?? 2, 1, 5),
    });
  }
  return out;
}

/** Find named herds / lineages visible in the current localview patch for ID continuity. */
export function syncedHerdsInPatch(ENT, patch) {
  if (!Array.isArray(ENT) || !patch?.pos) return [];
  const rad = patch.radius ?? (patch.side >> 1);
  const out = [];
  for (const e of ENT) {
    if (!e || e.dead || !patch.pos.has(e.cell)) continue;
    const [dx, dy] = patch.pos.get(e.cell);
    const isFollowed = _state.herdId != null && (e.id === _state.herdId || e.lineageId === _state.lineageId);
    if (e.name || e.lineageId != null || isFollowed) {
      out.push({
        id: e.id,
        name: e.name || '',
        lineageId: e.lineageId ?? null,
        cell: e.cell,
        ix: dx + rad,
        iy: dy + rad,
        followed: isFollowed,
      });
    }
  }
  return out;
}

/** Render synchronized storm eyes + cloud shadows + followed herd tags on localview canvas. */
export function drawDescentContinuity(ctx, W, ENT, patch, opts = {}) {
  if (!ctx || !patch?.layout) return;
  const { cellPx, ox, oy, dpr } = patch.layout;
  const side = patch.side;
  const focus = patch.cells[(side >> 1) * side + (side >> 1)];

  // 1. Synchronized sun-offset cloud shadows on the 2D local patch
  if (!opts.cloudFree && W?.clouds) {
    const sh = localCloudShadowOffset(W, focus, cellPx);
    if (sh.alpha > 0.02) {
      ctx.save();
      for (let iy = 0; iy < side; iy++) {
        for (let ix = 0; ix < side; ix++) {
          const c = patch.cells[iy * side + ix];
          if (c < 0) continue;
          const cl = W.clouds[c] || 0;
          if (cl < 0.22) continue;
          ctx.fillStyle = `rgba(10,16,32,${(cl * sh.alpha).toFixed(3)})`;
          ctx.fillRect(ox + ix * cellPx + sh.dx, oy + iy * cellPx + sh.dy, cellPx, cellPx);
        }
      }
      ctx.restore();
    }
  }

  // 2. Active planetary storms intersecting this patch
  const storms = stormsInPatch(W, patch);
  if (storms.length) {
    ctx.save();
    for (const st of storms) {
      const cx = ox + (st.ix + 0.5) * cellPx;
      const cy = oy + (st.iy + 0.5) * cellPx;
      const r = st.radiusCells * cellPx;
      ctx.strokeStyle = 'rgba(218,236,255,0.65)';
      ctx.lineWidth = Math.max(1.2, 1.4 * dpr);
      ctx.setLineDash([4 * dpr, 3 * dpr]);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(2 * dpr, cellPx * 0.22), 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = `${Math.max(8, Math.round(9 * dpr))}px ui-monospace, Menlo, monospace`;
      ctx.fillStyle = 'rgba(232,244,255,0.92)';
      ctx.fillText(`${st.name} C${st.cat}`, cx + 4 * dpr, cy - 4 * dpr);
    }
    ctx.restore();
  }

  // 3. Followed herd / lineage badge continuity
  const herds = syncedHerdsInPatch(ENT, patch);
  const followed = herds.find((h) => h.followed);
  if (followed) {
    const hx = ox + (followed.ix + 0.5) * cellPx;
    const hy = oy + (followed.iy + 0.5) * cellPx;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,214,102,0.9)';
    ctx.lineWidth = Math.max(1.2, 1.3 * dpr);
    ctx.beginPath();
    ctx.arc(hx, hy, Math.max(4 * dpr, cellPx * 0.42), 0, Math.PI * 2);
    ctx.stroke();
    if (followed.name) {
      ctx.font = `${Math.max(8, Math.round(9 * dpr))}px ui-monospace, Menlo, monospace`;
      ctx.fillStyle = '#ffe599';
      ctx.fillText(followed.name, hx + 6 * dpr, hy - 4 * dpr);
    }
    ctx.restore();
  }
}

/** Mount / update the Orbit Return Breadcrumb in #localbar without bloating index.html. */
export function syncOrbitBreadcrumb(doc, onReturn) {
  if (!doc) return null;
  const bar = doc.querySelector?.('#localbar .local-tools');
  if (!bar) return null;
  let btn = bar.querySelector?.('[data-orbit-breadcrumb]');
  if (!btn) {
    btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'orbit-breadcrumb';
    btn.setAttribute('data-orbit-breadcrumb', '1');
    btn.addEventListener('click', () => onReturn?.());
    bar.appendChild(btn);
  }
  btn.hidden = !_state.descended;
  btn.textContent = _state.regionName ? `← Orbit · ${_state.regionName}` : '← Return to orbit';
  btn.title = 'Return smoothly to saved orbital vantage (Esc)';
  return btn;
}

export function descentSnapshot() {
  return {
    descended: _state.descended,
    phase: _state.phase,
    originCamDist: _state.originCamDist,
    targetCamDist: _state.targetCamDist,
    focusCell: _state.focusCell,
    regionName: _state.regionName,
    herdId: _state.herdId,
    lineageId: _state.lineageId,
    seaLevel: _state.seaLevel,
  };
}
