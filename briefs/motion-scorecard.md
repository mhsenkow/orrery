# ORRERY — Motion & Readability Scorecard

Craft invariants for creature locomotion, surface motion, and silhouette readability across orbit-to-localview zoom rungs (`vr/sim/motionCraft.js`, `vr/agents.js`, `vr/localview.js`).

## 1. Distance-Driven Gaits (No Foot-Sliding)
- Creature `gaitPhase` advances proportionally to traversed geodesic/patch distance (`Δs / strideLength`), never on a fixed wall-clock timer when stationary.
- Idle creatures (`distMoved === 0`) settle smoothly into a slow breathing cycle (`0.35 Hz`) without stepping in place.

## 2. Anticipation & Follow-Through
- `hunt` transitions execute a brief anticipation crouch (`squash < 1`, scale dip `-12%`) before springing forward (`+18%` elongation).
- `flee` launches apply an asymmetric stretch impulse (`+15%`) that decays exponentially over ~0.35 s.

## 3. Turn-Bank Arcs
- Heading changes feed a critically damped bank angle (`bankRad ∈ [-0.38, +0.38] rad`) so swimmers, flyers, and herd runners lean smoothly into curves instead of snapping headings.

## 4. Canopy Sway Distance Fade
- Wind sway amplitude scales by `fade = clamp((cellPx - 10) / 26, 0, 1)` — completely calm at coarse/orbit scales (zero pixel shimmer), lushly animated in close localview.
- **Wired:** `windSway` in [`vr/sim/present.js`](../vr/sim/present.js) calls `canopySwayAtZoom` so tree/stamp sway respects the fade.

## 5. Silhouette Readability Probe
- Every creature sprite checks relative luminance contrast against its underlying tile (`silhouetteContrast(fgRgb, bgRgb)`).
- Whenever contrast falls below `2.2:1` (e.g. pale polar fauna on snow or deep marine life on abyssal ocean), an adaptive dark/light silhouette rim outline engages automatically.
- **Wired:** local glyph + hi-fi creature paths pass terrain `bgRgb` into `silhouetteRimStyle` ([`vr/localview.js`](../vr/localview.js)).
