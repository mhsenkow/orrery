#!/usr/bin/env node
/** Unified local & CI QA cockpit — Big Idea #19 (inspired by QA_CONSTRUCTS_PLAN).
 *
 *  Usage:
 *    node scripts/qa.mjs fast [--json path]
 *    node scripts/qa.mjs pr [--json path]
 *    node scripts/qa.mjs deep [--repeat 3] [--json path]
 *
 *  Enforces strict checks > 0 on test steps and writes structured summary JSON.
 */

import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const tier = args.find((a) => !a.startsWith('-')) || 'fast';
const repeatIdx = args.indexOf('--repeat');
const REPEAT = repeatIdx >= 0 ? Math.max(1, Number(args[repeatIdx + 1]) || 1) : 1;
const jsonIdx = args.indexOf('--json');
const JSON_OUT = jsonIdx >= 0 ? args[jsonIdx + 1] : join(ROOT, 'vr/data/qa-summary.json');

const TIERS = {
  fast: [
    { name: 'lint', cmd: ['npm', 'run', 'lint'] },
    { name: 'format:check', cmd: ['npm', 'run', 'format:check'] },
    { name: 'typecheck', cmd: ['npm', 'run', 'typecheck'] },
    { name: 'fields:report', cmd: ['npm', 'run', 'fields:report'] },
    { name: 'architecture:ratchet', cmd: ['npm', 'run', 'architecture:ratchet'] },
    { name: 'determinism-lint', cmd: ['node', 'scripts/determinism-lint.mjs'] },
    { name: 'orphan-suites', cmd: ['node', 'scripts/orphan-suites.mjs'] },
    { name: 'flux-guards', cmd: ['node', 'vr/sim/test-flux-guards.mjs'], requireChecks: true },
    { name: 'panel-contract', cmd: ['node', 'vr/sim/test-panel-contract.mjs'], requireChecks: true },
    { name: 'cutaway', cmd: ['node', 'vr/sim/test-cutaway.mjs'], requireChecks: true },
    { name: 'optics-brush', cmd: ['node', 'vr/sim/test-optics-brush.mjs'], requireChecks: true },
    { name: 'descent', cmd: ['node', 'vr/sim/test-descent.mjs'], requireChecks: true },
    { name: 'motion-audio', cmd: ['node', 'vr/sim/test-motion-audio.mjs'], requireChecks: true },
    { name: 'thought-clock', cmd: ['node', 'vr/sim/test-thought.mjs'], requireChecks: true },
    { name: 'worker-twin', cmd: ['node', 'vr/sim/test-worker-twin.mjs'], requireChecks: true },
    { name: 'truths', cmd: ['node', 'vr/sim/test-truths.mjs'], requireChecks: true },
    { name: 'postcard', cmd: ['node', 'vr/sim/test-postcard.mjs'], requireChecks: true },
    { name: 'save-fuzzer', cmd: ['node', 'vr/sim/test-save-fuzzer.mjs'], requireChecks: true },
  ],
  pr: [
    { name: 'verify', cmd: ['npm', 'run', 'verify'], requireChecks: true },
    { name: 'save-fuzzer', cmd: ['node', 'vr/sim/test-save-fuzzer.mjs'], requireChecks: true },
    { name: 'fidelity', cmd: ['npm', 'run', 'fidelity', '--prefix', 'vr'] },
    { name: 'build', cmd: ['npm', 'run', 'build'] },
  ],
  deep: [
    { name: 'verify', cmd: ['npm', 'run', 'verify'], requireChecks: true },
    { name: 'save-fuzzer', cmd: ['node', 'vr/sim/test-save-fuzzer.mjs'], requireChecks: true },
    { name: 'fidelity', cmd: ['npm', 'run', 'fidelity', '--prefix', 'vr'] },
    { name: 'test:origin', cmd: ['npm', 'run', 'test:origin', '--prefix', 'vr'] },
    { name: 'test:deeptime', cmd: ['npm', 'run', 'test:deeptime', '--prefix', 'vr'] },
    { name: 'build', cmd: ['npm', 'run', 'build'] },
  ],
};

if (!TIERS[tier]) {
  console.error(`qa.mjs: unknown tier '${tier}'. Use fast | pr | deep.`);
  process.exit(2);
}

function parseCheckCount(out) {
  const m = out.match(/(\d+)\s+passed\b/i);
  return m ? Number(m[1]) : 0;
}

const results = [];
let failed = 0;
const tStart = performance.now();

for (let rep = 1; rep <= REPEAT; rep++) {
  if (REPEAT > 1) console.log(`\n=== QA tier=${tier} repeat ${rep}/${REPEAT} ===`);
  for (const step of TIERS[tier]) {
    const t0 = performance.now();
    process.stdout.write(`  [qa] ${step.name} … `);
    const r = spawnSync(step.cmd[0], step.cmd.slice(1), {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    });
    const ms = Math.round(performance.now() - t0);
    const combined = `${r.stdout || ''}\n${r.stderr || ''}`;
    const checks = parseCheckCount(combined);
    const checksOk = !step.requireChecks || checks > 0;
    const ok = r.status === 0 && checksOk;

    if (ok) {
      console.log(`PASS (${ms}ms${checks ? `, checks=${checks}` : ''})`);
    } else {
      failed++;
      console.log(`FAIL (${ms}ms${!checksOk ? ', checks=0' : ''})`);
      const tail = combined.trim().split('\n').slice(-20).join('\n');
      if (tail) console.error(tail);
    }
    results.push({
      repeat: rep,
      name: step.name,
      ok,
      exitCode: r.status ?? -1,
      ms,
      checks,
    });
  }
}

const summary = {
  updated: new Date().toISOString(),
  tier,
  repeat: REPEAT,
  ok: failed === 0,
  totalMs: Math.round(performance.now() - tStart),
  failedSteps: failed,
  steps: results,
};

mkdirSync(dirname(JSON_OUT), { recursive: true });
writeFileSync(JSON_OUT, JSON.stringify(summary, null, 2) + '\n');
console.log(
  `\nqa (${tier}) · ${results.length - failed}/${results.length} passed · ${summary.totalMs}ms · wrote ${JSON_OUT}`,
);
process.exit(failed ? 1 : 0);
