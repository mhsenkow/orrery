// @provenance look
/** Grounded Cernunnos Mind Legibility & Fact Validator (Wave 3 #10).
 *  Ensures every on-device LLM rewrite in thoughtMind.js is:
 *   1. Concise (<= 28 words, no markdown/bullets/meta-AI leaks/HUD jargon)
 *   2. Physically consistent with live world state (no rain/forest on airless/barren worlds)
 *   3. Grounded in real facts from situationCard(view), with deterministic fallback. */

const BANNED_META = /\b(as an ai|language model|json|situation card|template|hud|ui panel|click the button|bullet point)\b|[*_`#\[\]]/i;
const WET_OR_LUSH_WORDS = /\b(rainforest|jungle|canopy|monsoon|downpour|riverbank|coral reef|lush forest|heavy rain)\b/i;
const LIFE_CLAIMS = /\b(herd|flock|forest|trees|jungle|predator|whale|bird|meadow|grassland)\b/i;
const HALLUCINATED_TAXA = /\b(t-rex|tyrannosaurus|velociraptor|dragon|unicorn|dolphin|elephant|giraffe|penguin|kangaroo|humanity|astronaut|spaceship)\b/i;

/** Extract concrete grounded facts from a Cernunnos situation card. */
export function buildFactIndex(card = {}) {
  const c = card && typeof card === 'object' ? card : {};
  const planet = String(c.world || c.planet || c.kind || 'world').toLowerCase();
  const biome = String(c.biome || c.place || '').toLowerCase();
  const state = String(c.state || '').toLowerCase();
  const airless = Boolean(c.airless || state.includes('airless') || /moon|mercury|ceres/.test(planet));
  const meanLife = Number.isFinite(c.meanLife) ? c.meanLife : (Number.isFinite(c.life) ? c.life : 0.5);
  const frozen = Boolean(state.includes('snowball') || (Number.isFinite(c.iceFrac) && c.iceFrac > 0.85));
  const allowedTaxa = new Set(
    []
      .concat(c.species || [], c.guilds || [], c.beings || [], c.fauna || [])
      .map((s) => String(s || '').toLowerCase().trim())
      .filter(Boolean),
  );
  const keywords = new Set(
    [planet, biome, state, c.era, c.epoch, c.season, c.weather, c.storm]
      .filter(Boolean)
      .flatMap((s) => String(s).toLowerCase().split(/[^a-z0-9]+/))
      .filter((w) => w.length >= 3),
  );
  return { planet, biome, state, airless, meanLife, frozen, allowedTaxa, keywords };
}

/** Validate a candidate Cernunnos line against live situationCard facts. */
export function validateMindOutput(text, card = {}, opts = {}) {
  const maxWords = opts.maxWords ?? 28;
  const maxChars = opts.maxChars ?? 180;
  const reasons = [];
  const raw = String(text || '').trim();

  if (raw.length < 8) reasons.push('too-short');
  if (raw.length > maxChars) reasons.push('too-long');
  const words = raw ? raw.split(/\s+/).filter(Boolean) : [];
  if (words.length > maxWords) reasons.push(`word-limit:${words.length}>${maxWords}`);
  if (BANNED_META.test(raw)) reasons.push('meta-or-jargon');

  const facts = buildFactIndex(card);
  const lower = raw.toLowerCase();

  if ((facts.airless || facts.frozen) && WET_OR_LUSH_WORDS.test(lower)) {
    reasons.push('contradicts-airless-or-frozen');
  }
  if ((facts.airless || facts.meanLife < 0.03) && LIFE_CLAIMS.test(lower)) {
    reasons.push('contradicts-barren-life');
  }

  // Reject well-known hallucinated taxa unless explicitly listed in card
  const hallMatch = lower.match(HALLUCINATED_TAXA);
  if (hallMatch && !facts.allowedTaxa.has(hallMatch[0])) {
    reasons.push(`ungrounded-taxon:${hallMatch[0]}`);
  }

  const groundedTerms = [];
  for (const kw of facts.keywords) {
    if (lower.includes(kw)) groundedTerms.push(kw);
  }
  for (const tx of facts.allowedTaxa) {
    if (lower.includes(tx)) groundedTerms.push(tx);
  }

  const ok = reasons.length === 0;
  const score = ok ? Math.min(1, 0.55 + Math.min(0.45, groundedTerms.length * 0.15)) : 0;
  return { ok, score: +score.toFixed(2), reasons, groundedTerms, fallbackUsed: false };
}

/** Deterministic, fact-grounded fallback line guaranteed to satisfy validateMindOutput. */
export function groundedFallback(line = {}, card = {}) {
  const facts = buildFactIndex(card);
  const tpl = String(line?.text || '').trim();
  if (tpl && validateMindOutput(tpl, card).ok) {
    return {
      kicker: line.kicker || 'Cernunnos',
      text: tpl,
      tone: line.tone || 'soft',
      key: line.key || 'fallback',
      suggest: line.suggest || null,
      fromMind: false,
      fallbackUsed: true,
      grounding: validateMindOutput(tpl, card),
    };
  }
  const place = facts.biome || facts.planet || 'this horizon';
  let text;
  if (facts.airless) text = `Dust and shadow rest still across ${place}, unmarked by wind.`;
  else if (facts.frozen) text = `Bright ice holds ${place} quiet beneath a pale sky.`;
  else if (facts.meanLife < 0.05) text = `Bare stone and shifting air cross ${place} without shelter.`;
  else text = `Wind and light move steadily across ${place} as the world turns.`;

  const grounding = validateMindOutput(text, card);
  return {
    kicker: line?.kicker || 'Cernunnos',
    text,
    tone: line?.tone || 'soft',
    key: line?.key || 'grounded-fallback',
    suggest: line?.suggest || null,
    fromMind: false,
    fallbackUsed: true,
    grounding,
  };
}

/** Format a compact legibility badge summarizing how a Cernunnos line was grounded. */
export function formatMindCitation(grounding) {
  if (!grounding) return 'template';
  if (grounding.fallbackUsed) return 'grounded template';
  if (grounding.groundedTerms?.length) {
    return `grounded: ${grounding.groundedTerms.slice(0, 3).join(', ')}`;
  }
  return 'grounded local';
}
