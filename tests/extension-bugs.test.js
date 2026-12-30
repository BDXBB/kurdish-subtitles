const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const content = fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf8');
const background = fs.readFileSync(path.join(__dirname, '../src/background.js'), 'utf8');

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

function chatContext(extra) {
  const messages = [];
  return {
    messages,
    context: {
      aiUi: { input: { value: 'typed' }, send: { disabled: false } },
      window: { prompt() {} },
      prompt() {},
      appendChatMessage: (role, text) => messages.push([role, text]),
      appendTypingMessage: () => null,
      renderMessageContent() {},
      setAiBusy() {},
      setAiStatus() {},
      setAiOutput() {},
      getAiUiLang: () => ({}),
      readAiSettingsFromUi: () => ({ contextMode: 'full' }),
      resolveOutputLanguageLabel: () => 'Kurdish',
      aiState: { subtitles: [{ text: 'a' }] },
      buildTranscriptText: () => 'a',
      chunkTranscript: (text) => [text],
      callAiWithFallback: async () => 'answer',
      handleAiError(error) { throw error; },
      ...extra,
    },
  };
}

const tests = {
  async 'image analysis posts the question and the answer'() {
    const { messages, context } = chatContext({
      fileToDataUrl: async () => 'data:image/png;base64,AA==',
      getImageProviderOrder: () => ['openai'],
      ensureImageKeysForProvider() {},
      callOpenAiImageAnalysis: async () => 'a cat',
    });
    load(section(content, 'async function runAiImageAnalyze', 'async function runAiSummary'), context);
    await context.runAiImageAnalyze({});
    assert.deepEqual(messages, [['user', 'typed'], ['assistant', 'a cat']]);
    assert.equal(context.aiUi.input.value, '');
  },

  async 'retry does not repeat the question and keeps typed text'() {
    const { messages, context } = chatContext();
    load(section(content, 'async function runAiChat', 'async function runAiImprove'), context);
    await context.runAiChat('old question', { querySelector: () => ({}), scrollIntoView() {} });
    assert.deepEqual(messages, []);
    assert.equal(context.aiUi.input.value, 'typed');
  },

  'markdown output cannot inject HTML or script links'() {
    const context = load(section(content, 'function parseMarkdown', '// Get UI language'), {});
    const html = context.parseMarkdown('<img src=x onerror=alert(1)> [a](javascript:alert(1)) [b](https://e.com/"onclick="x)');
    assert.doesNotMatch(html, /<img/);
    assert.doesNotMatch(html, /href="javascript:/i);
    assert.doesNotMatch(html, /"onclick="/);
    assert.match(context.parseMarkdown('**bold** [ok](https://e.com)'), /<strong>bold<\/strong> <a href="https:\/\/e\.com"/);
  },

  async 'failed client translation is neither cached as translated nor uploaded'() {
    const saved = [];
    const uploaded = [];
    const context = load(section(content, 'async function ensureServerOrFallbackTranslation', 'async function proxyFetch'), {
      getTranslatePreferences: async () => ({ SERVER_TRANSLATE_ENABLED: false }),
      settings: { Tolanguagevalue: 'ckb' },
      normalizeLang: (value) => value,
      normalizeLaravelSegments: (segments) => segments,
      translateText: async () => null,
      subtitlesAreTranslated: false,
      lastResolvedCaptionId: null,
      setSubtitleStatusReason() {},
      queueSubtitleCacheSave: (id, lang, segments, translated) => saved.push(translated),
      uploadClientCaptionTranslation: async () => uploaded.push(true),
    });
    const result = await context.ensureServerOrFallbackTranslation('youtube', 'v', [{ id: 's1', start: 0, end: 1, text: 'Hello' }], 'cache', false);
    assert.equal(result[0].text, 'Hello');
    assert.equal(context.subtitlesAreTranslated, false);
    assert.deepEqual(saved, [false]);
    assert.equal(uploaded.length, 0);
  },

  async 'the saved custom provider origin is allowed, other origins are not'() {
    const context = load(section(background, 'function isAiFetchAllowed', 'chrome.runtime.onMessage.addListener'), {
      URL,
      KurdishPlatform: { AI_FETCH_ALLOWLIST: ['https://api.openai.com'] },
      chrome: { storage: { local: { get: (keys, done) => done({ AI_BASE_URL: 'https://llm.example.com/v1/' }) } } },
    });
    const allowed = (url) => context.isAiFetchAllowed(url);
    assert.equal(await allowed('https://llm.example.com/v1/chat/completions'), true);
    assert.equal(await allowed('https://api.openai.com/v1/models'), true);
    assert.equal(await allowed('https://llm.example.com.evil.test/v1/models'), false);
    assert.equal(await allowed('https://other.example.com/v1/models'), false);
    assert.equal(await allowed('http://llm.example.com/v1/models'), false);
    assert.match(background, /await isAiFetchAllowed\(/);
  },

  'reload restarts subtitle loading instead of only clicking CC'() {
    const calls = [];
    const context = load(section(content, 'function reloadSubtitles()', 'const currentPreviewBtn'), {
      settings: { translationEnabled: true },
      subtitleFetchRequestId: 1,
      window: { location: { hostname: 'www.udemy.com' } },
      document: { querySelector: () => null },
      setTimeout() {},
      setTimedtextForcedLanguage() {},
      setNativeYouTubeCaptionsHidden() {},
      main: () => calls.push('main'),
    });
    context.reloadSubtitles();
    assert.deepEqual(calls, ['main']);
    assert.equal(context.subtitleFetchRequestId, 2);
  },

  async 'a transcript that finishes loading after navigation is discarded'() {
    let finish;
    const context = load(
      section(content, 'function resetAiStateForNewVideo', 'function buildTranscriptText') +
      section(content, 'async function loadSubtitlesOnly', 'async function main()'),
      {
        aiUi: { panel: { classList: { contains: () => false } } },
        aiState: { generation: 0 },
        window: { location: { href: 'https://youtube.com/watch?v=old', hostname: 'youtube.com' } },
        subtitles: null,
        subtitleFetchRequestId: 1,
        lastVideoSrc: null,
        fetchSubtitlesForHost: () => new Promise((resolve) => { finish = resolve; }),
        getCurrentVideoSrc: () => 'src',
        setSubtitleStatusReason() {},
        getAiUiLang: () => ({}),
        setAiTranscriptStatus() {},
        setAiStatus() {},
        getVideoMetadata: () => ({}),
        updateVideoHeader() {},
        clearAiChat() {},
        appendSystemMessage() {},
      },
    );
    const pending = context.loadAiTranscript();
    context.subtitleFetchRequestId++;
    context.resetAiStateForNewVideo();
    finish([{ text: 'old video' }]);
    assert.equal(await pending, null);
    assert.equal(context.aiState.subtitles, null);
    assert.equal(context.subtitles, null);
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
