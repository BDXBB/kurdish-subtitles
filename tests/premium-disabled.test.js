const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadConfig() {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'platform', 'config.js'), 'utf8');
  const sandbox = { self: {}, globalThis: {} };
  sandbox.globalThis = sandbox.self;
  vm.runInNewContext(code, sandbox);
  return sandbox.self.KurdishPlatform;
}

function main() {
  const Platform = loadConfig();
  assert.strictEqual(Platform.PREMIUM_ENABLED, false);

  const popupJs = fs.readFileSync(path.join(__dirname, '..', 'popup.js'), 'utf8');
  assert.match(popupJs, /isPremiumEnabled|PREMIUM_ENABLED/);
  assert.match(popupJs, /premiumBox\.hidden\s*=\s*true|premium-box[\s\S]*hidden/);

  const popupHtml = fs.readFileSync(path.join(__dirname, '..', 'popup.html'), 'utf8');
  assert.match(popupHtml, /id="premium-box"[^>]*hidden/);
  assert.match(popupHtml, /src\/platform\/config\.js/);

  const background = fs.readFileSync(path.join(__dirname, '..', 'src', 'background.js'), 'utf8');
  assert.match(background, /requirePremiumEnabled|premium_disabled/);
  assert.match(background, /API_BILLING_CREATE/);
  assert.match(background, /API_LICENSE/);
  assert.match(background, /premium_monthly/);

  const content = fs.readFileSync(path.join(__dirname, '..', 'src', 'content.js'), 'utf8');
  assert.match(content, /API_AI_TRANSLATE_CAPTIONS/);
  assert.match(content, /SERVER_TRANSLATE_ENABLED/);
  assert.match(content, /CLIENT_FALLBACK_ENABLED/);
  assert.match(content, /ckb/);
  assert.doesNotMatch(content, /PREMIUM_ENABLED\s*=\s*false[\s\S]{0,80}API_AI_TRANSLATE/);

  console.log('premium-disabled tests passed');
}

main();
