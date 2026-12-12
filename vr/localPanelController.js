/** Boot-time wiring for Local Map panel, move pad, touch pinch, pointer & keyboard input.
 *  Extracted from vr/main.js (#18). */

import { clamp, qAxis, qmul, qnorm, showErr } from './math.js';
import { expected } from './sim/report.js';
import { W } from './world.js';
import { freshSeed } from './sim/rng.js';
import { camDistMin } from './sim/plevel.js';
import { followTarget } from './agents.js';
import { canvas, refreshColours, setLocalHover } from './render.js';
import { TOOLS, setTool, activeTool, useToolAt, inspectCell, fingerOfGod, beginToolDrag, moveToolDrag, endToolDrag, undoStroke, redoStroke, setCrustOceanic, setPinpoint, setBrushInvert, BRUSH, previewBrush } from './tools.js';
import { CAM_DIST_MAX } from './sim/eoref.js';
import { bindPlanetKeys, dispatchIntent } from './input.js';
import { trapTab } from './sim/focusTrap.js';
import { beginDescent, returnToOrbit, syncOrbitBreadcrumb } from './sim/descentBridge.js';
import { audioInit, playEvent, audioMute, installDarkAudioBus } from './audio.js';
import { legendEntries, legendKeyAt } from './sim/lifeColour.js';
import { layoutLocalPanel, stepFocus, hoverCellAt, beingAtLocalPixel, LOCAL_SIZES, LOCAL_SIZE_LABELS, LOCAL_SIZE_M, LOCAL_SNAPS, LOCAL_GLOBE, LOCAL_RADII, LOCAL_RADIUS_LABELS, LOCAL_SEEK, LOCAL_SEEK_LABELS, resetFocusCache, localFrameIndex, localFrameLabel } from './localview.js';
import { placeSentence } from './sim/present.js';
import { toolsUnlocked } from './sim/glossary.js';
import { updateHUD } from './hud.js';
import { PHONE_LOCAL_PEEK, isPhone, bindPhoneLocalDrag, clearLocalFreePos } from './phoneLayout.js';

