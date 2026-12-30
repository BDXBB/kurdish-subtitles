const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function section(source, start, end) {
  const index = source.indexOf(start);
  const limit = source.indexOf(end, index);
  assert.ok(index >= 0 && limit > index, `section not found: ${start}`);
  return source.slice(index, limit);
}

function load(code, context) {
  vm.createContext(context);
  vm.runInContext(code, context);
  return context;
}

const storage = (values) => ({ local: { get: (keys, done) => done(values) } });

function runContent(stored) {
  const started = [];
  const context = load(section(read('src/content.js'), 'function Run()', '/// Call & Show ///'), {
    chrome: { storage: storage(stored) },
    settings: {},
    normalizeFontSize: (value) => value,
    setNativeYouTubeCaptionsHidden: (hidden) => started.push(hidden),
    setTimedtextForcedLanguage() {},
    observeYouTubeCaptions() {},
    initHoverPreviewSupport() {},
    main() {},
    window: { location: { hostname: 'www.youtube.com' } },
  });
  context.Run();
  return { enabled: context.settings.translationEnabled, hidden: started };
}

const tests = {
  'nothing is translated before the privacy policy is accepted'() {
    assert.deepEqual(runContent({ translationEnabled: true }), { enabled: false, hidden: [] });
    assert.deepEqual(runContent({ translationEnabled: true, privacyConsent: 1 }), { enabled: true, hidden: [true] });
  },

  async 'the server is not contacted before consent'() {
    const background = read('src/background.js');
    for (const [stored, expected] of [[{}, 0], [{ privacyConsent: 1 }, 1]]) {
      let registrations = 0;
      const context = load(
        section(background, 'function hasPrivacyConsent', 'async function refreshClientConfig'),
        {
          chrome: { storage: storage(stored) },
          KurdishPlatform: {
            ensureInstallation: async () => { registrations++; throw new Error('stop here'); },
          },
          console: { warn() {} },
        },
      );
      await context.bootstrapPlatform();
      assert.equal(registrations, expected);
    }
    assert.match(background, /consent_required/);
  },

  'the popup asks for consent and links both documents'() {
    const popup = read('popup.html');
    assert.match(popup, /id="consent-accept"/);
    assert.match(popup, /href="privacy\.html"/);
    assert.match(popup, /href="terms\.html"/);
    assert.match(read('popup.js'), /privacyConsent/);
  },

  'the legal pages ship with every build'() {
    const packaging = read('scripts/package-extension.js');
    for (const file of ['privacy.html', 'terms.html']) {
      assert.ok(fs.existsSync(path.join(__dirname, '..', file)), file);
      assert.ok(packaging.includes(`'${file}'`), `${file} is not packaged`);
    }
  },
};

async function main() {
  for (const [name, test] of Object.entries(tests)) {
    try {
      await test();
      console.log(`ok   ${name}`);
    } catch (error) {
      process.exitCode = 1;
      console.log(`FAIL ${name}: ${error.message.split('\n')[0]}`);
    }
  }
}

main();
