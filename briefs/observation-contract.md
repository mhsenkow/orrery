# ORRERY — Observation Contract (12 Pinned Emergent Truths)

Every physics change must satisfy these 12 emergent planetary truths enforced by `vr/sim/test-truths.mjs` (`npm run test:truths --prefix vr`).

| # | Truth | World | Observable Invariant |
|---|---|---|---|
| 1 | **Earth temperate equilibrium** | Earth (seed 20260808) | Global mean temperature sits in temperate band (`275–302 K`), liquid ocean present |
| 2 | **Earth equator-to-pole gradient** | Earth | Equatorial band is materially warmer than polar bands (`ΔT > 15 K`) |
| 3 | **Earth inland cryosphere** (`NEXT.md #8`) | Earth | Cold polar & high-altitude inland cells sustain snow/ice sheets (`iceFrac ∈ [0.02, 0.35]`, cold inland `iceLand > 0.1`) |
| 4 | **Earth atmospheric composition** | Earth | Nitrogen-dominated air with live biosphere oxygen (`O₂ ∈ [0.15, 0.28]`) and trace `CO₂` |
| 5 | **Ares/Mars winter CO₂ freeze-out** | Mars / Ares | Polar winter condenses ~15–28% of the CO₂ column (`0.65 < _atmScale < 0.92`) |
| 6 | **Ares/Mars summer column recovery** (`NEXT.md #7`) | Mars / Ares | Moving from solstice winter to equinox/summer sublimates frost and recovers `_atmScale` upward toward mean (`_atmScale_eq > _atmScale_win + 0.04`) |
| 7 | **Venus thick-air super-rotation & greenhouse** (`NEXT.md #5`) | Venus | Thick CO₂ atmosphere (`P > 50 bar`, `uThickAir > 0.85` on GPGPU parity) produces hot, low equator-to-pole contrast (`T > 600 K`, low latitudinal banding) |
| 8 | **Europa global ice shell** | Europa | Cryogenic surface (`T < 150 K`) maintains solid ice lid across the globe |
| 9 | **Luna airless thermal contrast** | Luna | Negligible atmosphere (`airless: true`, `P < 1e-6 bar`) with zero cloud/precip cycle |
| 10 | **Daisyworld albedo thermoregulation** | Daisyworld | Black & white daisies co-evolve to moderate planetary temperature across insolation shifts |
| 11 | **Single-writer evolution ladder & continuous growth** | Earth / Deep-time | `W.unlockedClass` & `W.lifeClass` stay bounded (`0..7`), `evolutionGolden()` is bit-deterministic, and `growthScaleForAge()` is smooth & monotonic |
| 12 | **Global conservation & NaN immunity** | All calibrated worlds | `assertNoNaN(W)` passes with zero non-finite fields across Earth, Mars, Venus, Europa |
