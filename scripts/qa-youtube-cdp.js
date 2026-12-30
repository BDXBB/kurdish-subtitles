const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');

const EXTENSION_PATH = path.resolve(__dirname, '..', 'release', 'chrome');
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = Number(process.env.CDP_PORT || 9229);
const WITH_CAPTIONS = process.env.YT_WITH_CAPTIONS || 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const NO_CAPTIONS = process.env.YT_NO_CAPTIONS || 'https://www.youtube.com/watch?v=0eqKLdZM0r0';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
    }).on('error', reject);
  });
}

function isInterestingUrl(url) {
  return (
    url.includes('youtubei/v1/player') ||
    url.includes('get_transcript') ||
    url.includes('api/timedtext') ||
    url.includes('/api/v1/captions/') ||
    url.includes('youtubei.googleapis.com')
  );
}

function isExtensionInitiator(initiator) {
  if (!initiator) return false;
  const url = initiator.url || '';
  if (url.startsWith('chrome-extension://')) return true;
  if (initiator.type === 'script' && /chrome-extension:\/\//.test(url)) return true;
  const stack = initiator.stack;
  if (stack?.callFrames?.some((f) => /chrome-extension:\/\//.test(f.url || ''))) return true;
  return false;
}

async function main() {
  if (!fs.existsSync(path.join(EXTENSION_PATH, 'manifest.json'))) {
    throw new Error('release/chrome missing; run build:chrome first');
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-cdp-qa-'));
  const defaultDir = path.join(userDataDir, 'Default');
  fs.mkdirSync(defaultDir, { recursive: true });
  fs.writeFileSync(
    path.join(defaultDir, 'Preferences'),
    JSON.stringify({
      extensions: { ui: { developer_mode: true } },
      profile: { exit_type: 'Normal', exited_cleanly: true },
    }),
  );

  const chrome = spawn(
    CHROME,
    [
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--enable-unsafe-extension-debugging',
      '--disable-popup-blocking',
      '--autoplay-policy=no-user-gesture-required',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  const report = { ok: false };

  try {
    let version = null;
    for (let i = 0; i < 40; i++) {
      try {
        version = await fetchJson(`http://127.0.0.1:${PORT}/json/version`);
        break;
      } catch {
        await sleep(250);
      }
    }
    if (!version?.webSocketDebuggerUrl) {
      throw new Error('Chrome debugging port did not open');
    }
    console.log('Chrome', version.Browser);

    const WebSocket = require('ws');
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    let seq = 0;
    const pending = new Map();
    const requestMeta = new Map();
    const network = [];
    const runtimeErrors = [];

    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
      if (msg.method === 'Network.requestWillBeSent') {
        const url = msg.params?.request?.url || '';
        if (isInterestingUrl(url)) {
          requestMeta.set(msg.params.requestId, {
            url,
            method: msg.params.request.method,
            initiatorExt: isExtensionInitiator(msg.params.initiator),
          });
        }
      }
      if (msg.method === 'Network.responseReceived') {
        const url = msg.params?.response?.url || '';
        if (!isInterestingUrl(url)) return;
        const meta = requestMeta.get(msg.params.requestId) || {};
        network.push({
          url,
          status: msg.params.response.status,
          method: meta.method || 'GET',
          initiatorExt: !!meta.initiatorExt,
        });
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const text = String(
          msg.params?.exceptionDetails?.text ||
            msg.params?.exceptionDetails?.exception?.description ||
            '',
        );
        runtimeErrors.push(text);
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || [])
          .map((a) => a.value || a.description || '')
          .join(' ');
        if (text) runtimeErrors.push(String(text));
      }
    });

    function send(method, params = {}, sessionId) {
      const id = ++seq;
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      ws.send(JSON.stringify(payload));
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        setTimeout(() => {
          if (pending.has(id)) {
            pending.delete(id);
            reject(new Error(`Timeout ${method}`));
          }
        }, 120000);
      });
    }

    const loaded = await send('Extensions.loadUnpacked', { path: EXTENSION_PATH });
    const extId = loaded.id;
    console.log('Loaded extension', extId);
    await sleep(1500);

    let swSessionId = null;
    async function attachSw() {
      const targets = await send('Target.getTargets');
      const sw = targets.targetInfos.find(
        (t) => t.type === 'service_worker' && String(t.url).includes(extId),
      );
      if (!sw) throw new Error('Extension service worker not found');
      const swAtt = await send('Target.attachToTarget', { targetId: sw.targetId, flatten: true });
      swSessionId = swAtt.sessionId;
      await send('Runtime.enable', {}, swSessionId);
      return swSessionId;
    }

    async function swEval(expression) {
      if (!swSessionId) await attachSw();
      try {
        const result = await send(
          'Runtime.evaluate',
          { expression, awaitPromise: true, returnByValue: true },
          swSessionId,
        );
        return result.result.value;
      } catch (e) {
        // SW may have restarted
        await attachSw();
        const result = await send(
          'Runtime.evaluate',
          { expression, awaitPromise: true, returnByValue: true },
          swSessionId,
        );
        return result.result.value;
      }
    }

    async function youtubeTab() {
      return swEval(`(async () => {
        const tabs = await chrome.tabs.query({ url: '*://www.youtube.com/*' });
        return tabs[0] ? { id: tabs[0].id, url: tabs[0].url } : null;
      })()`);
    }

    async function ensureScripts() {
      return swEval(`(async () => {
        const tabs = await chrome.tabs.query({ url: '*://www.youtube.com/*' });
        const tab = tabs[0];
        if (!tab) return { error: 'no youtube tab' };
        return ensureHostContentScripts(tab.id, tab.url);
      })()`);
    }

    async function acquireCaptions() {
      return swEval(`(async () => {
        const tabs = await chrome.tabs.query({ url: '*://www.youtube.com/*' });
        const tab = tabs[0];
        if (!tab) return { error: 'no youtube tab' };
        await ensureHostContentScripts(tab.id, tab.url);
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: async () => {
            const od = globalThis.__kcfsCaptionODInstance;
            if (!od) {
              return {
                hasOd: false,
                helpers: !!globalThis.KurdishYoutubeCaptions,
                mt: !!(globalThis.KurdishYoutubeCaptions &&
                  globalThis.KurdishYoutubeCaptions.shouldRequestYoutubeMachineTranslation &&
                  globalThis.KurdishYoutubeCaptions.shouldRequestYoutubeMachineTranslation()),
              };
            }
            const r = await od.getCaptions({ languageCode: 'en', force: true, timeout: 8000 });
            return {
              hasOd: true,
              helpers: !!globalThis.KurdishYoutubeCaptions,
              mt: !!(globalThis.KurdishYoutubeCaptions &&
                globalThis.KurdishYoutubeCaptions.shouldRequestYoutubeMachineTranslation &&
                globalThis.KurdishYoutubeCaptions.shouldRequestYoutubeMachineTranslation()),
              spaBound: !!globalThis.__kcfsYtSpaBound,
              domBound: !!globalThis.__kcfsDomObserverBound,
              success: !!r.success,
              source: r.source || null,
              count: (r.captions && r.captions.length) || 0,
              error: r.error || null,
              details: r.details || null,
              start: r.captions && r.captions[0] && r.captions[0].start,
              end: r.captions && r.captions[0] && r.captions[0].end,
              text: r.captions && r.captions[0] && String(r.captions[0].text || '').slice(0, 80),
            };
          },
        });
        return result;
      })()`);
    }

    async function hostFetch() {
      return swEval(`(async () => {
        const tabs = await chrome.tabs.query({ url: '*://www.youtube.com/*' });
        const tab = tabs[0];
        if (!tab) return { error: 'no youtube tab' };
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: async () => {
            try {
              if (typeof fetchSubtitlesForHost !== 'function') {
                return { skipped: true, reason: 'missing fetchSubtitlesForHost' };
              }
              const before = Date.now();
              const subs = await fetchSubtitlesForHost(location.hostname);
              const sample = Array.isArray(subs) && subs[0] ? subs[0] : null;
              return {
                skipped: false,
                count: Array.isArray(subs) ? subs.length : 0,
                ms: Date.now() - before,
                firstStart: sample ? sample.start : null,
                firstEnd: sample ? sample.end : null,
                text: sample ? String(sample.text || '').slice(0, 120) : null,
                looksCkb: !!(sample && /[\\u0600-\\u06FF]/.test(String(sample.text || ''))),
                translatedFlag: !!globalThis.subtitlesAreTranslated,
              };
            } catch (e) {
              return { skipped: false, error: String(e && e.message ? e.message : e) };
            }
          },
        });
        return result;
      })()`);
    }

    async function translatePipelineProbe() {
      return swEval(`(async () => {
        const tabs = await chrome.tabs.query({ url: '*://www.youtube.com/*' });
        const tab = tabs[0];
        if (!tab) return { error: 'no youtube tab' };
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: async () => {
            try {
              const od = globalThis.__kcfsCaptionODInstance;
              const caps = await od.getCaptions({ languageCode: 'en', force: true, timeout: 8000 });
              if (!caps.success || !caps.captions?.length) {
                return { ok: false, error: caps.error || 'no captions' };
              }
              const videoId = new URLSearchParams(location.search).get('v');
              const ensured = await ensureServerOrFallbackTranslation(
                'youtube',
                videoId,
                caps.captions,
                videoId,
                false,
              );
              const sample = ensured && ensured[0];
              return {
                ok: !!(ensured && ensured.length),
                count: ensured ? ensured.length : 0,
                sourceCount: caps.captions.length,
                start: sample ? sample.start : null,
                end: sample ? sample.end : null,
                text: sample ? String(sample.text || '').slice(0, 120) : null,
                looksCkb: !!(sample && /[\\u0600-\\u06FF]/.test(String(sample.text || ''))),
                timingPreserved:
                  Number(sample?.start) === Number(caps.captions[0].start) &&
                  Number(sample?.end) === Number(caps.captions[0].end),
              };
            } catch (e) {
              return { ok: false, error: String(e && e.message ? e.message : e) };
            }
          },
        });
        return result;
      })()`);
    }

    async function runtimeProbe() {
      return swEval(`(async () => {
        const tabs = await chrome.tabs.query({ url: '*://www.youtube.com/*' });
        const tab = tabs[0];
        if (!tab) return { error: 'no youtube tab' };
        await ensureHostContentScripts(tab.id, tab.url);
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: async () => {
            const video = document.querySelector('video');
            const hasIndexer = typeof findSubtitleIndexByTime === 'function';
            let seek = null;
            let indexerSelfTest = null;
            if (hasIndexer) {
              const local = [
                { id: 's0', start: 0, end: 1.5, text: 'one' },
                { id: 's1', start: 1.5, end: 3.0, text: 'two' },
                { id: 's2', start: 3.0, end: 5.0, text: 'three' },
              ];
              indexerSelfTest = {
                mid: findSubtitleIndexByTime(local, 2.0, 0),
                back: findSubtitleIndexByTime(local, 0.2, 2),
                miss: findSubtitleIndexByTime(local, 9, -1),
              };
            }
            const list = typeof subtitles !== 'undefined' && Array.isArray(subtitles) ? subtitles : null;
            if (hasIndexer && list && list.length && video) {
              const late = list[Math.min(list.length - 1, 2)] || list[0];
              video.currentTime = Math.max(0, (late.start || 0) + 0.05);
              await new Promise((r) => setTimeout(r, 400));
              const forwardIdx = findSubtitleIndexByTime(list, video.currentTime, 0);
              video.currentTime = Math.max(0, (list[0].start || 0) + 0.05);
              await new Promise((r) => setTimeout(r, 400));
              const backIdx = findSubtitleIndexByTime(list, video.currentTime, forwardIdx);
              seek = {
                forwardIdx,
                backIdx,
                forwardOk: forwardIdx >= 0,
                backOk: backIdx >= 0,
              };
            }
            return {
              hasIndexer,
              indexerSelfTest,
              intervalActive: typeof subtitleIntervalId !== 'undefined' && subtitleIntervalId !== null,
              spaBound: !!globalThis.__kcfsYtSpaBound,
              overlayCount: document.querySelectorAll('#ckb-subtitle').length,
              overlayText: ((document.getElementById('ckb-subtitle') || {}).textContent || '').slice(0, 120),
              looksCkb: /[\\u0600-\\u06FF]/.test(((document.getElementById('ckb-subtitle') || {}).textContent || '')),
              seek,
            };
          },
        });
        return result;
      })()`);
    }

    async function startMainFlow() {
      return swEval(`(async () => {
        const tabs = await chrome.tabs.query({ url: '*://www.youtube.com/*' });
        const tab = tabs[0];
        if (!tab) return { error: 'no youtube tab' };
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: async () => {
            try {
              if (typeof main === 'function') {
                await main();
              } else if (typeof Run === 'function') {
                await Run();
              }
              await new Promise((r) => setTimeout(r, 2500));
              return {
                hasIndexer: typeof findSubtitleIndexByTime === 'function',
                intervalIdType: typeof subtitleIntervalId,
                intervalActive: typeof subtitleIntervalId !== 'undefined' && subtitleIntervalId !== null,
                overlayCount: document.querySelectorAll('#ckb-subtitle').length,
                overlayText: ((document.getElementById('ckb-subtitle') || {}).textContent || '').slice(0, 120),
              };
            } catch (e) {
              return { error: String(e && e.message ? e.message : e) };
            }
          },
        });
        return result;
      })()`);
    }

    async function mainProbe(sessionId) {
      const r = await send(
        'Runtime.evaluate',
        {
          expression: `({
            href: location.href,
            videoId: new URLSearchParams(location.search).get('v'),
            hooked: !!window.__kcfsTimedtextHooked,
            forced: window.__kcfsTimedtextForcedLang || '',
            allowMt: window.__kcfsAllowYoutubeMt === true,
            overlayCount: document.querySelectorAll('#ckb-subtitle').length,
            overlayText: ((document.getElementById('ckb-subtitle')||{}).textContent || '').slice(0, 120)
          })`,
          returnByValue: true,
        },
        sessionId,
      );
      return r.result.value;
    }

    function summarizeNetwork() {
      const ext = network.filter((n) => n.initiatorExt);
      const page = network.filter((n) => !n.initiatorExt);
      return {
        extensionPlayer400: ext.filter((n) => n.url.includes('/player') && n.status === 400).length,
        extensionTranscript400: ext.filter((n) => n.url.includes('get_transcript') && n.status === 400).length,
        extensionGoogleapisPlayer: ext.filter(
          (n) => n.url.includes('youtubei.googleapis.com') && n.url.includes('/player'),
        ).length,
        extensionTlangCkb: ext.filter((n) => /tlang=ckb/i.test(n.url)).length,
        extensionTimedtext429: ext.filter((n) => n.url.includes('timedtext') && n.status === 429).length,
        captionsApi: network.filter((n) => n.url.includes('/api/v1/captions/')).length,
        pagePlayer400: page.filter((n) => n.url.includes('/player') && n.status === 400).length,
        anyTlangCkb: network.filter((n) => /tlang=ckb/i.test(n.url)).length,
      };
    }

    await attachSw();
    // A fresh profile has not accepted the privacy policy, so nothing would run.
    await swEval(`chrome.storage.local.set({ privacyConsent: 1 })`);
    const created = await send('Target.createTarget', { url: WITH_CAPTIONS });
    const attached = await send('Target.attachToTarget', {
      targetId: created.targetId,
      flatten: true,
    });
    const sessionId = attached.sessionId;
    await send('Runtime.enable', {}, sessionId);
    await send('Page.enable', {}, sessionId);
    await send('Network.enable', {}, sessionId);
    await sleep(6000);
    console.log('ensure1', await ensureScripts());
    await sleep(2500);

    const acquisition = await acquireCaptions();
    const main1 = await mainProbe(sessionId);
    report.acquisition = { ...acquisition, main: main1 };
    console.log('acquisition', report.acquisition);

    if (!acquisition?.hasOd) throw new Error('YouTubeCaptionOD missing after ensure');
    if (!acquisition.success || acquisition.count < 1) {
      throw new Error('Caption acquisition failed: ' + JSON.stringify(acquisition));
    }
    if (!(Number.isFinite(acquisition.start) && Number.isFinite(acquisition.end))) {
      throw new Error('Caption timing missing');
    }

    try {
      report.backend = await hostFetch();
      console.log('hostFetch', report.backend);
    } catch (e) {
      report.backend = { error: String(e.message || e) };
    }

    try {
      report.pipeline = await translatePipelineProbe();
      console.log('pipeline', report.pipeline);
    } catch (e) {
      report.pipeline = { error: String(e.message || e) };
    }

    report.mainFlow = await startMainFlow();
    console.log('mainFlow', report.mainFlow);
    await sleep(3000);
    report.runtime = await runtimeProbe();
    console.log('runtime', report.runtime);

    const errorsBeforeNav = runtimeErrors.slice();
    report.findSubtitleIndexByTimeErrors = errorsBeforeNav.filter((t) =>
      /findSubtitleIndexByTime is not defined/i.test(t),
    ).length;
    console.log('findSubtitleIndexByTimeErrors', report.findSubtitleIndexByTimeErrors);

    // SPA-ish navigation
    await send(
      'Page.navigate',
      { url: NO_CAPTIONS },
      sessionId,
    );
    await sleep(10000);
    console.log('ensure2', await ensureScripts());
    const noCaps = await acquireCaptions();
    const main2 = await mainProbe(sessionId);
    report.noCaptions = { ...noCaps, main: main2 };
    console.log('noCaptions', report.noCaptions);

    await send('Page.navigate', { url: WITH_CAPTIONS }, sessionId);
    await sleep(10000);
    console.log('ensure3', await ensureScripts());
    await startMainFlow();
    await sleep(2500);
    const back = await acquireCaptions();
    const main3 = await mainProbe(sessionId);
    const runtimeBack = await runtimeProbe();
    report.spa = {
      firstVideoId: main1.videoId,
      secondVideoId: main2.videoId,
      backVideoId: main3.videoId,
      firstOverlay: main1.overlayCount,
      secondOverlay: main2.overlayCount,
      backOverlay: main3.overlayCount,
      spaBound: back.spaBound,
      domBound: back.domBound,
      backAcquisition: {
        success: back.success,
        count: back.count,
        source: back.source,
      },
      runtimeBack,
    };
    console.log('spa', report.spa);

    if (main1.overlayCount > 1 || main3.overlayCount > 1 || (runtimeBack?.overlayCount || 0) > 1) {
      throw new Error('Duplicate overlays detected');
    }
    if (!main2.videoId || main2.videoId === main1.videoId) {
      throw new Error('Navigation did not change video id');
    }
    if (main3.videoId !== main1.videoId) {
      throw new Error('Back navigation did not restore first video');
    }
    if (!back.success || back.count < 1) {
      throw new Error('Caption re-acquisition failed after navigation back');
    }

    const net = summarizeNetwork();
    report.network = net;
    report.findSubtitleIndexByTimeErrors = runtimeErrors.filter((t) =>
      /findSubtitleIndexByTime is not defined/i.test(t),
    ).length;
    console.log('network', net);
    console.log('findSubtitleIndexByTimeErrors', report.findSubtitleIndexByTimeErrors);

    if (report.findSubtitleIndexByTimeErrors > 0) {
      throw new Error('ReferenceError findSubtitleIndexByTime observed');
    }
    if (!report.runtime?.hasIndexer) {
      throw new Error('findSubtitleIndexByTime missing in content-script world');
    }
    if (
      !report.runtime?.indexerSelfTest ||
      report.runtime.indexerSelfTest.mid !== 1 ||
      report.runtime.indexerSelfTest.back !== 0 ||
      report.runtime.indexerSelfTest.miss !== -1
    ) {
      throw new Error('findSubtitleIndexByTime self-test failed in content-script world');
    }
    if (report.runtime?.seek && report.runtime.seek.forwardOk !== true) {
      throw new Error('Seek forward index selection failed');
    }
    if (net.extensionPlayer400 > 0) {
      throw new Error('Extension initiated youtubei/v1/player returned 400');
    }
    if (net.extensionTranscript400 > 0) {
      throw new Error('Extension initiated get_transcript returned 400');
    }
    if (net.extensionGoogleapisPlayer > 0) {
      throw new Error('Extension hit youtubei.googleapis.com player');
    }
    if (net.extensionTlangCkb > 0 || net.anyTlangCkb > 0) {
      throw new Error('Observed tlang=ckb timedtext request');
    }
    if (main1.forced || main1.allowMt || acquisition.mt) {
      throw new Error('YouTube MT / forced tlang must remain disabled');
    }
    if (!report.pipeline?.ok) {
      throw new Error('Server/client translation pipeline failed: ' + JSON.stringify(report.pipeline));
    }
    if (report.pipeline.timingPreserved !== true) {
      throw new Error('Caption timing was altered by translation pipeline');
    }

    report.ok = true;
    console.log('QA_ACQUIRE_OK');
    console.log('QA_PASSED');
    console.log(JSON.stringify(report, null, 2));
    ws.close();
  } finally {
    try {
      chrome.kill('SIGKILL');
    } catch {}
    try {
      if (process.platform === 'win32' && chrome.pid) {
        spawn('taskkill', ['/pid', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' });
      }
    } catch {}
    await sleep(1500);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }

  if (!report.ok) process.exit(1);
  process.exit(0);
}

main().catch((e) => {
  console.error('FAILED', e);
  process.exit(1);
});
