# ORRERY — what to do next

One backlog. Capacity is the first ninety seconds, not the dock.

**Rule:** nothing enters this list unless it strengthens Observe → Perturb → Descend → Read → Return for at least one of Tinkerer / Gardener / Vandal. Breadth wishes stay out.

---

## Next 10

| # | Work | Why | Done when |
|---|---|---|---|
| 1 | **Playtest cohort n≥6** | Harness exists; no human rows yet. | Six rows in [`PLAYTESTS.md`](PLAYTESTS.md) with comfort + 90s + legibility. |
| 2 | **Pause Dark expansion** | War modules outran the pillars. | No new Dark features until playtest rows land. |
| 3 | **Runtime alloc counter** | `noteAlloc` API + static lint; E9 wants per-tick budgets. | Profiler / `--trace` budget under golden. |
| 4 | **Venus GPGPU thick-air parity** | CPU isothermal; shader may still band. | GPU path matches trop–pole band when float-FB exists. |
| 5 | **Enable GPU CI runner** | Workflow exists; needs float-FB host. | Repo var `ORRERY_REQUIRE_GPU=1` on a runner that passes `parity:gpu`. |
| 6 | **Ares summer column recovery** | Winter freezes ~28%; summer scale stays low. | Equinox / summer pressure rises toward mean. |
| 7 | **Cryosphere Earth tighten** | IceFrac band OK; growth still sketchy inland. | Ice growth/melt closes remaining gap vs reference. |
| 8 | **Commit / ship a build** | Quality + fidelity gates green; playtests pending. | Tag or release note after n≥6 rows. |
| 9 | **Look temporal / E30 wave** | Material LOD + descent + creatures capacity landed. | Promote render interpolation + dirty colour uploads from look-finesse audit when capacity frees. |
| 10 | **Confirm Pages flash on live** | Local `pitch=currents` now ~0.3% samples >3/s (was ~40%). | Same metric on `mhsenkow.github.io/orrery` after this deploy. |

---

## Shipped this wave (do not re-queue)

**Architecture First-20 + P24/R43/Q11** — handoffs for top 10 fields; pointer/XR → intents; Pages deploys `dist/` (verify-gated).

**Quality Sixth-20** — catalogue + dark lazy-load, pinch descend, mid-run save, quota report, shelf in diagnostics, error-codes, HUD cadence, schema alloc, orphan-suites check.

**Soft clouds** · **Fifth-20** · **Focus traps** · **Local cue sprites** · **First–Fourth**.

**Perf/visuals capacity slice** — `perf-baseline.json` + smoke ratchet; frame/tick timing; skip origin by default + Watch formation; Calm lights default on (aurora/stars/pulses gated); pixel-budget DPR + catch-up tick cap. Full audit stays in the plan, not a new backlog file.

**Look/feel finesse capacity** — weather currents non-additive under Calm; local storm/cue calm parity; land/ice Fresnel + diagram look; pupil exposure lag; `beginDescent` on keyboard/pinch; two-sided cam blend; `canopySwayAtZoom` + silhouette rims + distance gait; orbit entity rim light. Full 250 stays in-plan, not a new backlog file.

**Weather-view flash (local re-measure)** — `pitch=currents` WCAG-style samples >3 flashes/s fell from ~40% to **~0.3%** (Calm on/off both); mean ~0.05 flashes/s. Confirm on Pages after deploy.

See [`briefs/shipped.md`](briefs/shipped.md).

---

## Fidelity register

Themes 7–11 → [`briefs/earth-fidelity-500.md`](briefs/earth-fidelity-500.md). Promote 1–3 rows; run `npm run fidelity --prefix vr`.

Themes 12–20 → [`briefs/quality-400.md`](briefs/quality-400.md). **First–Sixth gates landed**; keep shrinking by promotion.

Themes 16–20 re-read → [`briefs/architecture-400.md`](briefs/architecture-400.md). **First-20 complete**; P24 handoffs, R43 four-source intents, Q11 Pages→`dist/` landed.

Sky as a system (one ephemeris, then N moons and N suns) → [`briefs/sky-system-500.md`](briefs/sky-system-500.md). **First-25 gate landed** — `sky.js`, save v10, System desk, GATE14 calibration; rows 26–500 remain in the register.

Weather (air column, convection, severe, fronts, drought) → [`briefs/weather-500.md`](briefs/weather-500.md). **Code wave complete** — lived clock drives the column, GATE1 in `calibrate-all`, CONV20 golden re-blessed. Still outside code: human playtests (GATE41–43), Earth physical retune (CONV11), GATE50 retirement. Limits: [`briefs/weather-model.md`](briefs/weather-model.md).

---

## Explicitly not next

- New themed 200/400/800-item backlogs
- Expanding Dark until gated and playtested
- Unity / ECS Slice-1 fiction
- Inventing playtest rows

---

## How to change this file

Edit this file. Do not regenerate tables.
