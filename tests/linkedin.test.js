const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const content = read('src/content.js');
const background = read('src/background.js');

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

const CAPTIONS_URL = 'https://www.linkedin.com/ambry/?x-ambry-um-filename=a.vtt';
const CUES = [{ start: 0, end: 3, text: 'Hello' }];

function linkedInContext({ dataset, textTracks = [], cached = null } = {}) {
  const calls = { fetched: [], saved: [] };
  const video = { dataset: dataset || {}, textTracks };
  const context = load(section(content, 'function buildLinkedInCacheId', 'async function fetchSubtitlesForHost'), {
    URL,
    document: { querySelector: (selector) => (selector === '.video-js' ? null : video) },
    settings: { Tolanguagevalue: 'ckb' },
    subtitlesAreTranslated: true,
    setSubtitleStatusReason() {},
    ensurePersistentTranslationCache: async () => {},
    getSubtitleCache: async () => cached,
    queueSubtitleCacheSave: (id, lang, subs, translated) => calls.saved.push([id, translated]),
    GetpsVTT: async (url) => { calls.fetched.push(url); return CUES; },
  });
  return { context, calls };
}

const tests = {
  async 'captions come from the video element and are cached per video asset'() {
    const { context, calls } = linkedInContext({
      dataset: { captionsUrl: CAPTIONS_URL, digitalmediaAssetUrn: 'urn:li:lyndaVideo:1' },
    });
    assert.deepEqual(await context.fetchLinkedInSubtitles(), CUES);
    assert.deepEqual(calls.fetched, [CAPTIONS_URL]);
    assert.deepEqual(calls.saved, [['linkedin:urn:li:lyndaVideo:1', false]]);
    assert.equal(context.subtitlesAreTranslated, false);
  },

  async 'a caption URL outside LinkedIn is never fetched'() {
    for (const captionsUrl of ['https://linkedin.com.evil.test/a.vtt', 'http://www.linkedin.com/a.vtt', 'not a url']) {
      const { context, calls } = linkedInContext({ dataset: { captionsUrl } });
      assert.equal(await context.fetchLinkedInSubtitles(), undefined);
      assert.deepEqual(calls.fetched, []);
    }
  },

  'Chrome only accepts whole-origin patterns for web accessible resources'() {
    const manifest = JSON.parse(read('manifest.json'));
    for (const pattern of manifest.web_accessible_resources.flatMap((entry) => entry.matches)) {
      assert.match(pattern, /^https:\/\/[^/]+\/\*$/);
    }
  },

  async 'the player text track is used when there is no caption URL'() {
    const track = { language: 'en', kind: 'captions', mode: 'disabled', cues: [{ startTime: 1, endTime: 2, text: 'Hi\nthere' }] };
    const { context, calls } = linkedInContext({ textTracks: [track] });
    const result = await context.fetchLinkedInSubtitles();
    assert.deepEqual(JSON.parse(JSON.stringify(result)), [{ start: 1, end: 2, text: 'Hi there' }]);
    assert.equal(track.mode, 'hidden');
    assert.deepEqual(calls.saved, []);
  },

  async 'the signed-in player caption on screen is translated as it appears'() {
    let cues = ['Remote  tools\nhelp'];
    const shown = [];
    const display = { style: {}, querySelectorAll: () => cues.map((text) => ({ textContent: text })) };
    const video = { dataset: {}, textTracks: [], closest: () => ({ querySelector: () => display }) };
    const context = load(section(content, 'function buildLinkedInCacheId', 'async function fetchSubtitlesForHost'), {
      document: { querySelector: () => video },
      settings: { translationEnabled: true },
      normalizeSubtitleText: (text) => text.replace(/\s+/g, ' ').trim(),
      getCachedTranslation: () => null,
      enqueueTranslation: async (text) => `ckb:${text}`,
      showSubtitle: (text) => shown.push(text),
    });
    await context.syncLinkedInLiveCaption();
    await context.syncLinkedInLiveCaption();
    assert.deepEqual(shown, ['ckb:Remote tools help']);
    assert.equal(display.style.opacity, '0');
    cues = [];
    await context.syncLinkedInLiveCaption();
    assert.equal(shown.at(-1), '');
    context.settings.translationEnabled = false;
    await context.syncLinkedInLiveCaption();
    assert.equal(display.style.opacity, '');
  },

  async 'a player without a caption file is not reloaded on every page change'() {
    const context = load(section(content, 'async function main()', 'const AI_MODEL_AUTO'), {
      mainInFlight: false,
      mainQueued: false,
      subtitleFetchRequestId: 0,
      lastVideoSrc: 'blob:lesson',
      settings: { translationEnabled: true },
      window: { location: { hostname: 'www.linkedin.com' } },
      // StopACleanup forgets the video, which made the observer call main() again.
      StopACleanup: () => { context.lastVideoSrc = null; },
      getCurrentVideoSrc: () => 'blob:lesson',
      fetchSubtitlesForHost: async () => undefined,
      console,
    });
    const running = context.main();
    assert.equal(context.lastVideoSrc, 'blob:lesson');
    await running;
    assert.equal(context.lastVideoSrc, 'blob:lesson');
  },

  async 'the whole caption track is read from the signed-in player'() {
    let bridge;
    const attributes = {};
    const track = { language: 'en-US', mode: 'disabled', cues: [{ startTime: 0, endTime: 2, text: 'Hi\nthere' }] };
    const element = {
      player: { textTracks: () => [track] },
      setAttribute: (name, value) => { attributes[name] = value; },
      getAttribute: (name) => attributes[name] ?? null,
      removeAttribute: (name) => { delete attributes[name]; },
    };
    const video = { dataset: {}, textTracks: [] };
    const document = {
      querySelector: (selector) => (selector === '.video-js' ? element : video),
      addEventListener: (name, listener) => { bridge = listener; },
      dispatchEvent: () => bridge(),
    };
    load(read('src/caption/linkedin_cues.js'), { document });
    const loaded = [];
    const context = load(section(content, 'function buildLinkedInCacheId', 'async function fetchSubtitlesForHost'), {
      document,
      CustomEvent: class {},
      window: { location: { pathname: '/learning/course/lesson' } },
      subtitlesAreTranslated: true,
      setSubtitleStatusReason() {},
      ensurePersistentTranslationCache: async (id) => loaded.push(id),
      normalizeSubtitleText: (text) => text.replace(/\s+/g, ' ').trim(),
    });
    const result = await context.fetchLinkedInSubtitles();
    assert.deepEqual(JSON.parse(JSON.stringify(result)), [{ start: 0, end: 2, text: 'Hi there' }]);
    assert.equal(track.mode, 'hidden');
    assert.equal(context.subtitlesAreTranslated, false);
    assert.deepEqual(loaded, ['linkedin:/learning/course/lesson']);
  },

  async 'subtitles are reloaded only when the player has a different caption track'() {
    let text = 'first lesson';
    let reloads = 0;
    let now = 0;
    const element = {
      setAttribute() {},
      removeAttribute() {},
      getAttribute: () => JSON.stringify([[0, 2, text]]),
    };
    const video = { dataset: {}, textTracks: [] };
    const context = load(section(content, 'function buildLinkedInCacheId', 'async function fetchSubtitlesForHost'), {
      document: { querySelector: (selector) => (selector === '.video-js' ? element : video), dispatchEvent() {} },
      CustomEvent: class {},
      Date: { now: () => (now += 1000) },
      window: { location: { pathname: '/learning/course/lesson' } },
      settings: { translationEnabled: true },
      mainInFlight: false,
      main: () => { reloads += 1; },
      setSubtitleStatusReason() {},
      ensurePersistentTranslationCache: async () => {},
      normalizeSubtitleText: (value) => value,
    });
    await context.fetchLinkedInSubtitles();
    context.refreshLinkedInCues();
    assert.equal(reloads, 0);
    text = 'second lesson';
    context.refreshLinkedInCues();
    assert.equal(reloads, 1);
  },

  'both builds load the LinkedIn caption bridge'() {
    for (const file of ['manifest.json', 'manifest-firefox.json']) {
      const entry = JSON.parse(read(file)).content_scripts.find((item) => item.js.includes('src/caption/linkedin_cues.js'));
      assert.deepEqual(entry.matches, ['https://www.linkedin.com/learning/*']);
      assert.equal(entry.world, file === 'manifest.json' ? 'MAIN' : undefined);
    }
    assert.ok(read('scripts/package-extension.js').includes('src/caption/linkedin_cues.js'));
  },

  'a VTT file with Windows line endings is split into cues'() {
    const context = load(section(content, 'function PsTTV', 'async function translateAndShow'), { console });
    const cues = context.PsTTV('WEBVTT\r\n\r\n1\r\n00:00:00.002 --> 00:00:03.004\r\nFirst\r\n\r\n2\r\n00:00:03.004 --> 00:00:07.006\r\nSecond\r\n');
    assert.deepEqual(JSON.parse(JSON.stringify(cues)), [
      { start: 0.002, end: 3.004, text: 'First' },
      { start: 3.004, end: 7.006, text: 'Second' },
    ]);
  },

  'only LinkedIn Learning pages count as supported'() {
    const context = load(section(background, 'function isSupportedHostUrl', 'async function ensureHostContentScripts'), { URL });
    assert.equal(context.isSupportedHostUrl('https://www.linkedin.com/learning/course/lesson'), true);
    assert.equal(context.isSupportedHostUrl('https://www.linkedin.com/feed/'), false);
    assert.equal(context.isSupportedHostUrl('https://www.linkedin.com.evil.test/learning/a'), false);
    for (const file of ['manifest.json', 'manifest-firefox.json']) {
      const manifest = JSON.parse(read(file));
      assert.ok(manifest.content_scripts[0].matches.includes('https://www.linkedin.com/learning/*'), file);
      assert.ok((manifest.host_permissions || manifest.permissions).includes('https://www.linkedin.com/learning/*'), file);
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