export function wireLocalAndInput(APP) {
  const phone = isPhone();
  // Phone: visible peek (200px) top-right; desktop starts at M.
  APP.S.localSize = phone ? PHONE_LOCAL_PEEK : LOCAL_SIZE_M;
  if (phone) {
    APP.S.localSnap = 'tr';
    APP.S.localSeek = 'stay';
  }
  const localPanel = document.getElementById('localpanel');
  const localCvs = document.getElementById('localview');
  const localLegend = document.getElementById('locallegend');
  const localStatus = document.getElementById('localstatus');
  const mkSeg = (hostId, values, labels, get, set) => {
    const host = document.getElementById(hostId);
    if (!host) return;
    host.innerHTML = '';
    values.forEach((v, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = labels[i];
      b.dataset.v = String(v);
      b.setAttribute('aria-pressed', get() === v ? 'true' : 'false');
      b.onclick = () => {
        set(v);
        [...host.children].forEach((x) =>
          x.setAttribute('aria-pressed', x.dataset.v === String(v) ? 'true' : 'false'));
      };
      host.appendChild(b);
    });
  };
  const syncSegPressed = (hostId, get) => {
    const host = document.getElementById(hostId);
    if (!host) return;
    const cur = String(get());
    [...host.children].forEach((x) =>
      x.setAttribute('aria-pressed', x.dataset.v === cur ? 'true' : 'false'));
  };
  const syncLocalLayout = () => {
    if (APP.S.localExpanded && APP.S.localParked) APP.S.localParked = false;
    layoutLocalPanel(localPanel, localCvs, {
      size: APP.S.localSize,
      snap: APP.S.localSnap,
      expanded: APP.S.localExpanded,
    });
    localPanel?.classList.toggle('parked', !!APP.S.localParked);
    const tag = document.getElementById('localframetag');
    if (tag) tag.textContent = localFrameLabel(APP.S.localSize, APP.S.localExpanded);
    const shrink = document.getElementById('localshrink');
    const grow = document.getElementById('localgrow');
    const fi = localFrameIndex(APP.S.localSize, APP.S.localExpanded);
    if (grow) grow.disabled = isPhone()
      ? !!APP.S.localExpanded
      : fi >= LOCAL_SIZES.length;
    if (shrink) shrink.disabled = isPhone()
      ? !!APP.S.localParked
      : (fi <= 0 && !!APP.S.localParked);
    const park = document.getElementById('localpark');
    if (park) park.disabled = !!APP.S.localParked;
    syncSegPressed('localSize', () => APP.S.localSize);
    placeLocalBarOverflow();
    requestAnimationFrame(() => placeLocalBarOverflow());
    if (APP._playtest && APP.S.localExpanded) APP._playtest.noteDescend();
    APP.syncPhoneLocalChrome();
    APP.syncChromeFabs();
    if (APP.S.localExpanded || isPhone()) refreshColours(1);
  };
  APP.applyLocalLayout = syncLocalLayout;
  /** Park bar controls into ⋯ when the panel is too narrow; restore when it grows. */
  const placeLocalBarOverflow = () => {
    const tools = document.querySelector('#localbar .local-tools');
    const moreBtn = document.getElementById('localmorebtn');
    const radius = document.getElementById('localRadius');
    const move = document.getElementById('localMove');
    const sepZoom = document.getElementById('localSepZoom');
    const sepMove = document.getElementById('localSepMove');
    const radiusWrap = document.getElementById('localRadiusMoreWrap');
    const moveWrap = document.getElementById('localMoveMoreWrap');
    if (!tools || !moreBtn || !radius || !move || !radiusWrap || !moveWrap) return;

    // Phone peek: keep nudge in the bar — drag-pan is primary but the pad helps precision.
    if (localPanel?.classList.contains('phone-peek')) {
      if (sepZoom) {
        tools.insertBefore(sepZoom, moreBtn);
        sepZoom.hidden = false;
      }
      tools.insertBefore(radius, moreBtn);
      radiusWrap.hidden = true;
      if (sepMove) {
        tools.insertBefore(sepMove, moreBtn);
        sepMove.hidden = false;
      }
      tools.insertBefore(move, moreBtn);
      moveWrap.hidden = true;
      moreBtn.dataset.packed = 'false';
      moreBtn.title = 'snap · globe';
      const more = document.getElementById('localmore');
      const bar = document.getElementById('localbar');
      if (more && bar) more.style.top = `${Math.ceil(bar.offsetHeight * 0.5 + 6)}px`;
      return;
    }

    const chrome = localPanel?.dataset.chrome || 'map';
    const tight = chrome === 'icon' || chrome === 'chip';
    const fits = () => !tight && tools.scrollWidth <= tools.clientWidth + 1;

    // Prefer everything in the bar (roomiest first).
    if (sepZoom) {
      tools.insertBefore(sepZoom, moreBtn);
      sepZoom.hidden = false;
    }
    tools.insertBefore(radius, moreBtn);
    radiusWrap.hidden = true;
    if (sepMove) {
      tools.insertBefore(sepMove, moreBtn);
      sepMove.hidden = false;
    }
    tools.insertBefore(move, moreBtn);
    moveWrap.hidden = true;

    // Drop nudge first — it's the tallest / widest secondary control.
    if (!fits()) {
      moveWrap.appendChild(move);
      moveWrap.hidden = false;
      if (sepMove) sepMove.hidden = true;
    }
    // Then zoom chips if still tight (APP.S / icon / chip).
    if (!fits()) {
      radiusWrap.appendChild(radius);
      radiusWrap.hidden = false;
      if (sepZoom) sepZoom.hidden = true;
    }

    const packed = !moveWrap.hidden || !radiusWrap.hidden;
    moreBtn.dataset.packed = packed ? 'true' : 'false';
    const bits = [];
    if (!radiusWrap.hidden) bits.push('zoom');
    if (!moveWrap.hidden) bits.push('nudge');
    bits.push('snap', 'globe');
    moreBtn.title = bits.join(' · ');

    // Keep more panel under the (now shorter) bar when nudge left it.
    const more = document.getElementById('localmore');
    const bar = document.getElementById('localbar');
    // Bar straddles the panel top (translateY -50%), so its visual bottom is ~half height.
    if (more && bar) more.style.top = `${Math.ceil(bar.offsetHeight * 0.5 + 6)}px`;
  };
  const stepLocalFrame = (dir) => {
    if (isPhone() && APP.stepPhoneLocalFrame(dir)) return;
    if (APP.S.localParked && dir > 0) {
      APP.unparkLocalMap();
      return;
    }
    const max = LOCAL_SIZES.length; // last index = full
    let i = localFrameIndex(APP.S.localSize, APP.S.localExpanded);
    /* Phone / quick tuck: from Full, one − jumps straight to the icon peek
       instead of walking XL→L→… — the globe should come back fast. */
    if (dir < 0 && APP.S.localExpanded && (isPhone() || dir === -2)) {
      APP.tuckLocalMap();
      return;
    }
    if (dir < 0 && !APP.S.localExpanded && i <= 0) {
      APP.parkLocalMap();
      return;
    }
    const step = dir === -2 ? -1 : dir;
    const next = Math.max(0, Math.min(max, i + step));
    if (next === i) return;
    if (next >= LOCAL_SIZES.length) {
      if (APP.S.localParked) APP.unparkLocalMap();
      APP.S.localExpanded = true;
      const focus = APP.S.focusCell ?? APP.S.pinCell ?? APP.S.kbCursor ?? APP.S._localFocus ?? 0;
      const last = W.receipts?.[W.receipts.length - 1]?.tool;
      beginDescent(APP.S, W, { focusCell: focus, regionName: placeSentence(focus) });
      syncOrbitBreadcrumb(document, () => { APP.S.localExpanded = false; returnToOrbit(APP.S); syncOrbitBreadcrumb(document); syncLocalLayout(); APP.syncChromeFabs(); });
      APP.armLocalCue(focus, last);
    } else {
      if (APP.S.localExpanded) { returnToOrbit(APP.S); syncOrbitBreadcrumb(document); }
      APP.S.localExpanded = false;
      APP.S.localSize = LOCAL_SIZES[next];
    }
    syncLocalLayout();
    APP.syncChromeFabs();
  };
  if (localLegend) {
    let legendKind = null;
    const fillLocalLegend = () => {
      const kind = W._planetKind || 'earth';
      if (kind === legendKind && localLegend.children.length) return;
      legendKind = kind;
      localLegend.innerHTML = '';
      for (const e of legendEntries(W)) {
        const el = document.createElement('span');
        el.className = 'leg';
        el.dataset.key = e.id;
        el.dataset.tip = e.tip || e.label;
        el.title = el.dataset.tip;
        const sw = document.createElement('i');
        sw.style.background = `rgb(${e.rgb[0]},${e.rgb[1]},${e.rgb[2]})`;
        el.appendChild(sw);
        el.appendChild(document.createTextNode(e.label));
        el.addEventListener('pointerenter', () => {
          APP.S.localLegendLock = e.id;
          APP.S.localHoverKey = e.id;
        });
        el.addEventListener('pointerleave', () => {
          if (APP.localKeyOpen()) return;
          if (APP.S.localLegendLock === e.id) APP.S.localLegendLock = null;
        });
        el.addEventListener('click', () => APP.openLocalKey(e.id));
        localLegend.appendChild(el);
      }
    };
    fillLocalLegend();
    APP.syncLocalChrome = (patch, hoverKey) => {
    fillLocalLegend();
    if (localLegend) {
      const n = Math.max(1, patch?.status?.nCells || 1);
      const shares = patch?.status?.shares || {};
      const ranked = patch?.status?.census?.ranked || [];
      const rankOf = Object.fromEntries(ranked.map((e, i) => [e.id, i]));
      const hasCensus = !!(patch?.status?.census && !patch?.status?.net);
      const chrome = localPanel?.dataset.chrome || 'map';
      const maxLegs = chrome === 'chip' ? 6 : 14;
      const keep = new Set();
      for (const e of ranked) {
        if (keep.size >= maxLegs) break;
        if (((shares[e.id] || 0) / n) * 100 >= 1) keep.add(e.id);
      }
      for (const el of localLegend.children) {
        const k = el.dataset.key;
        const on = hoverKey && k === hoverKey;
        const share = (shares[k] || 0) / n;
        const pct = Math.round(share * 100);
        const present = pct >= 1;
        el.hidden = hasCensus && !on && (!present || !keep.has(k));
        el.style.order = String(rankOf[k] ?? 99);
        el.classList.toggle('on', !!on);
        el.classList.toggle('dim', !!(hoverKey && !on && present));
        el.style.setProperty('--share', share.toFixed(3));
        let num = el.querySelector('.leg-n');
        if (!num) {
          num = document.createElement('span');
          num.className = 'leg-n';
          el.appendChild(num);
        }
        // Fixed-width pct so chips don't reflow as 1% ↔ 11% ↔ 100%.
        num.textContent = present ? `${String(pct).padStart(2, '\u2007')}%` : '';
        const tip = el.dataset.tip || k;
        el.title = present ? `${tip} · ${pct}% of this window` : tip;
      }
    }
    if (localStatus && patch?.status) {
      const st = patch.status;
      const chip = localPanel?.dataset.chrome === 'chip';
      const bit = (k, v) =>
        `<span class="st" data-k="${k}"><em>${k}</em><b>${v}</b></span>`;
      const censusLine = chip
        ? [st.census?.coverLine, st.census?.guildLine, st.census?.critterLine]
            .filter(Boolean).join(' · ').split(' · ').slice(0, 4).join(' · ')
        : st.census?.line;
      localStatus.innerHTML = [
        censusLine ? bit('in', censusLine) : '',
        bit('here', st.place || (st.pinned ? 'pinned' : 'live')),
        !chip && !st.pinned && st.seek === 'life' ? bit('track', st.why || 'life') : '',
        st.scaleKm ? bit('view', `~${st.scaleKm} km`) : bit('view', `${st.side}×${st.side}`),
        !chip && (st.water && st.water !== 'dry' && st.water !== 'ice' ? bit('flow', st.water) : (st.rivers ? bit('flow', 'rivers') : '')),
        st.day ? bit('light', APP.S.dayWatch ? 'a day' : (st.moonlit ? 'moonlit' : st.day)) : '',
        !chip && st.behind ? bit('look', 'far side') : '',
        !chip && st.whisper ? bit('then', st.whisper) : '',
        !chip && APP.S.follow?.name ? bit('who', APP.S.follow.name + (APP.S.follow.behav ? ' · ' + APP.S.follow.behav : '')) : '',
      ].filter(Boolean).join('');
      localStatus.title = [
        st.census?.line ? `In view: ${st.census.line}` : '',
        st.place,
        st.pinned ? 'Pinned' : (st.seek === 'life' ? (st.why ? `Touring ${st.why}` : 'Hunting recent life') : 'Live focus'),
        `Cell ${st.cell}`,
        st.label ? `Life: ${st.label}` : '',
        st.biome ? `Biome: ${st.biome}` : '',
        st.scaleNamed ? `Window ~${st.scaleKm} km${st.scaleNamed.startsWith('≈') ? ` (${st.scaleNamed} scale)` : ` · ${st.scaleNamed}`}` : '',
        st.cellKm ? `Cell ~${st.cellKm} km` : '',
        APP.S.follow?.name ? `Following ${APP.S.follow.name}` : '',
      ].filter(Boolean).join(' · ');
      localStatus.classList.toggle('pinned', !!st.pinned);
      localPanel?.setAttribute('data-light', st.moonlit ? 'moonlit' : (st.day || ''));
      localPanel?.classList.toggle('behind', !!st.behind);
      localPanel?.classList.toggle('daywatch', !!APP.S.dayWatch);
    }
    const card = document.getElementById('lifecard');
    if (card) {
      const f = APP.S.follow;
      if (f?.name) {
        card.hidden = false;
        card.querySelector('.lc-kicker').textContent = f.behav === 'flee' ? 'fleeing' : 'following';
        card.querySelector('.lc-name').textContent = f.name;
        const bits = [f.behav, f.kind === 5 ? 'settler' : null].filter(Boolean);
        card.querySelector('.lc-meta').textContent = bits.join(' · ');
      } else {
        card.hidden = true;
      }
    }
  };
  }
  mkSeg('localSnap', LOCAL_SNAPS, ['TL', 'TR', 'BL', 'BR'],
    () => APP.S.localSnap,
    (v) => {
      APP.S.localSnap = v;
      clearLocalFreePos();
      syncLocalLayout();
    });
  mkSeg('localGlobe', LOCAL_GLOBE, ['Off', 'Rim', 'Wash', 'Both'],
    () => APP.S.localGlobe,
    (v) => {
      APP.S.localGlobe = v;
      refreshColours(1);
    });
  mkSeg('localSeek', LOCAL_SEEK, LOCAL_SEEK_LABELS,
    () => APP.S.localSeek,
    (v) => {
      APP.S.localSeek = v;
      resetFocusCache();
      if (v === 'life') {
        APP.S.follow = null;
        clearLocalPin();
      } else if (APP.S._localFocus >= 0) {
        pinLocal(APP.S._localFocus);
      }
      const auto = document.querySelector('#localMove [data-auto]');
      if (auto) auto.title = v === 'life' ? 'Hunt recent life — release pin' : 'Stay — densest life';
    });
  APP.syncSeekSeg = () => syncSegPressed('localSeek', () => APP.S.localSeek);
  mkSeg('localRadius', LOCAL_RADII, LOCAL_RADIUS_LABELS,
    () => APP.S.localRadius,
    (v) => { APP.S.localRadius = v; refreshColours(1); });
  // Optional size chips if host still present (⋯ used to have them)
  mkSeg('localSize', LOCAL_SIZES, LOCAL_SIZE_LABELS,
    () => APP.S.localSize,
    (v) => { APP.S.localExpanded = false; APP.S.localSize = v; syncLocalLayout(); });
  syncLocalLayout();
  bindPhoneLocalDrag(localPanel, document.getElementById('localbar'), {
    onSnap: (snap) => {
      APP.S.localSnap = snap;
      clearLocalFreePos();
      syncLocalLayout();
    },
  });
  {
    let shrinkTapAt = 0;
    document.getElementById('localshrink')?.addEventListener('click', () => {
      const now = performance.now();
      if (now - shrinkTapAt < 320) {
        APP.tuckLocalMap();
        shrinkTapAt = 0;
        return;
      }
      shrinkTapAt = now;
      stepLocalFrame(-1);
    });
  }
  document.getElementById('localgrow')?.addEventListener('click', () => stepLocalFrame(1));
  document.getElementById('localpark')?.addEventListener('click', () => APP.tuckLocalMap());
  document.getElementById('localmaptoggle')?.addEventListener('click', (e) => {
    e.stopPropagation();
    stepLocalFrame(APP.S.localExpanded ? -1 : 1);
  });
  document.getElementById('localfab')?.addEventListener('click', () => APP.unparkLocalMap());
  document.getElementById('localframetag')?.addEventListener('click', () => {
    if (APP.S.localParked) { APP.unparkLocalMap(); return; }
    if (isPhone()) {
      stepLocalFrame(APP.S.localExpanded ? -1 : 1);
      return;
    }
    const i = localFrameIndex(APP.S.localSize, APP.S.localExpanded);
    if (i >= LOCAL_SIZES.length) {
      APP.S.localExpanded = false;
      APP.S.localSize = LOCAL_SIZES[0];
      syncLocalLayout();
      APP.syncChromeFabs();
    } else {
      stepLocalFrame(1);
    }
  });
  document.getElementById('localmorebtn')?.addEventListener('click', () => {
    const box = document.getElementById('localmore');
    const btn = document.getElementById('localmorebtn');
    const on = !box?.classList.contains('open');
    box?.classList.toggle('open', on);
    btn?.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  window.addEventListener('resize', () => {
    syncLocalLayout();
  });

  const pinLocal = (cell) => {
    if (cell == null || cell < 0) return;
    APP.S.localPin = cell | 0;
    APP.requestFace(cell);
    if (APP.S.localGlobe === 'wash' || APP.S.localGlobe === 'both') refreshColours(1);
  };
  const clearLocalPin = () => {
    APP.S.localPin = -1;
    APP.S.follow = null;
    resetFocusCache();
    if (APP.S.localGlobe === 'wash' || APP.S.localGlobe === 'both') refreshColours(1);
  };
  const nudgeLocal = (dx, dy) => {
    const base = APP.S.localPin >= 0 ? APP.S.localPin : APP.S._localFocus;
    if (base < 0) return;
    pinLocal(stepFocus(base, dx, dy));
  };
  const stepLocalZoom = (dir) => {
    const i = LOCAL_RADII.indexOf(APP.S.localRadius);
    const fallback = Math.max(0, LOCAL_RADII.indexOf(8));
    const ni = Math.max(0, Math.min(LOCAL_RADII.length - 1, (i < 0 ? fallback : i) + dir));
    if (LOCAL_RADII[ni] === APP.S.localRadius) return;
    APP.S.localRadius = LOCAL_RADII[ni];
    syncSegPressed('localRadius', () => APP.S.localRadius);
    refreshColours(1);
  };

  // Move pad
  const moveHost = document.getElementById('localMove');
  if (moveHost) {
    const mk = (label, fn, title) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      if (title) b.title = title;
      b.onclick = fn;
      moveHost.appendChild(b);
      return b;
    };
    mk('↖', () => nudgeLocal(-1, -1));
    mk('↑', () => nudgeLocal(0, -1));
    mk('↗', () => nudgeLocal(1, -1));
    mk('←', () => nudgeLocal(-1, 0));
    const auto = mk('·', clearLocalPin, APP.S.localSeek === 'life' ? 'Hunt recent life — release pin' : 'Stay — densest life');
    auto.dataset.auto = '1';
    auto.textContent = 'A';
    mk('→', () => nudgeLocal(1, 0));
    mk('↙', () => nudgeLocal(-1, 1));
    mk('↓', () => nudgeLocal(0, 1));
    mk('↘', () => nudgeLocal(1, 1));
    placeLocalBarOverflow();
  }

  localPanel?.addEventListener('transitionend', (e) => {
    if (e.target !== localPanel) return;
    if (e.propertyName === 'width' || e.propertyName === 'transform' || e.propertyName === 'max-height') {
      placeLocalBarOverflow();
    }
  });

  // Drag / click the flat map to move the window across the globe
  let localDrag = null;
  let localAccX = 0, localAccY = 0;
  localCvs.style.cursor = 'crosshair';
  localCvs.addEventListener('contextmenu', (e) => e.preventDefault());
  localCvs.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const rect = localCvs.getBoundingClientRect();
    const cssX = e.clientX - rect.left;
    const cssY = e.clientY - rect.top;
    const c = hoverCellAt(APP.S._localPatch, cssX, cssY);
    const tool = TOOLS.find((t) => t.id === activeTool);
    const paint = APP.S.canvasMode || e.button === 2 || (e.altKey && activeTool !== 'inspect');
    if (paint && c >= 0) {
      setPinpoint(true);
      setCrustOceanic(activeTool === 'crust' && e.shiftKey);
      setBrushInvert(e.altKey && (activeTool === 'raise' || activeTool === 'lower'));
      if (tool?.drag) {
        const r = beginToolDrag(c);
        if (r?.ok) {
          APP.S.toolDrag = true;
          localDrag = { paint: true, x: e.clientX, y: e.clientY, moved: false };
          localCvs.setPointerCapture(e.pointerId);
          APP.onToolResult(r);
          return;
        }
      }
      dispatchIntent('act', { cell: c, opts: { oceanic: e.shiftKey } }, 'pointer');
      return;
    }
    if (APP.S.canvasMode) return;
    localCvs.setPointerCapture(e.pointerId);
    localCvs.style.cursor = 'grabbing';
    const base = APP.S.localPin >= 0 ? APP.S.localPin : APP.S._localFocus;
    localDrag = { x: e.clientX, y: e.clientY, moved: false, startPin: base };
    localAccX = 0; localAccY = 0;
  });
  localCvs.addEventListener('pointermove', (e) => {
    const rect = localCvs.getBoundingClientRect();
    const cssX = e.clientX - rect.left;
    const cssY = e.clientY - rect.top;
    if (!localDrag) {
      const c = hoverCellAt(APP.S._localPatch, cssX, cssY);
      APP.S.localHoverCell = c;
      setLocalHover(c);
      if (!APP.S.localLegendLock) {
        APP.S.localHoverKey = c >= 0 ? legendKeyAt(W, c) : null;
      }
      if (activeTool !== 'inspect') {
        setPinpoint(true);
        if (c >= 0) previewBrush(c);
        else { BRUSH.preview = []; BRUSH.previewCenter = -1; }
      }
      localCvs.style.cursor = beingAtLocalPixel(APP.S._localPatch, cssX, cssY) ? 'pointer' : 'crosshair';
      return;
    }
    if (localDrag.paint) {
      const c = hoverCellAt(APP.S._localPatch, cssX, cssY);
      APP.S.localHoverCell = c;
      if (c >= 0 && APP.S.toolDrag) moveToolDrag(c);
      return;
    }
    const dx = e.clientX - localDrag.x;
    const dy = e.clientY - localDrag.y;
    const dragMin = phone ? 3 : 5;
    if (!localDrag.moved && Math.hypot(dx, dy) < dragMin) return;
    localDrag.moved = true;
    const lay = APP.S._localPatch?.layout;
    const panK = phone ? 0.62 : 1;
    const cellCss = (lay ? lay.cellPx / (lay.dpr || 1) : 12) * panK;
    localAccX += dx;
    localAccY += dy;
    localDrag.x = e.clientX;
    localDrag.y = e.clientY;
    const stepsX = Math.trunc(localAccX / cellCss);
    const stepsY = Math.trunc(localAccY / cellCss);
    if (!stepsX && !stepsY) return;
    localAccX -= stepsX * cellCss;
    localAccY -= stepsY * cellCss;
    // Drag map content with the pointer (grab-and-slide)
    const next = stepFocus(APP.S.localPin >= 0 ? APP.S.localPin : localDrag.startPin, -stepsX, -stepsY);
    pinLocal(next);
  });
  localCvs.addEventListener('pointerleave', () => {
    if (localDrag) return;
    APP.S.localHoverCell = -1;
    if (!APP.S.localLegendLock) APP.S.localHoverKey = null;
  });
  const endLocalDrag = (e) => {
    if (!localDrag) return;
    localCvs.style.cursor = 'crosshair';
    if (localDrag.paint) {
      if (APP.S.toolDrag) endToolDrag();
      APP.S.toolDrag = false;
      setBrushInvert(false);
      localDrag = null;
      refreshColours(1);
      return;
    }
    if (!localDrag.moved) {
      const rect = localCvs.getBoundingClientRect();
      const cssX = e.clientX - rect.left;
      const cssY = e.clientY - rect.top;
      const who = beingAtLocalPixel(APP.S._localPatch, cssX, cssY);
      if (who && !who.dead) {
        APP.S.follow = who;
        pinLocal(who.cell);
        showErr(who.name ? `Following ${who.name}` : 'Following');
      } else {
        const c = hoverCellAt(APP.S._localPatch, cssX, cssY);
        if (c >= 0) {
          pinLocal(c);
          if (activeTool === 'inspect') {
            APP.S.inspect = inspectCell(c);
            updateHUD();
          }
        }
      }
    }
    localDrag = null;
  };
  localCvs.addEventListener('pointerup', endLocalDrag);
  localCvs.addEventListener('pointercancel', () => { localDrag = null; localCvs.style.cursor = 'crosshair'; });
  localCvs.addEventListener('dblclick', (e) => {
    if (isPhone()) {
      e.preventDefault();
      stepLocalFrame(APP.S.localExpanded ? -1 : 1);
      return;
    }
    if (localPanel?.dataset.chrome !== 'icon') return;
    e.preventDefault();
    stepLocalFrame(1);
  });
  localPanel?.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.altKey || e.metaKey) {
      stepLocalFrame(e.deltaY > 0 ? -1 : 1);
      return;
    }
    stepLocalZoom(e.deltaY > 0 ? 1 : -1);
  }, { passive: false });

  /* M22 — pinch-and-step on touch: pinch-out descends / grows local, pinch-in steps back.
   * Button equivalents: local +/− and keyboard Enter / Esc (M24). */
  const _pinchPts = new Map();
  let _pinchD0 = null;
  let _pinchArmed = false;
  const pinchDist = () => {
    if (_pinchPts.size < 2) return null;
    const [a, b] = [..._pinchPts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const pinchMid = () => {
    const pts = [..._pinchPts.values()];
    if (pts.length < 2) return { x: 0, y: 0 };
    return { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
  };
  canvas.addEventListener('touchstart', (e) => {
    for (const t of e.changedTouches) _pinchPts.set(t.identifier, { x: t.clientX, y: t.clientY });
    if (_pinchPts.size >= 2) {
      _pinchD0 = pinchDist();
      _pinchArmed = true;
      APP.dragging = false;
      panning = false;
    }
  }, { passive: true });
  canvas.addEventListener('touchmove', (e) => {
    for (const t of e.changedTouches) {
      if (_pinchPts.has(t.identifier)) _pinchPts.set(t.identifier, { x: t.clientX, y: t.clientY });
    }
    if (!_pinchArmed || _pinchPts.size < 2 || !_pinchD0) return;
    const d = pinchDist();
    if (d == null) return;
    const ratio = d / _pinchD0;
    if (ratio > 1.22) {
      e.preventDefault();
      _pinchD0 = d;
      _pinchArmed = false;
      const mid = pinchMid();
      const cell = APP.S.focusCell ?? APP.S.pinCell ?? APP.S.kbCursor ?? APP.desktopPick(mid.x, mid.y);
      if (!APP.S.localExpanded) {
        if (cell != null && cell >= 0) APP.lookAtCell(cell, { ms: 1400, descend: true, zoom: true });
        APP.S.localExpanded = true;
        const reduce = typeof matchMedia === 'function'
          && matchMedia('(prefers-reduced-motion: reduce)').matches;
        const focus = (cell != null && cell >= 0)
          ? cell
          : (APP.S.focusCell ?? APP.S.pinCell ?? APP.S.kbCursor ?? 0);
        beginDescent(APP.S, W, { focusCell: focus, reducedMotion: reduce });
        syncOrbitBreadcrumb(document, () => {
          APP.S.localExpanded = false;
          returnToOrbit(APP.S, { reducedMotion: reduce });
          syncOrbitBreadcrumb(document);
          try { APP.applyLocalLayout(); } catch { expected('ORR-EXPECTED-LAYOUT', 'local layout'); }
          APP.syncChromeFabs();
        });
        try { APP.applyLocalLayout(); } catch { expected('ORR-EXPECTED-LAYOUT', 'local layout'); }
        const last = W.receipts?.[W.receipts.length - 1]?.tool;
        APP.armLocalCue?.(focus, last);
        dispatchIntent('descend', { cell: focus, via: 'pinch' }, 'touch');
        APP.announcePlanet('Pinch descend — local map');
        showErr('Pinched in — Esc or pinch-in to step back');
      } else {
        stepLocalFrame(1);
      }
    } else if (ratio < 0.82) {
      e.preventDefault();
      _pinchD0 = d;
      _pinchArmed = false;
      if (APP.S.localExpanded) stepLocalFrame(-1);
      else stepLocalZoom(1);
    }
  }, { passive: false });
  const endPinch = (e) => {
    for (const t of e.changedTouches) _pinchPts.delete(t.identifier);
    if (_pinchPts.size < 2) {
      _pinchD0 = null;
      _pinchArmed = false;
    }
  };
  canvas.addEventListener('touchend', endPinch, { passive: true });
  canvas.addEventListener('touchcancel', endPinch, { passive: true });

  canvas.addEventListener('pointerdown', (e) => {
    try { canvas.focus({ preventScroll: true }); } catch { try { canvas.focus(); } catch { expected('ORR-EXPECTED-FOCUS', 'canvas'); } }
    audioInit();
    installDarkAudioBus();
    if (APP.TABLE.enabled) {
      const slot = APP.desktopTablePick(e.clientX, e.clientY);
      if (slot) {
        APP.loadTableSlot(slot);
        e.preventDefault();
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      const cell = APP.desktopPick(e.clientX, e.clientY);
      if (cell != null && cell >= 0) {
        pinLocal(cell);
        e.preventDefault();
        return;
      }
    }
    // Shift-drag / middle-mouse: slide the globe aside so the map can breathe.
    if (e.button === 1 || (e.shiftKey && !e.altKey && e.button === 0)) {
      panning = true;
      lastX = e.clientX;
      lastY = e.clientY;
      APP.S.angVel[0] = 0;
      APP.S.angVel[1] = 0;
      canvas.style.cursor = 'grabbing';
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    if (e.button === 2 || e.altKey || (activeTool !== 'inspect' && !e.shiftKey)) {
      const cell = APP.desktopPick(e.clientX, e.clientY);
      if (activeTool === 'buster') {
        APP.startCommitHold(cell);
        return;
      }
      if (activeTool === 'meteor') {
        dispatchIntent('act', {
          cell,
          opts: {
            mass: 0.8 + (W.rngGod?.() ?? 0.5) * 0.6,
            velocity: 0.7 + (W.rngGod?.() ?? 0.5) * 0.5,
            angle: 30 + (W.rngGod?.() ?? 0.5) * 50,
          },
        }, 'pointer');
      } else if (e.altKey && (activeTool === 'inspect' || !TOOLS.find((t) => t.id === activeTool)?.drag)) {
        fingerOfGod(cell, e.shiftKey ? 'delete' : 'boost');
        playEvent('seed', 0.5);
      } else {
        const tool = TOOLS.find((t) => t.id === activeTool);
        setPinpoint(false);
        setBrushInvert(e.altKey && (activeTool === 'raise' || activeTool === 'lower'));
        if (tool?.drag && cell >= 0) {
          setCrustOceanic(activeTool === 'crust' && e.shiftKey);
          const r = beginToolDrag(cell);
          if (r?.ok) { APP.S.toolDrag = true; canvas.setPointerCapture(e.pointerId); }
          else dispatchIntent('act', { cell, opts: { oceanic: e.shiftKey } }, 'pointer');
        } else {
          dispatchIntent('act', { cell, opts: { oceanic: e.shiftKey } }, 'pointer');
        }
      }
      return;
    }
    APP.dragging = true;
    lastX = e.clientX; lastY = e.clientY;
    canvas._spinStartX = e.clientX;
    canvas._spinStartY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointerup', (e) => {
    if (APP.S.toolDrag) { endToolDrag(); APP.S.toolDrag = false; setBrushInvert(false); refreshColours(1); }
    if (APP.S.commitHold) APP.cancelCommitHold(false);
    if (panning) {
      panning = false;
      canvas.style.cursor = '';
    }
    if (APP.dragging && activeTool === 'inspect' && e) {
      const dist = Math.hypot(e.clientX - (canvas._spinStartX || 0), e.clientY - (canvas._spinStartY || 0));
      if (dist > 22 && APP.S.lessonId === 'hold-earth') APP.S._lessonSpun = true;
      if (dist < 6) {
        const cell = APP.desktopPick(e.clientX, e.clientY);
        if (cell != null && cell >= 0) {
          pinLocal(cell);
          dispatchIntent('act', { cell }, 'pointer');
        }
      }
    }
    APP.dragging = false;
  });
  canvas.addEventListener('dblclick', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const cell = APP.desktopPick(e.clientX, e.clientY);
    if (Math.abs(APP.S.camPanX) > 1e-4 || Math.abs(APP.S.camPanY) > 1e-4) {
      if (cell == null || cell < 0) APP.resetCamPan();
      else APP.lookAtCell(cell);
      return;
    }
    if (cell == null || cell < 0) return;
    APP.lookAtCell(cell);
  });
  canvas.addEventListener('pointercancel', () => {
    panning = false;
    APP.dragging = false;
    canvas.style.cursor = '';
  });
  canvas.addEventListener('pointermove', (e) => {
    if (APP.S.toolDrag) {
      const cell = APP.desktopPick(e.clientX, e.clientY);
      if (cell >= 0) { moveToolDrag(cell); refreshColours(0.4); }
      return;
    }
    if (panning) {
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      APP.panGlobe(dx, dy);
      dispatchIntent('pan', { dx, dy }, 'pointer');
      lastX = e.clientX;
      lastY = e.clientY;
      return;
    }
    if (!APP.dragging) {
      setPinpoint(false);
      const cell = APP.desktopPick(e.clientX, e.clientY);
      setLocalHover(cell);
      const tool = TOOLS.find((t) => t.id === activeTool);
      if (cell >= 0 && (tool?.drag || tool?.group === 'dis' || tool?.id === 'seedGuild' || tool?.id === 'seed')) {
        previewBrush(cell);
      } else {
        BRUSH.preview = [];
        BRUSH.previewCenter = -1;
      }
      APP.requestPreview();
      return;
    }
    const dx = (e.clientX - lastX) / 220, dy = (e.clientY - lastY) / 220;
    lastX = e.clientX; lastY = e.clientY;
    // Angular momentum. Item 11.
    APP.S.angVel[0] = APP.S.angVel[0] * 0.4 + dy * 0.6;
    APP.S.angVel[1] = APP.S.angVel[1] * 0.4 + dx * 0.6;
    qAxis(APP.tmpQ, 0, 1, 0, dx); qmul(APP.S.q, APP.tmpQ, APP.S.q);
    qAxis(APP.tmpQ, 1, 0, 0, dy); qmul(APP.S.q, APP.tmpQ, APP.S.q);
    qnorm(APP.S.q);
    dispatchIntent('spin', { dx, dy }, 'pointer');
  });
  canvas.addEventListener('auxclick', (e) => {
    if (e.button === 1) e.preventDefault();
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = 1 + Math.sign(e.deltaY) * (APP.S.camDist > 8 ? 0.14 : 0.09);
    dispatchIntent('zoom', { factor, dir: Math.sign(e.deltaY) }, 'pointer');
  }, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  bindPlanetKeys(window, {
    planetCanvasFocused: APP.planetCanvasFocused,
    localActive: () => !!(APP.S.localExpanded || APP.S.localPin >= 0),
    spinPlanet: APP.spinPlanet,
    zoomPlanet: APP.zoomPlanet,
    zoomByFactor: (factor) => {
      APP.S.camDist = clamp(APP.S.camDist * factor, camDistMin(W), CAM_DIST_MAX);
    },
    panGlobe: APP.panGlobe,
    moveKbCursor: APP.moveKbCursor,
    descendKeyboard: APP.descendKeyboard,
    applyToolAtKbCursor: APP.applyToolAtKbCursor,
    nudgeLocal,
    adoptTool: APP.adoptTool,
    announcePlanet: APP.announcePlanet,
    toolsUnlocked,
    W,
    TOOLS,
    handleEscape(e) {
      audioInit();
      installDarkAudioBus();
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return true;
      if (e.key !== 'Escape') return false;
      if (isPhone() && document.getElementById('dock')?.classList.contains('is-open')) {
        e.preventDefault();
        APP.setPhoneDock(false);
        return true;
      }
      if (APP.S.originSketch) {
        e.preventDefault();
        APP.skipOriginCeremony();
        return true;
      }
      if (APP.doorIsOpen()) {
        e.preventDefault();
        void APP.startLesson('hold-earth');
        return true;
      }
      if (APP.localKeyOpen()) {
        e.preventDefault();
        APP.closeLocalKey();
        return true;
      }
      const kbdSheet = document.getElementById('kbdSheet');
      if (kbdSheet && !kbdSheet.hidden) {
        e.preventDefault();
        APP.closeKbdSheet();
        return true;
      }
      const cat = document.getElementById('catpanel');
      if (cat?.classList.contains('open')) {
        e.preventDefault();
        cat.classList.remove('open');
        document.getElementById('catbtn')?.setAttribute('aria-pressed', 'false');
        APP.restoreOverlayFocus();
        return true;
      }
      const land = document.getElementById('landpick');
      if (land?.classList.contains('open')) {
        e.preventDefault();
        APP.closeLandPicker();
        return true;
      }
      const lim = document.querySelector('.limits-sheet-host');
      if (lim) {
        e.preventDefault();
        lim.remove();
        return true;
      }
      if (APP.S.localExpanded) {
        e.preventDefault();
        stepLocalFrame(-1);
        return true;
      }
      return false;
    },
    handleGlobal(e) {
      audioInit();
      installDarkAudioBus();
      const overlay = APP.activeOverlayRoot();
      if (overlay && trapTab(overlay, e)) return;
      if ((e.key === '?' && e.shiftKey) || (e.key === '/' && e.shiftKey)) {
        e.preventDefault();
        const sheet = document.getElementById('kbdSheet');
        if (sheet?.hidden === false) APP.closeKbdSheet();
        else APP.openKbdSheet();
        return;
      }
      if (e.key === '?' && !e.shiftKey) {
        e.preventDefault();
        APP.onTourButton();
        return;
      }
      const onPlanet = APP.planetCanvasFocused();
      if (e.key === 'Home') {
        e.preventDefault();
        APP.resetCamPan();
        dispatchIntent('recenter', {}, 'keyboard');
        return;
      }
      if (e.key === '[' || e.key === ']') {
        e.preventDefault();
        APP.stepCatalogueWorld(e.key === ']' ? 1 : -1);
        return;
      }
      if (e.key >= '1' && e.key <= '5') APP.setRuleset(+e.key - 1);
      else if (e.key === 'r' || e.key === 'R') APP.runGenerate(freshSeed(), W.rule);
      else if (e.key === ' ') { e.preventDefault(); APP.togglePause(); }
      else if (e.key === ',' || e.key === '<') {
        e.preventDefault();
        APP.applyTimeRate(-1);
      }
      else if (e.key === '.' || e.key === '>') {
        e.preventDefault();
        APP.applyTimeRate(1);
      }
      else if ((e.key === 'z' || e.key === 'Z') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        const r = e.shiftKey ? redoStroke() : undoStroke();
        if (r) { showErr(r.note); refreshColours(1); APP.needGeom(); APP.refreshLayerPanel(); }
      }
      else if (e.shiftKey && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        const on = audioMute();
        showErr(on ? 'Sound off' : 'Sound on');
      }
      else if (e.shiftKey && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        if (APP.S.follow) { APP.S.follow = null; showErr('Released'); }
        else {
          const t = followTarget();
          if (t) {
            APP.S.follow = t;
            pinLocal(t.cell);
            showErr(t.name ? `Following ${t.name}` : 'Following');
          }
        }
      }
      else if (e.shiftKey && (e.key === 'd' || e.key === 'D')) {
        e.preventDefault();
        APP.setDayWatch(!APP.S.dayWatch);
      }
      else if (!onPlanet && (e.key === '+' || e.key === '=')) {
        setTool('solar');
        APP.onToolResult(useToolAt(APP.S._localFocus >= 0 ? APP.S._localFocus : 0, { delta: 0.05 }));
      }
      else if (!onPlanet && (e.key === '-' || e.key === '_')) {
        setTool('solar');
        APP.onToolResult(useToolAt(APP.S._localFocus >= 0 ? APP.S._localFocus : 0, { delta: -0.05 }));
      }
      else if (!onPlanet) {
        const t = TOOLS.find((x) => x.key && x.key === e.key)
          || TOOLS.find((x) => x.key && x.key.toLowerCase() === e.key.toLowerCase());
        if (t) {
          if (toolsUnlocked(W)[t.id] === false) return;
          APP.adoptTool(t);
        }
      }
    },
  });


  return { syncLocalLayout, pinLocal };
}
