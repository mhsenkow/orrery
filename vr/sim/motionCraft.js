// @provenance look
/** Motion craft kinematics & silhouette readability probe (Wave 3 #5).
 *  Implements distance-driven gaits, anticipation/follow-through, turn-bank arcs,
 *  distance-faded canopy sway, and luminance silhouette contrast checks. */

import { clamp } from '../math.js';

/** Advance distance-driven gait phase, turn-bank arc, and anticipation crouch/stretch. */
export function advanceGait(m, distMoved = 0, headingRad = null, dt = 0.016) {
  if (!m) return { bobY: 0, squash: 1, bankRad: 0, stridePhase: 0 };
  const strideLen = Math.max(0.01, m.stride || 0.08);
  const moved = Math.max(0, Number.isFinite(distMoved) ? distMoved : 0);

  // 1. Distance-driven phase (no sliding when stationary)
  if (moved > 1e-6) {
    m.gaitPhase = ((m.gaitPhase || 0) + (moved / strideLen) * Math.PI * 2) % (Math.PI * 200);
  }
  const stridePhase = m.gaitPhase || 0;

  // 2. Smooth turn-bank arc from heading curvature
  let bank = m.bankRad || 0;
  if (headingRad != null && Number.isFinite(headingRad)) {
    const prevH = m._prevHeading ?? headingRad;
    let dH = headingRad - prevH;
    while (dH > Math.PI) dH -= Math.PI * 2;
    while (dH < -Math.PI) dH += Math.PI * 2;
    m._prevHeading = headingRad;
    const targetBank = clamp(dH * 2.2, -0.38, 0.38);
    const k = clamp(dt * 9, 0.05, 0.6);
    bank = bank + (targetBank - bank) * k;
  } else {
    bank *= 0.85;
  }
  m.bankRad = bank;

  // 3. Anticipation & follow-through on hunt / flee state transitions
  if (m._prevBehav !== m.behav) {
    if (m.behav === 'hunt') m._antic = -0.14; // brief crouch anticipation
    else if (m.behav === 'flee') m._antic = 0.16; // launch stretch burst
    m._prevBehav = m.behav;
  }
  const antic = m._antic || 0;
  m._antic = Math.abs(antic) > 0.004 ? antic * Math.exp(-dt * 6.5) : 0;

  const movingMix = clamp(moved / (strideLen * 0.15), 0, 1);
  const bobY = Math.abs(Math.sin(stridePhase)) * 0.18 * movingMix;
  const squash = clamp(1 + antic + Math.sin(stridePhase * 2) * 0.05 * movingMix, 0.78, 1.24);
  return { bobY, squash, bankRad: bank, stridePhase };
}

/** Wind canopy sway with distance fade — zero pixel shimmer at orbit/coarse zoom. */
export function canopySwayAtZoom(windSpeed = 0, cellPx = 16, phase = 0) {
  const fade = clamp((cellPx - 10) / 26, 0, 1);
  if (fade <= 0) return { dx: 0, dy: 0, amp: 0 };
  const amp = clamp(windSpeed, 0, 1.5) * 0.16 * cellPx * fade;
  return {
    dx: Math.sin(phase) * amp,
    dy: Math.cos(phase * 0.7) * amp * 0.35,
    amp,
  };
}

function srgbLum(rgb) {
  const ch = (v) => {
    const x = clamp((v ?? 0) / 255, 0, 1);
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2]);
}

/** WCAG relative luminance contrast ratio between two [r,g,b] 0..255 colors. */
export function silhouetteContrast(fgRgb, bgRgb) {
  const l1 = srgbLum(fgRgb);
  const l2 = srgbLum(bgRgb);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/** Recommend adaptive rim color when a creature silhouette risks blending into terrain. */
export function silhouetteRimStyle(fgRgb, bgRgb, minRatio = 2.2) {
  const ratio = silhouetteContrast(fgRgb, bgRgb);
  if (ratio >= minRatio) return { needed: false, ratio, stroke: null };
  const bgLum = srgbLum(bgRgb);
  return {
    needed: true,
    ratio,
    stroke: bgLum > 0.32 ? 'rgba(8,12,20,0.88)' : 'rgba(235,244,255,0.82)',
  };
}
