const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webcrypto } = require('crypto');

const SECRET = 'unit-test-secret';
const TIMESTAMP = '1700000000';
const NONCE = 'aabbccddeeff00112233445566778899';
const POST_BODY = '{"messages":[{"role":"user","content":"hi"}]}';
const EXPECTED_EMPTY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const EXPECTED_POST_SIG = '93308e38e335a04d04561b9dc77e71ab3fcf678bbee2651facfd8b34df6e4e1c';
const EXPECTED_GET_SIG = 'b51e522bc69e8d604ee6db199d0c84247db24701470b7af7ef5d1af177d5fa80';

function phpSign(secret, timestamp, nonce, method, path, body) {
  const normalizedPath = '/' + String(path || '').replace(/^\/+/, '');
  const bodyHash = crypto.createHash('sha256').update(body || '', 'utf8').digest('hex');
  const payload = [String(timestamp), String(nonce), String(method || 'GET').toUpperCase(), normalizedPath, bodyHash].join('\n');
  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

async function loadExtensionHmac() {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'platform', 'hmac.js'), 'utf8');
  const sandbox = {
    self: { crypto: webcrypto, KurdishPlatform: {} },
    TextEncoder,
    TextDecoder,
  };
  sandbox.globalThis = sandbox.self;
  vm.runInNewContext(code, sandbox);
  return sandbox.self.KurdishPlatform;
}

async function main() {
  assert.strictEqual(crypto.createHash('sha256').update('', 'utf8').digest('hex'), EXPECTED_EMPTY_SHA);

  const postSig = phpSign(SECRET, TIMESTAMP, NONCE, 'POST', '/api/v1/chat', POST_BODY);
  const getSig = phpSign(SECRET, TIMESTAMP, NONCE, 'GET', '/api/v1/models', '');
  assert.strictEqual(postSig, EXPECTED_POST_SIG);
  assert.strictEqual(getSig, EXPECTED_GET_SIG);

  const Platform = await loadExtensionHmac();
  const extPost = await Platform.signRequest({
    secret: SECRET,
    timestamp: TIMESTAMP,
    nonce: NONCE,
    method: 'POST',
    path: '/api/v1/chat',
    body: POST_BODY,
  });
  const extGet = await Platform.signRequest({
    secret: SECRET,
    timestamp: TIMESTAMP,
    nonce: NONCE,
    method: 'GET',
    path: 'api/v1/models',
    body: '',
  });
  assert.strictEqual(extPost, EXPECTED_POST_SIG);
  assert.strictEqual(extGet, EXPECTED_GET_SIG);

  const queryPathSig = await Platform.signRequest({
    secret: SECRET,
    timestamp: TIMESTAMP,
    nonce: NONCE,
    method: 'GET',
    path: '/api/v1/models?x=1',
    body: '',
  });
  assert.notStrictEqual(queryPathSig, EXPECTED_GET_SIG, 'PATH must not include a query string');

  const background = fs.readFileSync(path.join(__dirname, '..', 'src', 'background.js'), 'utf8');
  assert.match(background, /premium_monthly/);
  assert.doesNotMatch(background, /amount:\s*[0-9]/);
  assert.match(background, /API_CAPTIONS_RESOLVE/);
  assert.match(background, /API_AI_TRANSLATE_CAPTIONS/);
  assert.match(background, /\/api\/v1\/chat/);
  assert.doesNotMatch(background, /EnsureEntitlement/);

  const content = fs.readFileSync(path.join(__dirname, '..', 'src', 'content.js'), 'utf8');
  assert.match(content, /API_CAPTIONS_RESOLVE/);
  assert.match(content, /API_AI_TRANSLATE_CAPTIONS/);
  assert.doesNotMatch(content, /INSTALLATION_SECRET/);

  const config = fs.readFileSync(path.join(__dirname, '..', 'src', 'platform', 'config.js'), 'utf8');
  assert.match(config, /kurdishsub\.bdxhq\.com/);

  const apiLayer = fs.readFileSync(path.join(__dirname, '..', 'src', 'platform', 'api.js'), 'utf8');
  assert.match(apiLayer, /authRecoverableCodes|unknown_installation/);
  assert.doesNotMatch(apiLayer, /if \(result\.status === 401\) \{\s*await registerInstallation\(\)/);

  console.log('hmac contract tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
