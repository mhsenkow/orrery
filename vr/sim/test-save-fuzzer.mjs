#!/usr/bin/env node
// @provenance look
/** Hostile save fuzzer & multi-version fixture suite — Big Idea #19.
 *  Verifies v8–v11 golden save fixtures round-trip cleanly and throws 220+
 *  seeded corrupt / oversize / hostile payloads at loadRunMeta / applyRun,
 *  asserting zero unhandled crashes and zero mutation of live W on refusal.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { W, generate, loadRunMeta, serializeRun, RULESETS } from '../world.js';
import { hashFields } from './hashFields.js';
import { applyRun } from './run.js';

const __dir = dirname(fileURLToPath(import.meta.url));
let passed = 0;
let failed = 0;

function assert(id, cond, detail = '') {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error(`  FAIL ${id}${detail ? ` — ${detail}` : ''}`);
  }
}

function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 1. Multi-version fixture corpus (v8, v9, v10, v11)
const fixtureDir = join(__dir, '../data/fixtures/saves');
const fixtureFiles = readdirSync(fixtureDir)
  .filter((f) => f.endsWith('.json'))
  .sort();

assert('corpus-has-4-versions', fixtureFiles.length >= 4, fixtureFiles.join(','));

const seenVersions = new Set();
for (const file of fixtureFiles) {
  const raw = JSON.parse(readFileSync(join(fixtureDir, file), 'utf8'));
  seenVersions.add(raw.version);
  try {
    loadRunMeta(raw);
    const out = serializeRun();
    assert(`fixture-${file}-roundtrip`, out.version === 11 && typeof out.fieldsHash === 'string');
    assert(
      `fixture-${file}-finite`,
      Number.isFinite(W.seaLevel) && Number.isFinite(W.ageYr) && Number.isFinite(W.gases.CO2),
    );
  } catch (e) {
    assert(`fixture-${file}-roundtrip`, false, String(e?.message || e));
  }
}
for (const v of [8, 9, 10, 11]) {
  assert(`corpus-includes-v${v}`, seenVersions.has(v));
}

// 2. Establish baseline live world and verify refusals never mutate W
const terra = RULESETS.find((r) => r.id === 'terra') || RULESETS[0];
generate(42, { ...terra, landscape: 'auto' });
const baseHash = hashFields(W);
const baseSeed = W.seed;
const baseAge = W.ageYr;
const validV11 = serializeRun();

function assertRefusedWithoutMutation(id, payload) {
  let threw = false;
  try {
    loadRunMeta(payload);
  } catch {
    threw = true;
  }
  const intact = hashFields(W) === baseHash && W.seed === baseSeed && W.ageYr === baseAge;
  assert(`${id}-refused`, threw, 'expected throw');
  assert(`${id}-untouched`, intact, 'live W mutated on refused save');
}

// Explicit hostile edge cases
assertRefusedWithoutMutation('null', null);
assertRefusedWithoutMutation('array', [1, 2, 3]);
assertRefusedWithoutMutation('primitive-num', 42);
assertRefusedWithoutMutation('empty-str', '');
assertRefusedWithoutMutation('truncated-json', '{"version":11,"seed":42,"gases":');
assertRefusedWithoutMutation('oversize-json', ' '.repeat(25 * 1024 * 1024 + 32));
assertRefusedWithoutMutation('future-v99', { ...validV11, version: 99 });
assertRefusedWithoutMutation('ancient-v4', { ...validV11, version: 4 });
assertRefusedWithoutMutation('neg-version', { ...validV11, version: -1 });
assertRefusedWithoutMutation('nan-version', { ...validV11, version: Number.NaN });
assertRefusedWithoutMutation('float-version', { ...validV11, version: 10.5 });
assertRefusedWithoutMutation('n-mismatch-32', { ...validV11, n: 32 });
assertRefusedWithoutMutation('n-nan', { ...validV11, n: Number.NaN });
assertRefusedWithoutMutation('nan-seaLevel', { ...validV11, seaLevel: Number.NaN });
assertRefusedWithoutMutation('inf-ageYr', { ...validV11, ageYr: Infinity });
assertRefusedWithoutMutation('bad-gases-arr', { ...validV11, gases: [] });

// applyRun missing snapshot refusal
{
  let threw = false;
  try {
    applyRun({});
  } catch {
    threw = true;
  }
  assert('applyRun-empty-refused', threw);
}

// Prototype pollution defense: __proto__ / constructor keys must not pollute Object.prototype
{
  const polluted = JSON.parse(
    JSON.stringify({
      ...validV11,
      gases: { O2: 0.21, CO2: 0.0004 },
    }).replace('"O2":0.21', '"__proto__":{"polluted":true},"O2":0.21'),
  );
  loadRunMeta(polluted);
  assert('proto-not-polluted', /** @type {any} */ ({}).polluted === undefined);
  assert('proto-gases-valid', Number.isFinite(W.gases.O2) && W.gases.O2 > 0);
}

// Re-establish clean baseline for seeded fuzz loop
generate(42, { ...terra, landscape: 'auto' });
const fuzzHash = hashFields(W);

// 3. Seeded fuzzing — 200 hostile mutations
const rand = lcg(0x0ff3e711);
const rawStr = JSON.stringify(validV11);
let fuzzTested = 0;

for (let i = 0; i < 200; i++) {
  const mode = i % 5;
  let payload;
  if (mode === 0) {
    // Truncated JSON string
    const cut = 1 + ((rand() * Math.min(rawStr.length - 2, 1200)) | 0);
    payload = rawStr.slice(0, cut);
  } else if (mode === 1) {
    // Wrong version or N
    payload = { ...validV11, version: rand() < 0.5 ? 12 + ((rand() * 50) | 0) : 1 + ((rand() * 5) | 0) };
  } else if (mode === 2) {
    // Non-finite numeric field
    const keys = ['seaLevel', 'ageYr', 'livedRate', 'livedDayRate'];
    const k = keys[(rand() * keys.length) | 0];
    payload = { ...validV11, [k]: rand() < 0.5 ? Number.NaN : Infinity };
  } else if (mode === 3) {
    // Wrong N
    payload = { ...validV11, n: rand() < 0.5 ? 16 : 128 };
  } else {
    // Malformed top-level JSON
    const bad = ['{bad', '[]', 'null', '123', '"hello"', '{"version":"11"}'];
    payload = bad[(rand() * bad.length) | 0];
  }

  let threw = false;
  try {
    loadRunMeta(payload);
  } catch {
    threw = true;
  }
  fuzzTested++;
  if (!threw) {
    assert(`fuzz-${i}-must-throw`, false, `mode=${mode}`);
  } else if (hashFields(W) !== fuzzHash) {
    assert(`fuzz-${i}-no-mutation`, false, `mode=${mode} mutated live W`);
  }
}
assert('fuzz-200-complete', fuzzTested === 200);

console.log(`save-fuzzer · ${passed} passed · ${failed} failed (fuzz=${fuzzTested})`);
process.exit(failed ? 1 : 0);
