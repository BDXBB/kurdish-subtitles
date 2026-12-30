const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf8');
function section(start, end) {
  const index = source.indexOf(start);
  const limit = source.indexOf(end, index);
  assert.ok(index >= 0 && limit > index);
  return source.slice(index, limit);
}

async function main() {
  let now = 100000;
  const calls = [];
  const responses = [];
  const context = {
    Date: { now: () => now, parse: Date.parse },
    settings: { uiLanguage: 'en' },
    aiState: { modelsByProvider: { pollinations: ['openai-fast', 'openai-large'] } },
    chrome: { runtime: { sendMessage() {} } },
    sendBackgroundMessage: async () => ({ success: false }),
    proxyFetch: async (url, options) => {
      calls.push([new URL(url).hostname, JSON.parse(options.body).model, options.headers.Authorization, url]);
      return responses.shift();
    },
  };
  vm.runInNewContext([
    section('const AI_MODEL_AUTO', 'const AI_LANGUAGE_OPTIONS'),
    section('function getAiUiLang()', 'function isSupportedHost()'),
    section('function getProviderById(', 'function resolveModelsEndpoint('),
    section('function extractContent(', 'function parseModelList('),
    section('function getModelCandidates(', 'function handleAiError('),
  ].join('\n'), context);
  const ask = (provider = 'auto') => context.callAiWithFallback({ messages: [] }, { provider, model: 'auto' });
  const success = () => Response.json({ choices: [{ message: { content: 'ok' } }] });

  responses.push(
    new Response('Free limit reached. Retry after 43s', { status: 402 }),
    new Response('<!doctype html>', { status: 429, headers: { 'Retry-After': '60' } }),
  );
  await assert.rejects(ask(), { message: 'Try again in 43 seconds.' });
  assert.equal(calls.length, 2);
  assert.equal(calls[1][3], 'https://g4f.space/v1/chat/completions');
  assert.equal(calls[1][2], undefined);
  await assert.rejects(ask('pollinations'), /43 seconds/);
  assert.equal(calls.length, 2);
  now += 60000;
  responses.push(new Response('<html>unavailable</html>'), success());
  assert.equal(await ask(), 'ok');
  assert.equal(calls.length, 4);
  assert.equal(calls.at(-1)[0], 'g4f.space');
  const noCredits = () => Response.json({ error: { type: 'insufficient_credits' } }, { status: 402 });
  responses.push(noCredits(), success());
  assert.equal(await context.callAiWithFallback({ messages: [] }, {
    provider: 'auto', model: 'auto', g4fKey: 'test-key'
  }), 'ok');
  assert.equal(calls[4][2], 'Bearer test-key');
  assert.equal(calls[5][0], 'text.pollinations.ai');
  assert.equal(calls[5][2], 'Bearer pollinations-free');
  responses.push(noCredits());
  await assert.rejects(ask('g4f'), /Insufficient G4F credits/);
  responses.push(Response.json({ error: { code: 'model_not_found' } }, { status: 404 }), success());
  assert.equal(await ask('pollinations'), 'ok');
  assert.equal(calls.at(-1)[1], 'openai-fast');
  responses.push(new Response('Retry after 10s', { status: 503 }));
  await assert.rejects(ask('pollinations'), /10 seconds/);
  assert.equal(calls.length, 10);
  console.log('AI provider fallback tests passed');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
