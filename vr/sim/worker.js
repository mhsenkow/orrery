// @provenance look
/** Off-main-thread Simulation Worker with Transferable snapshots & counterfactual rollouts (Wave 4 #14).
 *  Main thread owns WebGL2; worker runs headless ticks and counterfactual forks
 *  and streams zero-copy Transferable Float32Array snapshots back. */

/// <reference lib="webworker" />

export const TRANSFER_FIELDS = Object.freeze(['h', 'temp', 'moist', 'clouds', 'ice', 'life', 'precip']);

/** Pack core surface Float32Array fields into Transferable buffers for zero-copy postMessage. */
export function packTransferableSnapshot(W) {
  const fields = {};
  const transferables = [];
  for (const key of TRANSFER_FIELDS) {
    const src = W?.[key];
    if (src && ArrayBuffer.isView(src)) {
      const copy = new Float32Array(src.length);
      copy.set(src);
      fields[key] = copy.buffer;
      transferables.push(copy.buffer);
    }
  }
  const payload = {
    n: W?.h?.length || 0,
    ageYr: W?.ageYr ?? 0,
    year: W?.year ?? 0,
    seaLevel: W?.seaLevel ?? 0,
    meanTemp: W?.meanTemp ?? 0,
    meanLife: W?.meanLife ?? 0,
    iceFrac: W?.iceFrac ?? 0,
    health: W?.health ?? 0.5,
    state: W?.state || 'temperate',
    gases: W?.gases ? { ...W.gases } : {},
    fields,
  };
  return { payload, transferables };
}

/** Apply a received Transferable snapshot onto a main-thread mirror object. */
export function unpackTransferableSnapshot(payload, target = {}) {
  if (!payload || typeof payload !== 'object') return target;
  target.ageYr = payload.ageYr;
  target.year = payload.year;
  target.seaLevel = payload.seaLevel;
  target.meanTemp = payload.meanTemp;
  target.meanLife = payload.meanLife;
  target.iceFrac = payload.iceFrac;
  target.health = payload.health;
  target.state = payload.state;
  if (payload.gases) target.gases = { ...payload.gases };
  if (payload.fields) {
    for (const key of TRANSFER_FIELDS) {
      const buf = payload.fields[key];
      if (buf instanceof ArrayBuffer) target[key] = new Float32Array(buf);
    }
  }
  return target;
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  let ready = false;
  let mod = null;

  const boot = async () => {
    const worldMod = await import('../world.js');
    const receiptMod = await import('./god/receipt.js');
    mod = { ...worldMod, ...receiptMod };
    ready = true;
    self.postMessage({ type: 'ready' });
  };

  self.onmessage = async (ev) => {
    const msg = ev.data || {};
    try {
      if (msg.type === 'init') {
        await boot();
        return;
      }
      if (!ready) await boot();
      if (msg.type === 'generate') {
        const rule = mod.RULESETS.find((r) => r.id === msg.ruleId) || mod.RULESETS[0];
        mod.generate(msg.seed || 0, { ...rule, deepTime: !!msg.deepTime });
        const { payload, transferables } = packTransferableSnapshot(mod.W);
        self.postMessage({ type: 'generated', seed: msg.seed, ...payload }, transferables);
        return;
      }
      if (msg.type === 'tick') {
        const n = Math.max(1, msg.ticks | 0 || 1);
        for (let i = 0; i < n; i++) mod.simTick(true);
        const { payload, transferables } = packTransferableSnapshot(mod.W);
        self.postMessage({
          type: 'tickDone',
          ...payload,
          O2: mod.W.gases?.O2 ?? 0,
          hashHint: (mod.W.meanTemp * 1e6 + mod.W.meanLife * 1e3) | 0,
        }, transferables);
        return;
      }
      if (msg.type === 'counterfactual') {
        const result = mod.counterfactualRollout(msg.tool, msg.cell ?? 0, {
          steps: msg.steps ?? 4,
          magnitude: msg.magnitude ?? 1,
        });
        self.postMessage({ type: 'counterfactualDone', requestId: msg.requestId, result });
        return;
      }
    } catch (e) {
      self.postMessage({ type: 'error', message: String(e?.message || e) });
    }
  };
}
