// @provenance look
/** Wave 3 (#7 & #10) Two-Clock Auto-Slow Watch + Grounded Cernunnos Eval Suite.
 *  Tests:
 *   1. Two-clock Auto-Slow Watch contract (Now/Years coherence, crisis auto-slow, resume).
 *   2. Grounded Cernunnos validator (accepts grounded lines, rejects hallucinations/meta/contradictions).
 *   3. Graceful degradation & grounded fallback when LLM is unavailable or hallucinates. */

import { W, generate, simTick } from '../world.js';
import { RULESETS } from '../rulesets.js';
import { setClockFace, clockFaceOf } from './clockFace.js';
import {
  setTimeRate, resetAutoSlowWatch, evaluateAutoSlow, resumeFromAutoSlow,
  clockContractSnapshot,
} from './god/observe.js';
import {
  buildFactIndex, validateMindOutput, groundedFallback, formatMindCitation,
} from './mindLegible.js';

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// --- Part A: Two-Clock Auto-Slow Watch Contract ---
generate(20260808, RULESETS[0]);
simTick(true);

setClockFace(W, 'years', { force: true });
W.rule.deepTime = true;
W.rule.earthLike = false; // allow kyr/Myr rate in test
setTimeRate('10kyr');
resetAutoSlowWatch(W);

const snapFast = clockContractSnapshot(W);
ok('clock-years-coherent', snapFast.face === 'years' && snapFast.rateId === '10kyr' && snapFast.dtYr === 1e4);

// Trigger planetary state shift -> Auto-Slow should drop to 1 yr/tick
W.state = 'snowball';
const trig = evaluateAutoSlow(W, { setClockFaceFn: setClockFace, setTimeRateFn: setTimeRate });
ok('autoslow-triggers-on-state', Boolean(trig) && trig.active && trig.reason === 'state' && W.timeRateId === 'season');

// Resume restores previous fast deep-time rate
ok('autoslow-resumes-prior-rate', resumeFromAutoSlow(W, { setClockFaceFn: setClockFace, setTimeRateFn: setTimeRate }) === true);
ok('autoslow-restored-10kyr', W.timeRateId === '10kyr' && clockContractSnapshot(W).autoSlow.active === false);

// Severe Cat 4 storm steps all the way into lived 'now' clock
W.storms = [{ id: 's1', name: 'Aurelia', cat: 5, cell: 100 }];
const stormTrig = evaluateAutoSlow(W, { setClockFaceFn: setClockFace, setTimeRateFn: setTimeRate });
ok('autoslow-storm-enters-now', Boolean(stormTrig) && stormTrig.reason === 'storm' && clockFaceOf(W) === 'now');
const snapNow = clockContractSnapshot(W);
ok('clock-now-coherent', snapNow.face === 'now' && snapNow.dtText.includes('lived'));

// --- Part B: Grounded Cernunnos Eval & Degradation Suite ---
const earthCard = {
  world: 'Earth', biome: 'temperate coast', state: 'temperate',
  meanLife: 0.68, iceFrac: 0.08, season: 'summer', weather: 'trade breeze',
  species: ['kelp', 'grazers'],
};
const moonCard = {
  world: 'Luna', biome: 'mare basalt', state: 'airless',
  airless: true, meanLife: 0, iceFrac: 0,
};
const snowCard = {
  world: 'Earth', biome: 'glacier', state: 'snowball',
  meanLife: 0.01, iceFrac: 0.94,
};

// Grounded line passes & cites terms
const good = validateMindOutput('Warm summer breeze sweeps the temperate coast where kelp beds sway.', earthCard);
ok('mind-accepts-grounded', good.ok && good.score >= 0.7 && good.groundedTerms.length >= 2, JSON.stringify(good));
ok('mind-citation-legible', formatMindCitation(good).startsWith('grounded:'));

// Rejects meta-AI leaks & HUD jargon
const meta = validateMindOutput('As an AI looking at the HUD JSON card, click the button to inspect.', earthCard);
ok('mind-rejects-meta-jargon', !meta.ok && meta.reasons.includes('meta-or-jargon'));

// Rejects rambling over 28 words
const longText = Array(34).fill('wind').join(' ') + ' over the coast.';
ok('mind-rejects-verbose', !validateMindOutput(longText, earthCard).ok);

// Rejects wet/lush/life hallucinations on airless Luna
const moonHall = validateMindOutput('Heavy rain falls over the lush forest as herds cross mare basalt.', moonCard);
ok('mind-rejects-airless-rain', !moonHall.ok && moonHall.reasons.includes('contradicts-airless-or-frozen'));
ok('mind-rejects-airless-life', !moonHall.ok && moonHall.reasons.includes('contradicts-barren-life'));

// Rejects ungrounded famous taxa not in situation card
const dinoHall = validateMindOutput('A Velociraptor hunts across the temperate coast at dusk.', earthCard);
ok('mind-rejects-hallucinated-taxon', !dinoHall.ok && dinoHall.reasons.some((r) => r.startsWith('ungrounded-taxon:')));

// Rejects lush rainforest on Snowball Earth
const snowHall = validateMindOutput('Thick rainforest canopy steams under monsoon clouds.', snowCard);
ok('mind-rejects-snowball-jungle', !snowHall.ok && snowHall.reasons.includes('contradicts-airless-or-frozen'));

// Graceful degradation: groundedFallback ALWAYS yields valid grounded output
const fbMoon = groundedFallback({ text: 'Heavy rain drenched the forest.' }, moonCard);
ok('fallback-moon-valid', fbMoon.fallbackUsed && validateMindOutput(fbMoon.text, moonCard).ok, fbMoon.text);

const fbSnow = groundedFallback({ text: '' }, snowCard);
ok('fallback-snow-valid', fbSnow.fallbackUsed && validateMindOutput(fbSnow.text, snowCard).ok, fbSnow.text);

const facts = buildFactIndex(earthCard);
ok('facts-index-species', facts.allowedTaxa.has('kelp') && facts.allowedTaxa.has('grazers'));

console.log(`thought-clock: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
