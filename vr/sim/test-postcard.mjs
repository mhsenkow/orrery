#!/usr/bin/env node
// @provenance look
/** Tests for #11: burned-in Postcard renderer + allowlisted ORRY1: share codes. */

import {
  SHARE_PREFIX,
  encodeShareCode,
  decodeShareCode,
  buildPostcardMetadata,
  renderPostcardCanvas,
  parseShareOrWorldInput,
} from './postcard.js';

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) pass++;
  else { fail++; console.error('FAIL:', msg); }
}

// 1. Round-trip valid share codes
const c1 = encodeShareCode({
  seed: 424242,
  world: 'earth',
  landscape: 'pangaea',
  epoch: 'holocene',
  title: 'Pangaea Test',
});
ok(c1.startsWith(SHARE_PREFIX), 'share code starts with ORRY1:');
const d1 = decodeShareCode(c1);
ok(d1.ok === true, 'valid code decodes cleanly');
ok(d1.payload.seed === 424242, 'seed round-trips');
ok(d1.payload.world === 'earth', 'world round-trips');
ok(d1.payload.landscape === 'pangaea', 'landscape round-trips');
ok(d1.payload.epoch === 'holocene', 'epoch round-trips');
ok(d1.payload.title === 'Pangaea Test', 'title round-trips');

// 2. Hostile / malformed share codes MUST be rejected cleanly
ok(!decodeShareCode(null).ok, 'rejects null');
ok(!decodeShareCode('BAD:abc').ok, 'rejects wrong prefix');
ok(!decodeShareCode(SHARE_PREFIX + 'A'.repeat(600)).ok, 'rejects oversized payload');
ok(!decodeShareCode(SHARE_PREFIX + '!!!notbase64!!!').ok, 'rejects invalid base64url');

function fakeCode(obj) {
  return SHARE_PREFIX + Buffer.from(JSON.stringify(obj), 'utf8')
    .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
ok(!decodeShareCode(fakeCode({ v: 2, seed: 1, world: 'earth' })).ok, 'rejects wrong version');
ok(!decodeShareCode(fakeCode({ v: 1, seed: -5, world: 'earth' })).ok, 'rejects negative seed');
ok(!decodeShareCode(fakeCode({ v: 1, seed: 1, world: 'earth', evil: true })).ok, 'rejects unknown key');
ok(!decodeShareCode(fakeCode({ v: 1, seed: 1, world: '<script>' })).ok, 'rejects unsafe world id');
ok(!decodeShareCode(fakeCode({ v: 1, seed: 1, world: 'earth', landscape: 'hack' })).ok, 'rejects unknown landscape');
// Raw JSON prototype pollution attempt
const protoRaw = '{"v":1,"seed":1,"world":"earth","__proto__":{"polluted":true}}';
const protoCode = SHARE_PREFIX + Buffer.from(protoRaw, 'utf8')
  .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
ok(!decodeShareCode(protoCode).ok, 'rejects __proto__ key');
ok(({}).polluted === undefined, 'Object.prototype remains clean');

// 3. Unified parser accepts ORRY1: and rejects malformed ORRY1:
const parsed = parseShareOrWorldInput(c1);
ok(parsed && parsed.seed === 424242 && parsed.world === 'earth', 'parseShareOrWorldInput decodes ORRY1:');
ok(parseShareOrWorldInput('ORRY1:invalid!') === null, 'parseShareOrWorldInput rejects bad ORRY1:');

// 4. Postcard metadata + mock 2D canvas rendering
const fakeW = {
  seed: 987654,
  _ruleId: 'mars',
  _landscape: 'dichotomy',
  globalTempC: -58.4,
  gases: { O2: 0.0013 },
  bioCover: 0.04,
  iceCover: 0.12,
  ageYr: 4.5e9,
  rule: { name: 'Mars' },
};
const meta = buildPostcardMetadata(fakeW);
ok(meta.title === 'Mars', 'metadata carries world title');
ok(meta.shareCode.startsWith(SHARE_PREFIX), 'metadata embeds valid ORRY1 share code');
ok(decodeShareCode(meta.shareCode).ok, 'metadata share code passes strict validator');
ok(meta.ageLabel === '4.50 Ga', `ageLabel formatted (${meta.ageLabel})`);

const drawnText = [];
const mockCtx = {
  fillStyle: '',
  font: '',
  textAlign: 'left',
  fillRect() {},
  drawImage() {},
  fillText(t) { drawnText.push(String(t)); },
};
const mockCanvas = { width: 0, height: 0, getContext: () => mockCtx };
const srcCanvas = { width: 800, height: 500 };
const out = renderPostcardCanvas(srcCanvas, meta, { targetCanvas: mockCanvas });
ok(out === mockCanvas && out.width === 800 && out.height > 500, 'renderPostcardCanvas sizes plate below frame');
ok(drawnText.some((t) => t.includes('Mars')), 'burned-in title drawn');
ok(drawnText.some((t) => t.includes(SHARE_PREFIX)), 'burned-in ORRY1 share code drawn');

console.log(`postcard: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
