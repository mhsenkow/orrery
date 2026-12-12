// @provenance look
/** Wave 4 (#14 & #9) Off-Main-Thread Transferable Worker, Frame Governor,
 *  Real Counterfactual Rollouts & Twin Diff test suite. */

import { W, generate, simTick } from '../world.js';
import { RULESETS } from '../rulesets.js';
import { packTransferableSnapshot, unpackTransferableSnapshot, TRANSFER_FIELDS } from './worker.js';
import {
  resetGovernor, recordFrameMs, shouldDropAtLevel, frameGovernorState,
  DEGRADATION_ORDER, NON_DROPPABLE,
} from './scheduler.js';
import { counterfactualRollout, issueReceipt, buildCausalChain } from './god/receipt.js';
import { clearRuns, captureRun, forkRunObject, diffRuns, attachCausalChain } from './run.js';

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

generate(20260808, RULESETS[0]);
simTick(true);

// 1. Transferable snapshot packing & zero-copy round-trip
const { payload, transferables } = packTransferableSnapshot(W);
ok('transferable-buffers-packed', transferables.length === TRANSFER_FIELDS.length && transferables.every((b) => b instanceof ArrayBuffer));
const mirror = unpackTransferableSnapshot(payload);
ok('transferable-unpack-matches', mirror.h.length === W.h.length && Math.abs(mirror.h[42] - W.h[42]) < 1e-6);
ok('transferable-no-nan', mirror.temp.every(Number.isFinite) && Number.isFinite(mirror.meanTemp));

// 2. Runtime p95 Frame Governor + hysteresis + never drops NON_DROPPABLE
resetGovernor();
for (let i = 0; i < 12; i++) recordFrameMs(28.0, 16.7);
const hot = frameGovernorState();
ok('governor-sheds-under-load', hot.p95 >= 25 && hot.shedLevel >= 1, JSON.stringify(hot));
ok('governor-drops-aircol-first', shouldDropAtLevel('aircol', hot.shedLevel) === true);
ok('governor-protects-conserved', NON_DROPPABLE.every((s) => !shouldDropAtLevel(s, 3)));
ok('governor-order-disjoint', DEGRADATION_ORDER.every((s) => !NON_DROPPABLE.includes(s)));
// Cool down with fast frames -> shedLevel recovers
for (let i = 0; i < 110; i++) recordFrameMs(6.0, 16.7);
ok('governor-recovers-calm', frameGovernorState().shedLevel === 0, JSON.stringify(frameGovernorState()));

// 3. Real Counterfactual Rollout (Control vs Perturbed) without mutating live W
const beforeCO2 = W.gases.CO2;
const beforeTemp = W.meanTemp;
const beforeTick = W._tickIndex;
const cf = counterfactualRollout('co2', 100, { steps: 3, magnitude: 1.5 });
ok('counterfactual-real-rollout', cf.realRollout === true && cf.curves.length === 3);
ok('counterfactual-co2-positive', cf.summaryDelta.co2 > 0.0001, `dCO2=${cf.summaryDelta.co2}`);
ok('counterfactual-has-causal-chain', cf.causalChain.length >= 1);
ok('counterfactual-live-W-unmutated', Math.abs(W.gases.CO2 - beforeCO2) < 1e-6 && Math.abs(W.meanTemp - beforeTemp) < 1e-6 && W._tickIndex === beforeTick);

// 4. Causal Receipt Chain + Twin Diff
clearRuns();
const runA = captureRun('control');
const rec = issueReceipt({ tool: 'co2', cell: 100, intent: 'warm poles', delayYr: 50, delayLabel: 'polar melt', chain: cf.causalChain });
const chain = buildCausalChain(W.receipts, W.delayedHooks, rec.id);
ok('causal-chain-linked', chain.some((c) => c.kind === 'act') && chain.some((c) => c.kind === 'delayed'));

const runB = forkRunObject('perturbed', runA);
runB.snapshot.gases = { ...(runB.snapshot.gases || {}), CO2: (runA.snapshot.gases?.CO2 || 0) + 0.05 };
attachCausalChain(runB, chain);
const twin = diffRuns(runA, runB);
ok('twin-diff-detects-co2', twin && Math.abs(twin.gasDelta.CO2 - 0.05) < 1e-5 && twin.score > 0.04, JSON.stringify(twin));
ok('twin-diff-summary', typeof twin.summary === 'string' && twin.summary.includes('Twin Diff'));

console.log(`worker-twin: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
