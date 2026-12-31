const assert = require('assert');
const fs = require('fs');
const path = require('path');

function main() {
  const config = fs.readFileSync(path.join(__dirname, '..', 'src', 'platform', 'config.js'), 'utf8');
  assert.match(config, /https:\/\/kurdishsub\.bdxhq\.com/);
  assert.doesNotMatch(config, /127\.0\.0\.1:8081/);
  assert.match(config, /PREMIUM_ENABLED\s*=\s*false/);

  const background = fs.readFileSync(path.join(__dirname, '..', 'src', 'background.js'), 'utf8');
  assert.match(background, /isAiFetchAllowed/);
  assert.match(background, /Endpoint not allowed/);
  assert.match(background, /API_AI_TRANSLATE_CAPTIONS/);
  assert.match(background, /API_CAPTIONS_UPLOAD_TRANSLATION/);
  assert.match(background, /translate_to/);
  assert.doesNotMatch(background, /declarativeNetRequest/);

  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
  assert.strictEqual(manifest.version, '2.4.0');
  assert.ok(manifest.host_permissions.includes('https://kurdishsub.bdxhq.com/*'));
  assert.ok(!manifest.permissions.includes('declarativeNetRequest'));
  assert.ok(!JSON.stringify(manifest.host_permissions).includes('127.0.0.1'));

  const ff = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest-firefox.json'), 'utf8'));
  assert.strictEqual(ff.version, '2.4.0');
  assert.strictEqual(ff.manifest_version, 2);
  assert.ok(ff.browser_specific_settings.gecko.id);

  const content = fs.readFileSync(path.join(__dirname, '..', 'src', 'content.js'), 'utf8');
  assert.match(content, /API_AI_TRANSLATE_CAPTIONS/);
  assert.match(content, /reattachCaptionTiming|reattachTiming/);
  assert.match(content, /SERVER_TRANSLATE_ENABLED/);

  console.log('ai-fetch-allowlist / release static checks passed');
}

main();
