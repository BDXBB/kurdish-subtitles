const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadYoutubeCaptions() {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'platform', 'youtube-captions.js'), 'utf8');
  const sandbox = { self: {}, globalThis: {}, URL };
  sandbox.globalThis = sandbox.self;
  vm.runInNewContext(code, sandbox);
  return sandbox.self.KurdishYoutubeCaptions;
}

function loadCaptionOdSource() {
  return fs.readFileSync(path.join(__dirname, '..', 'src', 'caption', 'yt_caption_od.js'), 'utf8');
}

function loadContentSource() {
  return fs.readFileSync(path.join(__dirname, '..', 'src', 'content.js'), 'utf8');
}

function loadTimedtextSource() {
  return fs.readFileSync(path.join(__dirname, '..', 'src', 'caption', 'yt_timedtext.js'), 'utf8');
}

function main() {
  const helpers = loadYoutubeCaptions();

  assert.strictEqual(helpers.shouldRequestYoutubeMachineTranslation(), false);
  assert.strictEqual(
    helpers.stripTlang('https://www.youtube.com/api/timedtext?v=abc&lang=en&tlang=ckb&fmt=json3'),
    'https://www.youtube.com/api/timedtext?v=abc&lang=en&fmt=json3',
  );
  assert.ok(helpers.isHardClientError(400));
  assert.ok(helpers.isHardClientError(403));
  assert.ok(!helpers.isHardClientError(500));
  assert.ok(helpers.isRateLimited(429));
  assert.ok(!helpers.isRateLimited(400));

  const tracks = [
    { languageCode: 'es', baseUrl: 'https://www.youtube.com/api/timedtext?v=1&lang=es&tlang=ckb&signature=y' },
    { languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?v=1&lang=en&signature=x' },
  ];
  const picked = helpers.pickSourceCaptionTrack(tracks, ['en']);
  assert.strictEqual(picked.languageCode, 'en');
  assert.ok(!String(picked.baseUrl).includes('tlang='));

  const best = helpers.selectBestSourceTimedtextUrl(tracks);
  assert.ok(best, 'must pick a signed source timedtext URL');
  assert.ok(!best.includes('tlang='), 'must strip YouTube machine-translation tlang');
  assert.ok(best.includes('signature='));
  assert.ok(helpers.scoreSourceTimedtextUrl('https://x?tlang=ckb&signature=1') < helpers.scoreSourceTimedtextUrl('https://x?signature=1'));

  // Prefer English source track over a track that only looked better due to tlang MT.
  const preferred = helpers.pickSourceCaptionTrack(
    [
      { languageCode: 'es', baseUrl: 'https://www.youtube.com/api/timedtext?v=1&lang=es&tlang=ckb&signature=y' },
      { languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?v=1&lang=en&signature=x' },
    ],
    ['en'],
  );
  assert.strictEqual(preferred.languageCode, 'en');
  assert.ok(!preferred.baseUrl.includes('tlang='));

  const od = loadCaptionOdSource();
  assert.ok(
    od.includes('Player API: skipped (unstable without live MAIN-world ytcfg)'),
    'OD must skip isolated-world Player API POSTs that cause HTTP 400',
  );
  assert.ok(
    od.includes('InnerTube API: skipped (unstable without live MAIN-world ytcfg)'),
    'OD must skip isolated-world get_transcript POSTs that cause HTTP 400',
  );
  assert.ok(
    !/youtubei\/v1\/player\?key/.test(od),
    'Must not fetch youtubei/v1/player from OD',
  );
  assert.ok(
    !/get_transcript\?key/.test(od),
    'Must not fetch get_transcript from OD',
  );
  assert.ok(
    !/youtubei\.googleapis\.com/.test(od),
    'Must not cascade to youtubei.googleapis.com player endpoint',
  );
  assert.ok(
    !/clientName:\s*'IOS'/.test(od) && !/clientName:\s*"IOS"/.test(od),
    'Must not use mismatched IOS InnerTube client',
  );
  assert.ok(
    od.includes('translationLanguage: undefined'),
    'getCaptions must clear translationLanguage for acquisition-only',
  );
  // Methods may still exist for reference, but getCaptions must not await them.
  const getCaptionsBody = od.slice(od.indexOf('async getCaptions'), od.indexOf('async tryDirectTimedText'));
  assert.ok(
    !getCaptionsBody.includes('await this.tryPlayerAPI'),
    'getCaptions must not await tryPlayerAPI',
  );
  assert.ok(
    !getCaptionsBody.includes('await this.tryInnerTubeAPI'),
    'getCaptions must not await tryInnerTubeAPI',
  );

  const content = loadContentSource();
  assert.ok(
    content.includes('shouldRequestYoutubeMachineTranslation'),
    'content.js must gate YouTube machine translation',
  );
  assert.ok(
    content.includes("getTimedtextSubtitles(videoID, 'en'"),
    'YouTube host fetch must request source timedtext, not target CKB',
  );
  assert.ok(
    /allowYoutubeMt[\s\S]*tlangCandidates/.test(content) ||
      content.includes('allowYoutubeMt && existingTlang'),
    'tlang candidate loop must be gated behind allowYoutubeMt',
  );
  assert.ok(
    content.includes('Acquisition stays source-only') ||
      content.includes('Never force YouTube MT'),
    'Run/LANGUAGE handlers must clear forced timedtext language',
  );
  assert.ok(
    !/setTimedtextForcedLanguage\(settings\.Tolanguagevalue\)/.test(content),
    'Must not force timedtext tlang from Tolanguagevalue (ckb)',
  );
  assert.ok(
    content.includes('Page-sourced caption tracks only'),
    'getDynamicYouTubeSubtitles must not cascade to InnerTube',
  );
  const dynamicFn = content.slice(
    content.indexOf('async function getDynamicYouTubeSubtitles'),
    content.indexOf('async function getFrontendMastersContext'),
  );
  assert.ok(
    !dynamicFn.includes('getYouTubeTranscriptApiSubtitles'),
    'Dynamic path must not call ANDROID InnerTube transcript API',
  );
  assert.ok(
    content.includes('InnerTube /player disabled') ||
      content.includes('fetchInnertube') && content.includes('isolated-world HTTP 400'),
    'content.js must not POST live InnerTube player requests',
  );
  assert.ok(
    content.includes("throw new Error(`InnerTube"),
    'fetchInnertube must throw instead of network fetch',
  );
  assert.ok(content.includes('__kcfsYtSpaBound'), 'SPA listeners must be single-bound');
  assert.ok(content.includes('__kcfsDomObserverBound'), 'DOM observer must be single-bound');

  const background = fs.readFileSync(path.join(__dirname, '..', 'src', 'background.js'), 'utf8');
  assert.ok(
    background.includes('ensureHostContentScripts'),
    'background must ensure host content scripts when declarative injection is missing',
  );
  assert.ok(
    background.includes("files: ISOLATED_CONTENT_SCRIPTS"),
    'background fallback must inject the isolated YouTube caption pipeline',
  );

  const timedtext = loadTimedtextSource();
  assert.ok(
    timedtext.includes('__kcfsAllowYoutubeMt'),
    'MAIN-world timedtext hook must gate tlang rewrite',
  );
  assert.ok(
    timedtext.includes('window.__kcfsAllowYoutubeMt !== true'),
    'applyTlang must refuse rewrite unless MT explicitly allowed',
  );

  const fe = fs.readFileSync(path.join(__dirname, '..', 'src', 'caption', 'yt_caption_fe.js'), 'utf8');
  assert.ok(
    fe.includes('shouldRequestYoutubeMachineTranslation'),
    'yt_caption_fe must not append tlang unless MT is explicitly allowed',
  );

  const ytCaption = fs.readFileSync(path.join(__dirname, '..', 'src', 'caption', 'yt_caption.js'), 'utf8');
  assert.ok(
    ytCaption.includes("clientName: 'ANDROID'"),
    'Legacy transcript lib still uses ANDROID InnerTube (must remain unused by acquisition path)',
  );

  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'),
  );
  const youtubeScripts = manifest.content_scripts[0].js;
  assert.ok(
    youtubeScripts.includes('src/platform/youtube-captions.js'),
    'manifest must load youtube-captions helpers',
  );
  assert.ok(
    youtubeScripts.indexOf('src/platform/youtube-captions.js') <
      youtubeScripts.indexOf('src/caption/yt_caption_od.js'),
    'helpers must load before yt_caption_od',
  );

  console.log('youtube-captions regression tests passed');
}

main();
