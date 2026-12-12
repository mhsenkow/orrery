// @provenance fitted
/** Playability & Pacing Constants — intentionally separated from physical tables
 *  (albedo.json, greenhouse.json, ics.json) so gameplay feel knobs are never
 *  mistaken for measured physics (Wave 4 #16). */

export const PLAYABILITY = Object.freeze({
  /** Maximum human-scale years/tick on Holocene Earth before deep-time toggle. */
  holoceneMaxDtYr: 200, // fitted: keeps human seasons/cities legible
  /** Auto-slow storm category threshold. */
  autoSlowStormCat: 4, // fitted: major hurricane grabs attention
  /** Default GPU brush impulse ripple duration (seconds). */
  impulseDurationSec: 1.85, // fitted: readable shockwave decay
  /** Default orbit-to-localview handoff duration (ms). */
  descentDurationMs: 520, // fitted: comfortable spatial continuity
  /** First-90s teaching window duration (seconds). */
  first90sWindowSec: 90, // fitted: onboarding target from NEXT.md
});

/** Format a compact provenance ratio chip for the Instrument UI tier. */
export function provenanceChipSummary(stats) {
  if (!stats || typeof stats !== 'object') return 'Provenance: —';
  const untagged = Number.isFinite(stats.untaggedShare) ? stats.untaggedShare : 1;
  const taggedPct = Math.round((1 - untagged) * 100);
  const measured = stats.kinds?.measured ?? 0;
  const fitted = stats.kinds?.fitted ?? 0;
  return `Provenance ${taggedPct}% tagged (M:${measured} · F:${fitted})`;
}
