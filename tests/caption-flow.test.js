const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadCaptionFlow() {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'platform', 'caption-flow.js'), 'utf8');
  const sandbox = { self: {}, globalThis: {} };
  sandbox.globalThis = sandbox.self;
  vm.runInNewContext(code, sandbox);
  return sandbox.self.KurdishCaptionFlow;
}

function main() {
  const flow = loadCaptionFlow();
  const original = [
    { id: 'a', start: 0, end: 1.5, text: 'Hello' },
    { id: 'b', start: 1.5, end: 3, text: 'World' },
  ];
  const translated = [
    { id: 'a', start: 99, end: 100, text: 'سڵاو' },
    { id: 'b', start: 200, end: 201, text: 'جیهان' },
  ];
  const merged = flow.reattachTiming(original, translated);
  assert.strictEqual(merged[0].start, 0);
  assert.strictEqual(merged[0].end, 1.5);
  assert.strictEqual(merged[0].text, 'سڵاو');
  assert.strictEqual(merged[1].id, 'b');
  assert.strictEqual(merged[1].start, 1.5);
  assert.strictEqual(merged[1].text, 'جیهان');

  const resolveJson = {
    translations: {
      ckb: {
        available: true,
        trusted: true,
        cached: true,
        guide_version: '2',
        segments: [{ id: 'a', start: 0, end: 1, text: 'سڵاو' }],
      },
    },
  };
  const picked = flow.pickResolvedTranslation(resolveJson, 'ckb');
  assert.ok(picked);
  assert.strictEqual(picked.trusted, true);
  assert.strictEqual(picked.guide_version, '2');
  assert.strictEqual(picked.segments[0].text, 'سڵاو');

  assert.strictEqual(flow.shouldUseClientFallback('not_configured', 422), true);
  assert.strictEqual(flow.shouldUseClientFallback('rate_limited', 429), true);
  assert.strictEqual(flow.shouldUseClientFallback(null, 200), false);

  console.log('caption-flow tests passed');
}

main();
