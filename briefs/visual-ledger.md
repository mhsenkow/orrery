# ORRERY — Visual Regression Ledger

Deterministic 8-view headless WebGL2 capture & metric ledger (`scripts/visual-capture.mjs` + `scripts/visual-diff.mjs`).

## Run

```bash
npm run visual:capture                         # renders 8 PNGs → vr/data/visual-baselines/
npm run visual:diff                            # checks tonal spread, clip, non-black, UV seam
node scripts/visual-diff.mjs --dir tmp --baseline vr/data/visual-baselines
```

## Views & Blessed Baselines

| View | Query + Pitch | Tonal Spread (`p95 - p05`) | Highlight Clip | Non-Black | Seam Ratio |
|---|---|---:|---:|---:|---:|
| `earth-orbit` | `demo=1&skipOrigin=1&seed=20260808&land=auto&pitch=hud` | 108 | 0.63% | 100.0% | 0.83 |
| `earth-terminator` | `demo=1&skipOrigin=1&seed=20260808&land=auto&pitch=terminator` | 102 | 0.15% | 100.0% | 1.58 |
| `earth-weather` | `demo=1&skipOrigin=1&seed=20260808&land=auto&pitch=currents` | 167 | 0.15% | 100.0% | 1.08 |
| `earth-localview` | `demo=1&skipOrigin=1&seed=20260808&land=auto&pitch=local` | 52 | 0.02% | 99.9% | n/a (2D crosshair) |
| `venus-orbit` | `demo=1&skipOrigin=1&seed=42&pitch=venus` | 144 | 0.36% | 100.0% | 0.67 |
| `mars-orbit` | `demo=1&skipOrigin=1&seed=42&pitch=mars` | 176 | 0.01% | 100.0% | 0.70 |
| `europa-orbit` | `demo=1&skipOrigin=1&seed=42&pitch=europa` | 200 | 0.04% | 100.0% | 1.23 |
| `daisyworld-orbit` | `demo=1&skipOrigin=1&seed=42&pitch=daisy` | 91 | 0.07% | 100.0% | 1.09 |

## Machine sensitivity

Baselines are pinned to the capture host (Chrome flags, GPU, timing). A clean `HEAD` may fail RMSE on another machine without a look change — re-bless only after a controlled same-host compare. Do not treat cross-machine FAIL as a ship blocker without that check.

## Quality Invariants

- **Tonal spread** `p95 - p05 >= 35` (catches blank/black frames or stuck origin ceremony).
- **Highlight clip** `<= 15%` (catches overexposed atmosphere/albedo blowouts).
- **Non-black coverage** `>= 5%` (catches dead WebGL2 context).
- **Meridian seam ratio** `0.35 <= ratio <= 3.0` on globe views (catches cube-sphere UV seam tears).
- **Perceptual RMSE** `<= 18` when comparing a candidate capture directory against `vr/data/visual-baselines/`.
