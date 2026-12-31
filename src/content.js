// Default
// Object is clener
let settings = {
  translationEnabled: true,
  Tolanguagevalue: 'ckb',
  Fromlanguagevalue: 'auto',
  // Get The API_KEY it From GOOGLE Cloud Console > APIs & Services > Credentials > & Enable Google Translation Api 
  // PAG like Paid Api from Google > idk just a name I liked
  PAG_API_KEY: null,
  FONT_SIZE: null
};
let subtitleIntervalId = null;  // To Stop old setInterval
let subtitles = null;
let subtitlesAreTranslated = false;
let lastResolvedCaptionId = null;
let lastResolvedCaptionSource = null;
let lastResolvedCaptionSourceId = null;
let activeVideo = null;
let hoverVideoId = null;
let hoverVideoElement = null;
let hoverCardElement = null;
let hoverPreviewTimer = null;
let lastVideoSrc = null;
let mainInFlight = false;
let mainQueued = false;
const TRANSLATION_LOOKAHEAD = 8;
const TRANSLATION_CONCURRENCY = 2;
const TRANSLATION_RETRY_MS = 30000;
const translationCache = new Map();
const translationQueue = [];
let translationInFlight = 0;
let translationGeneration = 0;
let translationRequestId = 0;
let subtitleRenderSessionId = 0;
let subtitleFetchRequestId = 0;
let captionODFetcher = null;
const IDB_NAME = 'kcfs_cache';
const IDB_VERSION = 1;
const IDB_SUBTITLE_STORE = 'subtitles';
const IDB_TRANSLATION_STORE = 'translations';
const SUBTITLE_CACHE_STORAGE_KEY = 'kcfs_subtitle_cache_v1';
const SUBTITLE_CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const SUBTITLE_CACHE_MAX_ENTRIES = Infinity; // No limit
const SUBTITLE_CACHE_MAX_CHARS = Infinity; // No limit
const subtitleMemoryCache = new Map();
const TRANSLATION_CACHE_STORAGE_PREFIX = 'kcfs_translation_cache_v1:';
const TRANSLATION_CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const TRANSLATION_CACHE_MAX_ENTRIES = 800;
const TRANSLATION_CACHE_MAX_KEYS = 30;
let persistentTranslationKey = null;
let persistentTranslationStorageKey = null;
let persistentTranslationMap = new Map();
let persistentTranslationSaveTimer = null;
let idbPromise = null;
const idbPruneTimers = new Map();
const TIMEDTEXT_EVENT_TYPE = 'KCFS_TIMEDTEXT_URL';
const TIMEDTEXT_REQUEST_TYPE = 'KCFS_TIMEDTEXT_GET';
const TIMEDTEXT_FETCH_TYPE = 'KCFS_TIMEDTEXT_FETCH';
const TIMEDTEXT_FETCH_RESPONSE_TYPE = 'KCFS_TIMEDTEXT_FETCH_RESPONSE';
const TIMEDTEXT_SET_TLANG = 'KCFS_TIMEDTEXT_SET_TLANG';
const TIMEDTEXT_SET_DEBUG = 'KCFS_TIMEDTEXT_DEBUG';
let timedtextState = { url: '', videoId: '', ts: 0 };
let timedtextFetchCounter = 0;
let timedtextBlockedUntil = 0;
let timedtextLastBlockNotice = 0;
let subtitleStatusReason = null;
let statusMessageShown = false;
const SUBTITLE_TICK_MS = 220;
const HOVER_SUBTITLE_LEAD_SECONDS = 0.22;
let aiEnabled = true;
let aiUi = null;
const aiState = {
  subtitles: null,
  videoInfo: null,
  lastOutput: '',
  modelsByProvider: {},
  imageModelsByProvider: {},
  lastVideoUrl: '',
  isLoadingTranscript: false,
  generation: 0,
  lastAction: null,
  requestId: 0,
  noTranscriptNotice: false
};

const RTL_LANGS = new Set(['ar', 'ckb', 'fa', 'ur', 'he', 'ps', 'dv']);
function normalizeLang(lang) {
  return (lang || '').toLowerCase();
}
function isRtlLang(lang) {
  return RTL_LANGS.has(normalizeLang(lang));
}
function normalizeFontSize(value) {
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 18;
}
function normalizeSubtitleText(text) {
  return (text || '').trim().replace(/\s+/g, ' ');
}

function getCaptionODFetcher() {
  if (captionODFetcher) return captionODFetcher;
  if (typeof window !== 'undefined' && window.__kcfsCaptionODInstance) {
    captionODFetcher = window.__kcfsCaptionODInstance;
    return captionODFetcher;
  }
  captionODFetcher = new YouTubeCaptionOD();
  captionODFetcher.init();
  return captionODFetcher;
}

function storageGet(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (result) => resolve(result || {}));
  });
}

function storageSet(items) {
  return new Promise((resolve) => {
    chrome.storage.local.set(items, () => resolve());
  });
}

function openCacheDb() {
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve) => {
    if (!window.indexedDB) {
      resolve(null);
      return;
    }
    const request = indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_SUBTITLE_STORE)) {
        const store = db.createObjectStore(IDB_SUBTITLE_STORE, { keyPath: 'key' });
        store.createIndex('ts', 'ts');
      }
      if (!db.objectStoreNames.contains(IDB_TRANSLATION_STORE)) {
        const store = db.createObjectStore(IDB_TRANSLATION_STORE, { keyPath: 'key' });
        store.createIndex('ts', 'ts');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
  return idbPromise;
}

async function idbGet(storeName, key) {
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  });
}

async function idbSet(storeName, key, value) {
  const db = await openCacheDb();
  if (!db) return false;
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const payload = { ...value, key };
    const req = store.put(payload);
    req.onsuccess = () => resolve(true);
    req.onerror = () => resolve(false);
  });
}

async function idbDelete(storeName, key) {
  const db = await openCacheDb();
  if (!db) return false;
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(key);
    req.onsuccess = () => resolve(true);
    req.onerror = () => resolve(false);
  });
}

function scheduleIdbPrune(storeName, maxEntries) {
  if (!window.indexedDB) return;
  if (idbPruneTimers.has(storeName)) return;
  idbPruneTimers.set(storeName, setTimeout(async () => {
    idbPruneTimers.delete(storeName);
    const db = await openCacheDb();
    if (!db) return;
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const countReq = store.count();
    countReq.onsuccess = () => {
      let count = countReq.result || 0;
      if (count <= maxEntries) return;
      const index = store.index('ts');
      const cursorReq = index.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor || count <= maxEntries) return;
        cursor.delete();
        count -= 1;
        cursor.continue();
      };
    };
  }, 1000));
}

function buildSubtitleCacheKey(videoId, targetLang, isTranslated) {
  if (!videoId) return '';
  if (isTranslated) {
    const lang = normalizeLang(targetLang || 'ckb') || 'auto';
    return `${videoId}|t:${lang}`;
  }
  return `${videoId}|raw`;
}

async function loadSubtitleCacheEntry(cacheKey) {
  if (!cacheKey) return null;
  const mem = subtitleMemoryCache.get(cacheKey);
  if (mem && Date.now() - mem.ts < SUBTITLE_CACHE_TTL_MS) {
    return mem;
  }
  try {
    const entry = await idbGet(IDB_SUBTITLE_STORE, cacheKey);
    if (entry && Array.isArray(entry.subtitles)) {
      if (Date.now() - entry.ts < SUBTITLE_CACHE_TTL_MS) {
        subtitleMemoryCache.set(cacheKey, entry);
        return entry;
      }
      await idbDelete(IDB_SUBTITLE_STORE, cacheKey);
    }
  } catch {
  }
  return null;
}

async function getSubtitleCache(videoId, targetLang) {
  if (!videoId) return null;
  const translatedKey = buildSubtitleCacheKey(videoId, targetLang, true);
  const translated = await loadSubtitleCacheEntry(translatedKey);
  if (translated) return translated;
  const rawKey = buildSubtitleCacheKey(videoId, targetLang, false);
  return await loadSubtitleCacheEntry(rawKey);
}

async function saveSubtitleCache(videoId, targetLang, subtitlesList, isTranslated) {
  if (!videoId || !Array.isArray(subtitlesList) || subtitlesList.length === 0) return;
  const approxChars = subtitlesList.reduce((sum, item) => sum + ((item?.text || '').length), 0);
  if (approxChars > SUBTITLE_CACHE_MAX_CHARS) return;
  const cacheKey = buildSubtitleCacheKey(videoId, targetLang, !!isTranslated);
  if (!cacheKey) return;
  const entry = {
    ts: Date.now(),
    isTranslated: !!isTranslated,
    subtitles: subtitlesList
  };
  subtitleMemoryCache.set(cacheKey, entry);
  try {
    const stored = await idbSet(IDB_SUBTITLE_STORE, cacheKey, entry);
    if (stored) {
      scheduleIdbPrune(IDB_SUBTITLE_STORE, SUBTITLE_CACHE_MAX_ENTRIES);
      return;
    }
  } catch {
  }
}

function queueSubtitleCacheSave(videoId, targetLang, subtitlesList, isTranslated) {
  if (!videoId || !Array.isArray(subtitlesList) || subtitlesList.length === 0) return;
  void saveSubtitleCache(videoId, targetLang, subtitlesList, isTranslated);
}

function buildFrontendMastersCacheId(courseSlug, pathname, previewKey) {
  if (previewKey) {
    return `fm:preview:${previewKey}`;
  }
  if (courseSlug && pathname) {
    return `fm:${courseSlug}:${pathname}`;
  }
  return '';
}

function buildUdemyCacheId(courseId, lectureId, previewVideoId) {
  if (previewVideoId) {
    return `udemy:${courseId || 'preview'}:preview:${previewVideoId}`;
  }
  if (courseId && lectureId) {
    return `udemy:${courseId}:${lectureId}`;
  }
  if (courseId) {
    return `udemy:${courseId}`;
  }
  return '';
}

function buildTranslationCacheStorageKey(videoId) {
  if (!videoId) return '';
  const source = normalizeLang(settings.Fromlanguagevalue || 'auto');
  const target = normalizeLang(settings.Tolanguagevalue || 'ckb');
  return `${TRANSLATION_CACHE_STORAGE_PREFIX}${videoId}:${source}:${target}`;
}

function resetPersistentTranslationCache() {
  persistentTranslationKey = null;
  persistentTranslationStorageKey = null;
  persistentTranslationMap.clear();
  if (persistentTranslationSaveTimer) {
    clearTimeout(persistentTranslationSaveTimer);
    persistentTranslationSaveTimer = null;
  }
}

function primeTranslationCacheFromPersistent() {
  if (!persistentTranslationMap || persistentTranslationMap.size === 0) return;
  for (const [text, translated] of persistentTranslationMap.entries()) {
    const key = getTranslationCacheKey(text);
    translationCache.set(key, { status: 'resolved', value: translated });
  }
}

async function ensurePersistentTranslationCache(videoId) {
  const key = buildTranslationCacheStorageKey(videoId);
  if (!key) return;
  if (key !== persistentTranslationStorageKey) {
    persistentTranslationStorageKey = key;
    persistentTranslationMap.clear();
  }
  if (key === persistentTranslationKey) return;
  let loaded = false;
  try {
    const entry = await idbGet(IDB_TRANSLATION_STORE, key);
    if (entry && entry.entries && Date.now() - entry.ts < TRANSLATION_CACHE_TTL_MS) {
      for (const [text, translated] of Object.entries(entry.entries)) {
        if (translated) persistentTranslationMap.set(text, translated);
      }
      primeTranslationCacheFromPersistent();
      loaded = true;
    }
    if (entry && !loaded) {
      await idbDelete(IDB_TRANSLATION_STORE, key);
    }
  } catch {
  }
  persistentTranslationKey = loaded ? key : null;
}

function getPersistentTranslation(text) {
  if (!text) return null;
  return persistentTranslationMap.get(text) || null;
}

function setPersistentTranslation(text, translated) {
  if (!text || !translated) return;
  persistentTranslationMap.set(text, translated);
  while (persistentTranslationMap.size > TRANSLATION_CACHE_MAX_ENTRIES) {
    const oldestKey = persistentTranslationMap.keys().next().value;
    if (!oldestKey) break;
    persistentTranslationMap.delete(oldestKey);
  }
}

function schedulePersistentTranslationSave() {
  if (!persistentTranslationStorageKey) return;
  if (persistentTranslationSaveTimer) return;
  persistentTranslationSaveTimer = setTimeout(async () => {
    persistentTranslationSaveTimer = null;
    try {
      const entries = Object.fromEntries(persistentTranslationMap.entries());
      const stored = await idbSet(IDB_TRANSLATION_STORE, persistentTranslationStorageKey, { ts: Date.now(), entries });
      if (stored) {
        scheduleIdbPrune(IDB_TRANSLATION_STORE, TRANSLATION_CACHE_MAX_KEYS);
        return;
      }
    } catch {
    }
  }, 1500);
}

// ==================== AI Proxy Fetch ====================
// Proxy AI requests through background script to bypass CORS
// Ping background to wake up service worker if needed
async function pingBackground() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'PING' }, (response) => {
      resolve(!!response);
    });
    // Timeout after 500ms
    setTimeout(() => resolve(false), 500);
  });
}

function sendBackgroundMessage(message, timeoutMs) {
  timeoutMs = timeoutMs || 15000;
  return new Promise((resolve) => {
    const finish = (value) => resolve(value || { success: false, error: 'empty_response' });
    const timer = setTimeout(() => finish({ success: false, error: 'timeout' }), timeoutMs);

    const handleResponse = (response) => {
      clearTimeout(timer);
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError) {
        finish({ success: false, error: chrome.runtime.lastError.message });
        return;
      }
      finish(response);
    };

    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      try {
        chrome.runtime.sendMessage(message, handleResponse);
        return;
      } catch (error) {
        clearTimeout(timer);
        finish({ success: false, error: error.message || 'send_failed' });
        return;
      }
    }

    if (typeof window !== 'undefined' && window.KurdishNative && typeof window.KurdishNative.post === 'function') {
      window.KurdishNative.post(message, timeoutMs).then((response) => {
        clearTimeout(timer);
        finish(response);
      }).catch((error) => {
        clearTimeout(timer);
        finish({ success: false, error: error.message || 'bridge_failed' });
      });
      return;
    }

    clearTimeout(timer);
    finish({ success: false, error: 'runtime_unavailable' });
  });
}

function normalizeLaravelSegments(segments) {
  const flow = globalThis.KurdishCaptionFlow;
  if (flow && typeof flow.normalizeSegments === 'function') {
    return flow.normalizeSegments(segments);
  }
  if (!Array.isArray(segments)) return [];
  return segments
    .map((seg, index) => ({
      id: seg.id != null ? String(seg.id) : ('s' + index),
      start: Number(seg.start),
      end: Number(seg.end),
      text: String(seg.text || ''),
    }))
    .filter((seg) => Number.isFinite(seg.start) && Number.isFinite(seg.end) && seg.text);
}

function reattachCaptionTiming(originalSegments, translatedSegments) {
  const flow = globalThis.KurdishCaptionFlow;
  if (flow && typeof flow.reattachTiming === 'function') {
    return flow.reattachTiming(originalSegments, translatedSegments);
  }
  return normalizeLaravelSegments(translatedSegments);
}

async function getTranslatePreferences() {
  return new Promise((resolve) => {
    chrome.storage.local.get(
      {
        SERVER_TRANSLATE_ENABLED: true,
        CLIENT_FALLBACK_ENABLED: true,
        Tolanguagevalue: 'ckb',
      },
      (result) => resolve(result || {}),
    );
  });
}

async function tryLaravelCaptions(source, sourceId, language, translateTo) {
  if (!sourceId) return null;
  try {
    const response = await sendBackgroundMessage({
      type: 'API_CAPTIONS_RESOLVE',
      source,
      sourceId,
      language: language || 'en',
      translateTo: translateTo || undefined,
    }, 20000);
    if (!response || !response.success || !Array.isArray(response.segments) || !response.segments.length) {
      return null;
    }
    return response;
  } catch (error) {
    console.warn('[KCFS] Laravel captions failed:', error.message);
    return null;
  }
}

async function translateCaptionsViaServer(source, sourceId, sourceSegments, targetLang) {
  const captions = normalizeLaravelSegments(sourceSegments).map((seg) => ({
    id: seg.id,
    start: seg.start,
    end: seg.end,
    text: seg.text,
  }));
  try {
    const response = await sendBackgroundMessage({
      type: 'API_AI_TRANSLATE_CAPTIONS',
      sourceLanguage: 'en',
      targetLanguage: targetLang,
      videoId: sourceId,
      source,
      captions,
    }, 120000);
    return response;
  } catch (error) {
    return { success: false, error: error.message || 'server_translate_failed', use_fallback: true };
  }
}

async function uploadClientCaptionTranslation(source, sourceId, sourceLanguage, targetLanguage, segments, captionId) {
  try {
    return await sendBackgroundMessage({
      type: 'API_CAPTIONS_UPLOAD_TRANSLATION',
      source,
      sourceId,
      sourceLanguage,
      targetLanguage,
      captionId: captionId || undefined,
      segments: normalizeLaravelSegments(segments).map((seg) => ({
        id: seg.id,
        start: seg.start,
        end: seg.end,
        text: seg.text,
      })),
    }, 30000);
  } catch (error) {
    return { success: false, error: error.message || 'upload_failed' };
  }
}

async function applyLaravelCaptionsIfAvailable(source, sourceId, cacheId) {
  const prefs = await getTranslatePreferences();
  const targetLang = normalizeLang(prefs.Tolanguagevalue || settings.Tolanguagevalue || 'ckb');
  const wantTranslate = targetLang && targetLang !== 'en';
  const response = await tryLaravelCaptions(
    source,
    sourceId,
    'en',
    wantTranslate && prefs.SERVER_TRANSLATE_ENABLED !== false ? targetLang : undefined,
  );
  if (!response) return null;

  const sourceSegments = normalizeLaravelSegments(response.segments);
  if (!sourceSegments.length) return null;

  lastResolvedCaptionId = response.caption_id || null;
  lastResolvedCaptionSource = source;
  lastResolvedCaptionSourceId = sourceId;

  if (wantTranslate && response.translation && Array.isArray(response.translation.segments) && response.translation.segments.length) {
    const merged = reattachCaptionTiming(sourceSegments, response.translation.segments);
    subtitlesAreTranslated = true;
    setSubtitleStatusReason(null);
    if (cacheId) {
      queueSubtitleCacheSave(cacheId, targetLang, merged, true);
    }
    return merged;
  }

  if (wantTranslate) {
    const ensured = await ensureServerOrFallbackTranslation(
      source,
      sourceId,
      sourceSegments,
      cacheId,
      false,
    );
    if (ensured && ensured.length) {
      return ensured;
    }
  }

  subtitlesAreTranslated = false;
  setSubtitleStatusReason(null);
  if (cacheId) {
    queueSubtitleCacheSave(cacheId, targetLang, sourceSegments, false);
  }
  return sourceSegments;
}

async function ensureServerOrFallbackTranslation(source, sourceId, sourceSegments, cacheId, alreadyTranslated) {
  if (!sourceSegments || !sourceSegments.length) return null;
  const prefs = await getTranslatePreferences();
  const targetLang = normalizeLang(prefs.Tolanguagevalue || settings.Tolanguagevalue || 'ckb');
  const normalized = normalizeLaravelSegments(sourceSegments);

  if (alreadyTranslated || !targetLang || targetLang === 'en') {
    subtitlesAreTranslated = !!alreadyTranslated || targetLang === 'en';
    return normalized;
  }

  if (prefs.SERVER_TRANSLATE_ENABLED !== false) {
    const server = await translateCaptionsViaServer(source, sourceId, normalized, targetLang);
    if (server && server.success && Array.isArray(server.segments) && server.segments.length) {
      const merged = reattachCaptionTiming(normalized, server.segments);
      subtitlesAreTranslated = true;
      setSubtitleStatusReason(null);
      if (cacheId) queueSubtitleCacheSave(cacheId, targetLang, merged, true);
      return merged;
    }
    if (server && prefs.CLIENT_FALLBACK_ENABLED === false && !server.use_fallback) {
      setSubtitleStatusReason('unavailable');
      return null;
    }
  }

  if (prefs.CLIENT_FALLBACK_ENABLED === false) {
    setSubtitleStatusReason('unavailable');
    return null;
  }

  if (normalized.length > 0 && normalized.length <= 120) {
    try {
      const translated = [];
      for (const seg of normalized) {
        const text = await translateText(seg.text, targetLang, 'en');
        // Never cache or share the source text as if it were a translation.
        if (!text) throw new Error('translation_failed');
        translated.push({
          id: seg.id,
          start: seg.start,
          end: seg.end,
          text,
        });
      }
      subtitlesAreTranslated = true;
      setSubtitleStatusReason(null);
      if (cacheId) queueSubtitleCacheSave(cacheId, targetLang, translated, true);
      uploadClientCaptionTranslation(
        source,
        sourceId,
        'en',
        targetLang,
        translated,
        lastResolvedCaptionId,
      ).catch(() => {});
      return translated;
    } catch (error) {
      // fall through to line-by-line
    }
  }

  subtitlesAreTranslated = false;
  setSubtitleStatusReason(null);
  if (cacheId) queueSubtitleCacheSave(cacheId, targetLang, normalized, false);
  return normalized;
}


async function proxyFetch(endpoint, options = {}) {
  // console.log('[Content] Proxy fetch:', endpoint);
  // console.log('[Content] Method:', options?.method || 'GET');
  // console.log('[Content] Body preview:', options?.body?.substring(0, 200) || 'no body');

  // Check if chrome.runtime is available
  if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
    console.error('[Content] chrome.runtime not available');
    throw new Error('Extension runtime not available. Please reload the extension.');
  }

  // Validate endpoint
  if (!endpoint || typeof endpoint !== 'string') {
    console.error('[Content] Invalid endpoint:', endpoint);
    throw new Error('Invalid endpoint URL');
  }

  // Try to ping background first to wake up service worker (MV3)
  await pingBackground();

  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      { type: 'AI_FETCH', payload: { endpoint, options } },
      (response) => {
        if (chrome.runtime.lastError) {
          console.error('[Content] Runtime error:', chrome.runtime.lastError);
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!response) {
          console.error('[Content] No response from background');
          reject(new Error('No response from background'));
          return;
        }
        if (!response.success) {
          reject(new Error(response.error || 'Proxy fetch failed'));
          return;
        }
        // console.log('[Content] Proxy response:', response.status, response.statusText);
        // Create a mock Response object
        resolve({
          ok: response.ok !== undefined ? response.ok : (response.status >= 200 && response.status < 300),
          status: response.status,
          statusText: response.statusText,
          headers: new Headers(response.headers || {}),
          text: () => Promise.resolve(response.text),
          json: () => {
            try {
              return Promise.resolve(JSON.parse(response.text));
            } catch (e) {
              return Promise.reject(new Error('Invalid JSON'));
            }
          }
        });
      }
    );
  });
}

function getStatusLanguage() {
  const lang = normalizeLang(settings.Tolanguagevalue);
  if (lang === 'ar' || lang === 'ckb') return lang;
  return 'en';
}

function setSubtitleStatusReason(reason) {
  subtitleStatusReason = reason || null;
}

function getSubtitleStatusMessage(reason) {
  const lang = getStatusLanguage();
  const messages = {
    en: {
      noCaptions: 'Subtitles are not available for this video.',
      rateLimited: 'Subtitles are temporarily unavailable. Please try again later.',
      network: 'Subtitles are not available right now due to a network issue.',
      unavailable: 'Subtitles are not available right now.'
    },
    ar: {
      noCaptions: 'الترجمة غير متاحة لهذا الفيديو.',
      rateLimited: 'الترجمة غير متاحة مؤقتًا. الرجاء المحاولة لاحقًا.',
      network: 'الترجمة غير متاحة الآن بسبب مشكلة في الشبكة.',
      unavailable: 'الترجمة غير متاحة الآن.'
    },
    ckb: {
      noCaptions: 'وەرگێڕان بۆ ئەم ڤیدیۆیە بەردەست نییە.',
      rateLimited: 'وەرگێڕان کاتێکی کەم بەردەست نییە. تکایە دواتر هەوڵ بدەوە.',
      network: 'وەرگێڕان ئێستا بەهۆی کێشەی تۆڕەوە بەردەست نییە.',
      unavailable: 'وەرگێڕان ئێستا بەردەست نییە.'
    }
  };
  const dict = messages[lang] || messages.en;
  return dict[reason] || dict.unavailable;
}
function applyTextDirection(element) {
  if (!element) return;
  const rtl = isRtlLang(settings.Tolanguagevalue);
  element.style.direction = rtl ? 'rtl' : 'ltr';
  element.style.unicodeBidi = 'plaintext';
  element.style.textAlign = 'center';
  element.style.fontFamily = '"Segoe UI", "Noto Naskh Arabic", "Noto Sans Arabic", "Arial", sans-serif';
  element.setAttribute('lang', normalizeLang(settings.Tolanguagevalue || 'ckb') || 'ckb');
}
function getCurrentVideoSrc() {
  const video = (activeVideo && activeVideo.isConnected) ? activeVideo : document.querySelector('video');
  return video?.currentSrc || video?.src || null;
}
function getActiveVideoElement() {
  return (activeVideo && activeVideo.isConnected) ? activeVideo : document.querySelector('video');
}
function getSubtitleSnapshot() {
  if (!subtitles || subtitles.length == 0) return null;
  return subtitles.map((item) => ({
    start: item.start,
    end: item.end,
    text: item.text
  }));
}
function getCurrentSubtitleContext() {
  const video = getActiveVideoElement();
  if (!video || !subtitles || subtitles.length === 0) return null;
  const currentTime = video.currentTime;
  for (let i = 0; i < subtitles.length; i++) {
    const item = subtitles[i];
    if (item && currentTime >= item.start && currentTime <= item.end) {
      return {
        current: item,
        previous: subtitles[i - 1] || null,
        next: subtitles[i + 1] || null,
        index: i,
        total: subtitles.length
      };
    }
  }
  return null;
}

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.type !== TIMEDTEXT_EVENT_TYPE) return;
  if (!data.url) return;
  const videoId = data.videoId || extractVideoIdFromTimedtextUrl(data.rawUrl || data.url);
  timedtextState = {
    url: data.url,
    rawUrl: data.rawUrl || data.url,
    videoId: videoId || '',
    ts: data.ts || Date.now(),
    cachedText: data.cachedText || timedtextState.cachedText || null
  };
});


// Not Tested But Shoud Work It use Google Translation Api NEED GOOGLE Cloud Console Sine i am in Iraq i Can't Use it WOW Whyy??? 
async function PAGItranslate(text, targetLang = 'ckb', sourceLang = 'auto') {
  try {
    if (!settings.PAG_API_KEY) return null;
    const res = await fetch(`https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(settings.PAG_API_KEY)}`, {
      method: "POST",
      body: JSON.stringify({
        q: text,
        source: sourceLang,
        target: targetLang,
        format: "text"
      }),
      headers: {
        "Content-Type": "application/json"
      }
    });

    const data = await res.json();
    const translated = data?.data?.translations?.[0]?.translatedText;
    if (translated) {
      return translated;
    }
    console.warn("Translation failed: Invalid API response");
    return null;
  } catch (error) {
    console.error("Translation error:", error);
    return null;
  }
}

// So I extracted Used API from a program APK in Android Using Nox emulator and BurbSuite And Create PHP Code To Use It On My WEB SERVER
// & YA It Worked Until The SERVER was banned by Google
// Honasly it wasn't banned, but it needed a captcha because I used or I mean sent, a lot of translation requests
// & Yes Since it is server & Have direct Public IP a captcha like applied
// & So My Code Can't bypass Captcha

// This PHP Code API & Function to Use

// <?php
// header('Content-Type: application/json');

// header("Access-Control-Allow-Origin: *");
// header("Access-Control-Allow-Methods: GET, POST");
// header("Access-Control-Allow-Headers: Content-Type");


//     if (isset($_GET['to'])) {
//         if (isset($_GET['text'])) {
//             $from = isset($_GET['from']) && !empty($_GET['from']) ? $_GET['from'] : 'auto'; // auto detect lang...
//             $fields = array('sl' => urlencode($from), 'tl' => urlencode($_GET['to']), 'q' => urlencode($_GET['text']));

//             $fields_string = '';
//             foreach ($fields as $key => $value) {
//                 $fields_string .= '&' . $key . '=' . $value;
//             }
//             $ch = curl_init();
//             curl_setopt_array($ch, [
//                 CURLOPT_URL => 'https://translate.googleapis.com/translate_a/single?client=gtx&dt=t',
//                 CURLOPT_POSTFIELDS => $fields_string,
//                 CURLOPT_RETURNTRANSFER => true,
//                 CURLOPT_ENCODING => 'UTF-8',
//                 CURLOPT_SSL_VERIFYPEER => false,
//                 CURLOPT_SSL_VERIFYHOST => false,
//                 CURLOPT_USERAGENT => 'Mozilla/5.0 (Windows NT 6.1) AppleWebKit/537.36(KHTML, like Gecko) Chrome/41.0.2228.0 Safari/537.36',
//             ]);
//             $result = json_decode(curl_exec($ch), true);
//             $translatedText = $result[0][0][0];
//             if ($translatedText) {
//               $response = [
//     'status' => 'true',
//     'text' => $translatedText
// ];
//               echo json_encode($response, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
//             } else {
//                   $response = [
//     'status' => 'false',
//     'error' => 'Maybee server ip bannded'
// ];
//               echo json_encode($response, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
//             }

//         } else {
//             // print 'Enter the text to translate it';
//             echo json_encode([ 'status' => 'false','error' => 'Enter the text to translate it'], JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
//         }
//     } else {
//         // print 'Enter the language to translate to';
//         echo json_encode([ 'status' => 'false','error' => 'Enter the language to translate to'], JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
//     }

/// *** Funcion To Use *** ///

// Adding Support For API's ... Soon & I Think i have use OOP ? Maybeeeee... Nahh idk

//  async function MYAPI(text, targetLang = 'ckb', sourceLang = 'auto') {
//   try {
//     const res = await fetch(`https://silverbase.site/api/trans.php?from=${sourceLang}&to=${targetLang}&text=${encodeURIComponent(text)}`);
//     const data = await res.json();

//     if (data.status === "true") {
//       showSubtitle(data.text);
//     } else if (data.status === "false" && data.error == "Maybee server ip bannded") {
//       console.error("Server Error:", data.error);
//     } else {
//       console.error('Translation failed Parameter required:',  data.error);
//     }

//   } catch (e) {
//     console.error('Network or translation error:', e);
//   }
// }


async function FAGtranslate(text, targetLang = 'ckb', sourceLang = 'auto') {
  try {
    const response = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sourceLang}&tl=${targetLang}&dt=t&q=${encodeURIComponent(text)}`);
    const data = await response.json();
    if (data && data[0] && data[0][0] && data[0][0][0]) {
      const translatedText = data[0][0][0];
      return translatedText;
    } else {
      console.warn('Translation failed: Maybe Your IP bannded');
    }
  } catch (error) {
    console.error('Error:', error);
  }
  return null;
}
function isArabicScript(text) {
  if (!text) return false;
  // Arabic script ranges (includes Persian/Kurdish Sorani)
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text);
}

function isMostlyLatin(text) {
  if (!text) return false;
  const latin = text.match(/[A-Za-z]/g)?.length || 0;
  const arabic = text.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g)?.length || 0;
  return latin > 0 && latin >= arabic * 3;
}

async function translateText(text, targetLang = 'ckb', sourceLang = 'auto') {
  if (!text) return null;
  const normalizedTarget = normalizeLang(targetLang || 'ckb');
  const normalizedSource = normalizeLang(sourceLang || 'auto');

  // If source and target are the same, skip translation
  if (normalizedTarget && normalizedSource && normalizedTarget === normalizedSource) {
    return text;
  }

  // Heuristic: avoid re-translating Arabic-script text into Arabic-script targets
  if (normalizedTarget && ['ckb', 'ar', 'fa', 'ur'].includes(normalizedTarget) && isArabicScript(text)) {
    return text;
  }

  // Heuristic: avoid re-translating Latin text into English when already Latin-heavy
  if (normalizedTarget === 'en' && isMostlyLatin(text)) {
    return text;
  }

  if (settings.PAG_API_KEY) {
    return await PAGItranslate(text, targetLang, sourceLang);
  }
  return await FAGtranslate(text, targetLang, sourceLang);
}

function getTranslationCacheKey(text) {
  const source = normalizeLang(settings.Fromlanguagevalue || 'auto');
  const target = normalizeLang(settings.Tolanguagevalue || 'ckb');
  return `${source}|${target}|${text}`;
}

function clearTranslationState() {
  for (const entry of translationCache.values()) {
    if (entry?.status === 'pending' && typeof entry.resolve === 'function') {
      entry.resolve(null);
    }
  }
  translationCache.clear();
  translationQueue.length = 0;
  translationGeneration++;
}

function processTranslationQueue() {
  while (translationInFlight < TRANSLATION_CONCURRENCY && translationQueue.length > 0) {
    const task = translationQueue.shift();
    task();
  }
}

function enqueueTranslation(text) {
  const normalized = normalizeSubtitleText(text);
  if (!normalized) return null;

  const persisted = getPersistentTranslation(normalized);
  if (persisted) {
    const persistedKey = getTranslationCacheKey(normalized);
    translationCache.set(persistedKey, { status: 'resolved', value: persisted });
    return persisted;
  }

  const key = getTranslationCacheKey(normalized);
  const existing = translationCache.get(key);

  if (existing) {
    if (existing.status === 'resolved') return existing.value;
    if (existing.status === 'pending') return existing.promise;
    if (existing.status === 'failed' && Date.now() - existing.lastAttempt < TRANSLATION_RETRY_MS) {
      return null;
    }
  }

  let resolvePromise;
  const promise = new Promise((resolve) => {
    resolvePromise = resolve;
  });
  const gen = translationGeneration;

  translationCache.set(key, { status: 'pending', promise, resolve: resolvePromise, lastAttempt: Date.now() });

  translationQueue.push(async () => {
    translationInFlight++;
    try {
      if (gen !== translationGeneration) {
        resolvePromise(null);
        return;
      }
      const translated = await translateText(normalized, settings.Tolanguagevalue, settings.Fromlanguagevalue);
      if (gen !== translationGeneration) {
        resolvePromise(null);
        return;
      }
       if (translated) {
        translationCache.set(key, { status: 'resolved', value: translated });
        setPersistentTranslation(normalized, translated);
        schedulePersistentTranslationSave();
        resolvePromise(translated);
      } else {
        translationCache.set(key, { status: 'failed', value: null, lastAttempt: Date.now() });
        resolvePromise(null);
      }
    } catch (error) {
      if (gen === translationGeneration) {
        translationCache.set(key, { status: 'failed', value: null, lastAttempt: Date.now() });
      }
      resolvePromise(null);
    } finally {
      translationInFlight--;
      processTranslationQueue();
    }
  });

  processTranslationQueue();
  return promise;
}

function getCachedTranslation(text) {
  const normalized = normalizeSubtitleText(text);
  if (!normalized) return null;
  const key = getTranslationCacheKey(normalized);
  const entry = translationCache.get(key);
  if (entry?.status === 'resolved') {
    return entry.value;
  }
  return null;
}

function prefetchTranslations(list, startIndex) {
  if (!list || list.length === 0) return;
  const safeStart = Math.max(0, startIndex);
  const end = Math.min(list.length, safeStart + TRANSLATION_LOOKAHEAD);
  for (let i = safeStart; i < end; i++) {
    const text = list[i]?.text;
    if (text) {
      enqueueTranslation(text);
    }
  }
}

function showNoSubtitlesMessage() {
  if (statusMessageShown) return;
  statusMessageShown = true;
  const message = getSubtitleStatusMessage(subtitleStatusReason);
  showSubtitle(message);
  setSubtitleStatusReason(null);
}
/// Show Subtitle & Style ///

function getFont() {
  if (settings.FONT_SIZE) {
    return Promise.resolve(`${settings.FONT_SIZE}px`);
  }
  return new Promise((resolve) => {
    chrome.storage.local.get("FONT_SIZE", (result) => {
      settings.FONT_SIZE = normalizeFontSize(result?.FONT_SIZE);
      resolve(`${settings.FONT_SIZE}px`);
    });
  });
}

function setNativeYouTubeCaptionsHidden(hidden) {
  if (!window.location.hostname.includes('youtube.com')) return;
  const styleId = 'ks-hide-native-cc';
  const existing = document.getElementById(styleId);
  if (!hidden) {
    if (existing) existing.remove();
    // Remove direct hiding as well
    document.querySelectorAll('.ytp-caption-window, .caption-window').forEach(el => {
      el.style.display = '';
      el.style.visibility = '';
      el.style.opacity = '';
    });
    return;
  }
  if (existing) return;
  const style = document.createElement('style');
  style.id = styleId;
  // Hide original YouTube subtitles - use multiple selectors to ensure
  style.textContent = `
    /*Hide all original translation windows*/
    .ytp-caption-window:not(#ckb-subtitle),
    .caption-window:not(#ckb-subtitle),
    .ytp-caption-window-container .ytp-caption-window:not(#ckb-subtitle) {
      display: none !important;
      visibility: hidden !important;
      opacity: 0 !important;
    }
    /* Make sure the add-on translation is displayed */
    #ckb-subtitle {
      display: block !important;
      visibility: visible !important;
      opacity: 1 !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);

  // Direct hiding of currently existing items
  document.querySelectorAll('.ytp-caption-window:not(#ckb-subtitle), .caption-window:not(#ckb-subtitle)').forEach(el => {
    el.style.display = 'none';
  });
}
// chrome.storage.local.get IS asynchronously So the code runs BEFORE fontSize is updated 
async function showSubtitle(text) {
  const hostname = window.location.hostname;
  let subtitleBox = document.getElementById("ckb-subtitle");
  let fontSize = await getFont();


  // FRONTEND MASTERS Subtitle Style //
  if (hostname.includes('frontendmasters.com')) {
    if (!subtitleBox) {
      subtitleBox = document.createElement("div");
      subtitleBox.id = "ckb-subtitle";
      subtitleBox.style.position = "absolute";
      subtitleBox.style.bottom = "10%";
      subtitleBox.style.left = "50%";
      subtitleBox.style.transform = "translateX(-50%)";
      subtitleBox.style.background = "rgba(0,0,0,0.7)";
      subtitleBox.style.color = "#fff";
      subtitleBox.style.padding = "8px 16px";
      subtitleBox.style.fontSize = fontSize;
      subtitleBox.style.borderRadius = "6px";
      subtitleBox.style.zIndex = "9999";
      subtitleBox.style.maxWidth = "90%";
      subtitleBox.style.textAlign = "center";
      subtitleBox.style.pointerEvents = "none";
      subtitleBox.style.unicodeBidi = "embed";
      applyTextDirection(subtitleBox);
    }

    const container = document.querySelector(".vjs-text-track-display") || document.querySelector(".FMPlayer2-VideoContainer") || document.body;
    if (!document.querySelector(".vjs-text-track-display")) {
      container.style.position = "relative";
    }

    container.appendChild(subtitleBox);
    applyTextDirection(subtitleBox);
    applyTextDirection(subtitleBox);
    subtitleBox.innerText = text;

  }
  // YOUTUBE Subtitle Style //
  else if (hostname.includes('youtube.com')) {
    const isHoverPage = !getWatchPageVideoId();
    const inlinePreviewRoot = isHoverPage ? getInlinePreviewPlayerRoot() : null;
    const videoEl = (activeVideo && activeVideo.isConnected) ? activeVideo : (inlinePreviewRoot?.querySelector('video') || document.querySelector('video'));
    const playerRoot = inlinePreviewRoot || videoEl?.closest('.html5-video-player') || null;
    let playerCaptionContainer = playerRoot?.querySelector('.ytp-caption-window-container') || null;
    if (isHoverPage && playerRoot && !playerCaptionContainer) {
      playerCaptionContainer = document.createElement('div');
      playerCaptionContainer.className = 'ytp-caption-window-container kcfs-preview-caption-container';
      playerCaptionContainer.style.position = 'absolute';
      playerCaptionContainer.style.left = '0';
      playerCaptionContainer.style.top = '0';
      playerCaptionContainer.style.right = '0';
      playerCaptionContainer.style.bottom = '0';
      playerCaptionContainer.style.pointerEvents = 'none';
      playerCaptionContainer.style.zIndex = '2147483647';
      playerRoot.appendChild(playerCaptionContainer);
    }
    const hoverContainer = isHoverPage ? getHoverSubtitleContainer() : null;
    let container = playerCaptionContainer || hoverContainer || playerRoot || videoEl?.parentElement || document.querySelector('.ytp-caption-window-container');
    const isPreview = isHoverPage;
    if (container) {
      const style = window.getComputedStyle(container);
      if (style && style.position === 'static') {
        container.style.position = 'relative';
      }
    }
    if (!container) {
      console.error('[KCFS] No suitable container found for subtitles');
      return;
    }

    if (!subtitleBox) {
      subtitleBox = document.createElement('div');
      subtitleBox.id = 'ckb-subtitle';
      subtitleBox.className = isPreview ? 'kcfs-preview-subtitle' : 'ytp-caption-window caption-window ytp-caption-window-bottom';
      subtitleBox.setAttribute('tabindex', '0');
      subtitleBox.setAttribute('draggable', 'true');
      subtitleBox.style.touchAction = 'none';
      subtitleBox.style.textAlign = 'center';
      subtitleBox.style.left = '50%';
      subtitleBox.style.width = 'auto';
      subtitleBox.style.maxWidth = '90%';
      subtitleBox.style.marginLeft = '0';
      subtitleBox.style.transform = 'translateX(-50%)';
      subtitleBox.style.bottom = isPreview ? '8%' : '2%';
      subtitleBox.style.zIndex = '9999';
      subtitleBox.style.position = 'absolute';
      subtitleBox.style.unicodeBidi = 'embed';
      subtitleBox.style.pointerEvents = 'none';
      subtitleBox.style.display = 'block';
      subtitleBox.style.visibility = 'visible';
      subtitleBox.style.opacity = '1';
      subtitleBox.dataset.preview = isPreview ? '1' : '0';
      applyTextDirection(subtitleBox);
      // The Style Taked From Orginal YOUTUBE Subtitles
      const spanCaptionsText = document.createElement('span');
      spanCaptionsText.className = 'captions-text';
      spanCaptionsText.style.overflowWrap = 'normal';
      spanCaptionsText.style.display = 'block';

      const visualLine = document.createElement('span');
      visualLine.className = 'caption-visual-line';
      visualLine.style.display = 'block';

      const captionBox = document.createElement('span');
      captionBox.className = 'ytp-caption-segment';
      captionBox.style.display = 'inline-block';
      captionBox.style.whiteSpace = 'pre-wrap';
      captionBox.style.background = 'rgba(8, 8, 8, 0.75)';
      captionBox.style.fontSize = fontSize;
      captionBox.style.color = '#ffffff';

      captionBox.innerText = text;

      visualLine.appendChild(captionBox);
      spanCaptionsText.appendChild(visualLine);
      subtitleBox.appendChild(spanCaptionsText);
      container.appendChild(subtitleBox);
      // console.log('[KCFS] Subtitle box created and added to container');
    } else {
      if (subtitleBox.parentElement !== container) {
        container.appendChild(subtitleBox);
      }
      const captionBox = subtitleBox.querySelector('.ytp-caption-segment');
      if (captionBox) {
        captionBox.innerText = text;
        if (window.__kcfsDebugSubtitle) {
          // console.log('[KCFS] Subtitle updated:', text.substring(0, 50));
        }
      }
      applyTextDirection(subtitleBox);
      if (subtitleBox.dataset.preview !== (isPreview ? '1' : '0')) {
        subtitleBox.dataset.preview = isPreview ? '1' : '0';
        subtitleBox.style.bottom = isPreview ? '8%' : '2%';
        subtitleBox.className = isPreview ? 'kcfs-preview-subtitle' : 'ytp-caption-window caption-window ytp-caption-window-bottom';
      }
    }
    if (isPreview) {
      subtitleBox.style.setProperty('left', '50%', 'important');
      subtitleBox.style.setProperty('transform', 'translateX(-50%)', 'important');
      subtitleBox.style.setProperty('max-width', '92%', 'important');
      subtitleBox.style.setProperty('z-index', '2147483647', 'important');
      subtitleBox.style.setProperty('bottom', '8%', 'important');
      subtitleBox.style.setProperty('display', 'block', 'important');
      subtitleBox.style.setProperty('visibility', 'visible', 'important');
      subtitleBox.style.setProperty('opacity', '1', 'important');
    }
  } else if (hostname.includes('udemy.com')) { //  Change .captions-display--captions-container--PqdGQ, because it is not static and cannot be trusted, so maybee class name that remains stable
    const container = document.querySelector('[class*="captions-display--captions-container"]') || document.body;

    if (!container) return;
    if (!subtitleBox) {
      subtitleBox = document.createElement('div');
      subtitleBox.id = 'ckb-subtitle';
      subtitleBox.setAttribute('data-purpose', 'custom-caption-text');

      subtitleBox.style.fontSize = fontSize;
      subtitleBox.style.opacity = "0.75";
      subtitleBox.style.color = "#ffffff";
      subtitleBox.style.background = "rgba(0,0,0,0.6)";
      subtitleBox.style.padding = "8px 16px";
      subtitleBox.style.borderRadius = "6px";
      subtitleBox.style.margin = "8px auto";
      subtitleBox.style.textAlign = "center";
      subtitleBox.style.maxWidth = "90%";
      subtitleBox.style.pointerEvents = "none";
      subtitleBox.style.unicodeBidi = "embed";
      applyTextDirection(subtitleBox);

      container.appendChild(subtitleBox);
    }

    applyTextDirection(subtitleBox);
    subtitleBox.innerText = text;
  } else if (hostname.includes('linkedin.com')) {
    const video = document.querySelector('video');
    // The video-js wrapper is what goes fullscreen, so the box has to live inside it.
    const container = video?.closest('.video-js') || video?.parentElement;
    if (!container) return;
    if (window.getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }
    if (!subtitleBox) {
      subtitleBox = document.createElement('div');
      subtitleBox.id = 'ckb-subtitle';
      Object.assign(subtitleBox.style, {
        position: 'absolute',
        bottom: '12%',
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'max-content',
        maxWidth: '90%',
        padding: '8px 16px',
        borderRadius: '6px',
        background: 'rgba(0,0,0,0.75)',
        color: '#ffffff',
        fontSize,
        textAlign: 'center',
        pointerEvents: 'none',
        unicodeBidi: 'embed',
        zIndex: '9999'
      });
    }
    if (subtitleBox.parentElement !== container) container.appendChild(subtitleBox);
    applyTextDirection(subtitleBox);
    subtitleBox.innerText = text;
    subtitleBox.style.display = text ? 'block' : 'none';
  }

}

/// Show Subtitle & Style ///

async function GetpsVTT(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Caption download failed: ${res.status}`);
  const text = await res.text();
  return PsTTV(text);
}

function PsTTV(vtt) {
  const blocks = vtt
    .replace(/\r\n?/g, '\n')      // Windows line endings would hide the blank lines
    .replace(/^WEBVTT\s*/i, '')   // Remove WEBVTT
    .trim()
    .split(/\n{2,}/);             // Divide texts with two or more line breaks

  return blocks
    .map(block => {
      const lines = block.trim().split('\n');

      // Time line it cloud be in lines[0] OR lines[1]
      let timingLineIndex = lines.findIndex(line => line.includes('-->'));
      if (timingLineIndex === -1) return null;

      const [start, end] = lines[timingLineIndex]
        .split('-->')
        .map(t => ToSeconds(t.trim()));

      const text = lines
        .slice(timingLineIndex + 1)
        .join(' ')
        .trim();
      return { start, end, text };
    })
    .filter(Boolean); // If Output is undefined
}


function ToSeconds(timeStr) {
  if (typeof timeStr !== 'string' || !timeStr.includes(':')) {
    console.error(`Invalid time format: ${timeStr}`);
    return 0;
  }
  const parts = timeStr.split(':');
  let h = 0, m = 0, s = 0;
  if (parts.length === 3) {
    h = parseFloat(parts[0]) || 0;
    m = parseFloat(parts[1]) || 0;
    s = parseFloat(parts[2].replace(',', '.')) || 0;
  } else if (parts.length === 2) {
    m = parseFloat(parts[0]) || 0;
    s = parseFloat(parts[1].replace(',', '.')) || 0;
  }
  // const h = parseFloat(parts[0]) || 0;
  // const m = parseFloat(parts[1]) || 0;
  // const s = parseFloat(parts[2].replace(',', '.')) || 0;
  return h * 3600 + m * 60 + s;
}

/// /// 

async function translateAndShow(itemOrText) {
  const rawText = typeof itemOrText === 'string' ? itemOrText : itemOrText?.text;
  const normalized = normalizeSubtitleText(rawText);
  if (!normalized) return;

  const requestId = ++translationRequestId;
  const cached = getCachedTranslation(normalized);
  if (cached) {
    showSubtitle(cached);
    return;
  }

  const translated = await enqueueTranslation(normalized);
  if (translated && requestId === translationRequestId) {
    showSubtitle(translated);
  }
}


function StopACleanup() {
  subtitleRenderSessionId++;
  if (subtitleIntervalId) {
    clearInterval(subtitleIntervalId);
    subtitleIntervalId = null;
  }
  clearTranslationState();
  linkedInCue = ''; // the line on screen has to be translated again
  statusMessageShown = false;
  subtitles = null;
  subtitlesAreTranslated = false;
  const preserveHoverVideo = !getWatchPageVideoId() && hoverVideoElement && hoverVideoElement.isConnected;
  if (!preserveHoverVideo) {
    activeVideo = null;
  }
  lastVideoSrc = null;
  setNativeYouTubeCaptionsHidden(false);
  const oldBox = document.getElementById("ckb-subtitle");
  if (oldBox) oldBox.remove();
}


// TOGGLE ON & OFF & Calling injectScript function
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'TOGGLE_IS') {
    settings.translationEnabled = message.enabled;
    // hide original YouTube captions when toggling translation
    setNativeYouTubeCaptionsHidden(!!settings.translationEnabled);

    if (settings.translationEnabled) {
      Run();
      // We don't need to press the CC button - Player API works directly
      // reloadYouTubeSubtitles();
    } else {
      if (window.location.hostname.includes('youtube.com')) {
        setTimedtextForcedLanguage('');
      }
      StopACleanup();
      // Restore original YouTube subtitles when the plugin is turned off
      setNativeYouTubeCaptionsHidden(false);
    }
  } else if (message.type === 'LANGUAGE_IS') {
    settings.Tolanguagevalue = message.language;
    clearTranslationState();
    resetPersistentTranslationCache();
    applyTextDirection(document.getElementById("ckb-subtitle"));
    if (window.location.hostname.includes('youtube.com')) {
      // Never force YouTube MT (tlang); CKB comes from server AI / client fallback.
      setTimedtextForcedLanguage('');
      // Hide original YouTube subtitles when changing language
      setNativeYouTubeCaptionsHidden(true);
      // We don't need to press the CC button - Player API works directly
      // reloadYouTubeSubtitles();
    }
    // console.log(`Language Changed to: ${settings.Tolanguagevalue}`);
  } else if (message.type === 'PAG_API_KEY') {
    if (message.enabled) {
      settings.PAG_API_KEY = message.PAG_API_KEY;
    } else {
      settings.PAG_API_KEY = null;
    }
  } else if (message.type === 'FONT_SIZE') {
    if (message.Value !== undefined) {
      settings.FONT_SIZE = normalizeFontSize(message.Value);
      const subtitleBox = document.getElementById("ckb-subtitle");
      if (subtitleBox) {
        const segment = subtitleBox.querySelector(".ytp-caption-segment");
        if (segment) {
          segment.style.fontSize = `${settings.FONT_SIZE}px`;
        } else {
          subtitleBox.style.fontSize = `${settings.FONT_SIZE}px`;
        }
      }
    }
  } else if (message.type === 'AI_TOGGLE') {
    setAiEnabledState(!!message.enabled);
  } else if (message.type === 'AI_OPEN_PANEL') {
    setAiEnabledState(true);
    toggleAiPanel(true);
  } else if (message.type === 'AI_GET_SUBTITLES') {
    (async () => {
      if (!subtitles || subtitles.length === 0) {
        await loadSubtitlesOnly();
      }
      sendResponse({
        subtitles: getSubtitleSnapshot(),
        title: document.title,
        url: window.location.href,
        language: settings.Tolanguagevalue
      });
    })();
    return true;
  } else if (message.type === 'AI_GET_CURRENT_SUBTITLE') {
    (async () => {
      if (!subtitles || subtitles.length === 0) {
        await loadSubtitlesOnly();
      }
      sendResponse({
        context: getCurrentSubtitleContext(),
        title: document.title,
        url: window.location.href,
        language: settings.Tolanguagevalue
      });
    })();
    return true;
  } else if (message.type === 'AI_SHOW_SUBTITLE') {
    if (message.text) {
      showSubtitle(message.text);
    }
  } else if (message.type === 'FETCH_CAPTIONS') {
    // Retrieve the caption using the new CaptionFetcher
    (async () => {
      try {
        const fetcher = new YouTubeCaptionFetcher();
        const videoUrl = message.videoUrl || window.location.href;
        const result = await fetcher.fetchAllCaptions(videoUrl, message.options || {});
        sendResponse(result);
      } catch (error) {
        console.error('[Content] Error fetching captions:', error);
        sendResponse({ success: false, error: error.message });
      }
    })();
    return true;
  } else if (message.type === 'RELOAD_SUBTITLES') {
    reloadSubtitles();
    sendResponse({ success: true });
  }
});

/// FrontendMasters ///

// The injectScript Working Like Bridge Btween The Site and This Code To Get Data Like window._bs
function injectScriptForFM() {
  const script = document.createElement('script');
  script.src = chrome.runtime.getURL('src/injector.js');
  (document.head || document.documentElement).appendChild(script);
  script.remove();
}

function injectTimedtextListener() {
  if (!document || document.getElementById('ks-yt_timedtext')) return;
  const script = document.createElement('script');
  script.id = 'ks-yt_timedtext';
  script.src = chrome.runtime.getURL('src/caption/yt_timedtext.js');
  (document.head || document.documentElement).appendChild(script);
  script.remove();
}

function reloadYouTubeSubtitles(delayMs = 800) {
  // Note: This function is no longer necessary - the Player API works directly.
  // We keep it as a backup or for manual use only.
  if (!window.location.hostname.includes('youtube.com')) return;
  window.setTimeout(() => {
    reloadSubtitles();
    StopACleanup();
    main();
  }, delayMs);
}

function setTimedtextForcedLanguage(lang) {
  // Production architecture: never force YouTube machine translation (tlang).
  // Caption acquisition stays source-only; CKB comes from server AI / client fallback.
  const helpers = globalThis.KurdishYoutubeCaptions;
  const allowYoutubeMt = helpers?.shouldRequestYoutubeMachineTranslation?.() === true;
  const normalized = allowYoutubeMt ? normalizeLang(lang) : '';
  const forced = normalized && normalized !== 'auto' ? normalized : '';
  try {
    window.__kcfsTimedtextForcedLang = forced;
    window.__kcfsAllowYoutubeMt = allowYoutubeMt;
  } catch { }
  window.postMessage(
    {
      type: TIMEDTEXT_SET_TLANG,
      lang: forced,
      allowYoutubeMt: allowYoutubeMt
    },
    '*'
  );
}

function setTimedtextDebug(enabled) {
  const value = !!enabled;
  try {
    window.__kcfsTimedtextDebug = value;
  } catch { }
  window.postMessage(
    {
      type: TIMEDTEXT_SET_DEBUG,
      enabled: value
    },
    '*'
  );
}

async function getDynamicVttUrl(courseSlug, pathname) {
  try {
    // console.log("Trying to get VTT URL...");
    const pathParts = pathname.split('/').filter(p => p);
    const lessonSlug = pathParts[pathParts.length - 1];

    if (!courseSlug || !lessonSlug) {
      console.error("No courseSlug or lessonSlug found on this page");
      return null;
    }

    const courseApiUrl = `https://api.frontendmasters.com/v2/kabuki/courses/${courseSlug}`;
    const response = await fetch(courseApiUrl, { credentials: 'include' });

    if (!response.ok) {
      throw new Error(`Error geting Subtitles course: ${response.status} ${response.statusText}`);
    }

    const courseData = await response.json();

    const lessonData = courseData.lessonData;
    // // console.log("lessonData:", lessonData);

    // Convert object to array
    const lessonList = Object.values(lessonData);
    const lesson = lessonList.find(l => l.slug === lessonSlug);

    if (!lesson) {
      console.error("The current lesson was not found in the course data");
      return null;
    }

    const lessonIndex = lesson.index;
    const datePublished = courseData.datePublished;

    if (datePublished === undefined || lessonIndex === undefined) {
      console.error("No datePublished or lessonIndex found in the API res");
      return null;
    }

    const captionsRoot = "https://captions.frontendmasters.com/assets/courses/";
    const captionsPath = `${datePublished}-${courseSlug}/${lessonIndex}-${lessonSlug}.vtt`;

    return captionsRoot + captionsPath;

  } catch (error) {
    console.error("Error to get VTT link:", error);
    return null;
  }
}

/// From https://github.com/devhims/youtube-caption-extractor/blob/main/src/index.ts ///
const INNERTUBE_API_BASE = 'https://www.youtube.com/youtubei/v1';
const INNERTUBE_API_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
const WEB_CLIENT_VERSION = '2.20250222.10.00';
let youTubeTranscriptApiPromise = null;

function extractVideoIdFromTimedtextUrl(url) {
  try {
    const parsed = new URL(url, window.location.href);
    return parsed.searchParams.get('v') || '';
  } catch {
    return '';
  }
}

function getTimedtextParam(url, key) {
  try {
    const parsed = new URL(url, window.location.href);
    return parsed.searchParams.get(key) || '';
  } catch {
    return '';
  }
}

function replaceQueryParam(url, key, value) {
  try {
    const parsed = new URL(url, window.location.href);
    if (value === null || value === undefined || value === '') {
      parsed.searchParams.delete(key);
    } else {
      parsed.searchParams.set(key, value);
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

function removeQueryParams(url, keys) {
  try {
    const parsed = new URL(url, window.location.href);
    keys.forEach((key) => parsed.searchParams.delete(key));
    return parsed.toString();
  } catch {
    return url;
  }
}

function hasRequiredSignature(url) {
  if (!url) return false;
  return url.includes('signature=') || url.includes('sig=') || url.includes('lsig=');
}

function buildTlangUrl(url, lang) {
  if (!url) return url;
  // We don't remove the tlang if it's already there - we use the URL as is.
  // If it's not there, we add it (this might fail due to the signature issue).
  if (url.includes('tlang=')) {
    return url; // YouTube/DNR has already added it
  }
  // Adding Tlang without removing the signature (may fail)
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}tlang=${lang}`;
}

// Check that the URL is valid for use
function isValidTimedtextUrl(url) {
  if (!url || typeof url !== 'string') return false;
  if (!url.includes('api/timedtext')) return false;
  // It must contain a signed signature or signed params
  return hasRequiredSignature(url);
}

function parseTimedtextJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const events = Array.isArray(data?.events) ? data.events : Array.isArray(data) ? data : [];
  if (!events.length) return [];
  const output = [];
  for (const event of events) {
    const segs = event?.segs || event?.segments || [];
    const line = Array.isArray(segs)
      ? segs.map((seg) => seg?.utf8 || seg?.text || '').join('')
      : '';
    if (!line.trim()) continue;
    const start = (event?.tStartMs || event?.startMs || 0) / 1000;
    const dur = (event?.dDurationMs || event?.durationMs || 0) / 1000;
    output.push({
      start,
      end: start + dur,
      text: line
    });
  }
  return output;
}

function requestTimedtextUrl(videoId, timeoutMs = 3000) {
  if (timedtextState.url) {
    const knownId = timedtextState.videoId || extractVideoIdFromTimedtextUrl(timedtextState.rawUrl || timedtextState.url);
    if (!videoId || (knownId && knownId === videoId)) {
      return Promise.resolve({
        url: timedtextState.url,
        rawUrl: timedtextState.rawUrl || timedtextState.url,
        cachedText: timedtextState.cachedText || null
      });
    }
  }

  return new Promise((resolve) => {
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      window.removeEventListener('message', handler);
      clearTimeout(timer);
    };
    const handler = (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.type !== TIMEDTEXT_EVENT_TYPE) return;
      const candidateUrl = data.url;
      if (!candidateUrl) return;
      const candidateId = data.videoId || extractVideoIdFromTimedtextUrl(candidateUrl);
      if (videoId && candidateId && candidateId !== videoId) return;
      cleanup();
      resolve({
        url: candidateUrl,
        rawUrl: data.rawUrl || candidateUrl,
        cachedText: data.cachedText || null
      });
    };
    const timer = setTimeout(() => {
      cleanup();
      // If we have a stored URL, we will retrieve it even if the timeout has expired.
      if (timedtextState.url) {
        resolve({
          url: timedtextState.url,
          rawUrl: timedtextState.rawUrl || timedtextState.url,
          cachedText: timedtextState.cachedText || null,
          timedOut: true
        });
      } else {
        resolve(null);
      }
    }, timeoutMs);
    window.addEventListener('message', handler);
    window.postMessage({ type: TIMEDTEXT_REQUEST_TYPE }, '*');
  });
}

function requestTimedtextFetch(url, timeoutMs = 4000) {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const requestId = ++timedtextFetchCounter;
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      window.removeEventListener('message', handler);
      clearTimeout(timer);
    };
    const handler = (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.type !== TIMEDTEXT_FETCH_RESPONSE_TYPE) return;
      if (data.requestId !== requestId) return;
      cleanup();
      // Update the block status if the response contains "blocked"
      if (data.blocked && data.blockedUntil) {
        timedtextBlockedUntil = Math.max(timedtextBlockedUntil, data.blockedUntil);
        setSubtitleStatusReason('rateLimited');
      }
      resolve({
        ok: !!data.ok,
        status: data.status || 0,
        text: data.text || '',
        blocked: !!data.blocked,
        blockedUntil: data.blockedUntil || 0,
        fromCache: !!data.fromCache
      });
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(null);
    }, timeoutMs);
    window.addEventListener('message', handler);
    window.postMessage(
      {
        type: TIMEDTEXT_FETCH_TYPE,
        requestId,
        url
      },
      '*'
    );
  });
}

function isGoogleBlockPage(text) {
  if (!text) return false;
  const lowered = String(text).toLowerCase();
  return lowered.includes("we're sorry") || lowered.includes('automated queries') || lowered.includes('sorry...') || lowered.includes('unusual traffic');
}

// validate the response
function isValidTimedtextResponse(text) {
  if (!text || text.length === 0) return false;
  if (isGoogleBlockPage(text)) return false;
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(text);
      return (data.events && data.events.length > 0) ||
        (data.segments && data.segments.length > 0);
    } catch {
      return false;
    }
  }
  if (trimmed.startsWith('WEBVTT')) return trimmed.length > 50;
  if (trimmed.includes('<text')) return trimmed.length > 50;
  return false;
}

const backoffTimes = [30000, 60000, 120000, 300000, 600000]; // 30s, 1m, 2m, 5m, 10m
let backoffIndex = 0;

function markTimedtextBlocked(ms = null) {
  // If no time is specified, use exponential backoff
  const delay = ms || backoffTimes[Math.min(backoffIndex, backoffTimes.length - 1)];
  timedtextBlockedUntil = Date.now() + delay;
  setSubtitleStatusReason('rateLimited');

  // Increase the backoff level for the next time
  if (!ms && backoffIndex < backoffTimes.length - 1) {
    backoffIndex++;
  }

  if (Date.now() - timedtextLastBlockNotice > 60000) {
    timedtextLastBlockNotice = Date.now();
    console.warn(`[KCFS] Timedtext blocked. Backing off for ${delay / 1000}s. Retry index: ${backoffIndex}`);
  }

  // Gradually reset backoff after a period
  setTimeout(() => {
    if (backoffIndex > 0) backoffIndex--;
  }, delay * 2);
}

function clearTimedtextBlock() {
  timedtextBlockedUntil = 0;
  backoffIndex = 0;
  // console.log('[KCFS] Timedtext block cleared');
}

function isTimedtextBlocked() {
  return Date.now() < timedtextBlockedUntil;
}

function parseTimedtextResponse(rawText) {
  if (!rawText) return [];
  const trimmed = rawText.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('{')) {
    return parseTimedtextJson(rawText);
  }
  if (trimmed.startsWith('WEBVTT')) {
    return PsTTV(rawText);
  }
  if (trimmed.includes('<text')) {
    return extractSubtitlesFromXml(rawText);
  }
  return [];
}

function getPreferredCaptionLanguageCodes(targetLang) {
  const lang = normalizeLang(targetLang);
  if (!lang || lang === 'auto') return [];
  return [lang];
}

function getCaptionTrackLabel(track) {
  if (!track) return '';
  if (track.name?.simpleText) return track.name.simpleText;
  if (Array.isArray(track.name?.runs)) {
    return track.name.runs.map((run) => run?.text || '').join('');
  }
  return '';
}

function selectBestTimedtextUrlFromTracks(captionTracks) {
  const helpers = globalThis.KurdishYoutubeCaptions;
  if (helpers?.selectBestSourceTimedtextUrl) {
    return helpers.selectBestSourceTimedtextUrl(captionTracks) || '';
  }
  if (!Array.isArray(captionTracks) || captionTracks.length === 0) return '';
  let bestUrl = '';
  let bestScore = -1;
  for (const track of captionTracks) {
    let url = track?.baseUrl;
    if (!url) continue;
    url = removeQueryParams(url, ['tlang']);
    if (!hasRequiredSignature(url)) continue;
    let score = 0;
    if (url.includes('tlang=')) score -= 20;
    if (url.includes('signature=')) score += 4;
    if (!url.includes('fmt=json3')) score += 2;
    if (url.includes('pot=')) score += 1;
    if (url.includes('c=WEB')) score += 1;
    if (score > bestScore) {
      bestScore = score;
      bestUrl = url;
    }
  }
  return bestUrl;
}

function scoreTimedtextUrl(url) {
  if (!url) return 0;
  let score = 0;
  // Preference is given to signed URLs
  if (url.includes('signature=')) score += 10;
  if (url.includes('sig=')) score += 9;
  if (url.includes('lsig=')) score += 8;
  // We avoid fmt=json3 because it causes an empty response
  if (url.includes('fmt=json3')) score -= 5;
  if (url.includes('pot=')) score += 4;
  if (url.includes('xorb=') || url.includes('xovt=') || url.includes('xobt=')) score += 1;
  if (url.includes('c=WEB')) score += 1;
  return score;
}

function isBetterTimedtextUrl(candidate, current) {
  if (!candidate) return false;
  if (!current) return true;
  return scoreTimedtextUrl(candidate) > scoreTimedtextUrl(current);
}

function isCaptionTrackMatch(track, code) {
  if (!track) return false;
  const normalizedCode = normalizeLang(code);
  if (!normalizedCode) return false;
  const langCode = normalizeLang(track.languageCode);
  if (langCode === normalizedCode) return true;
  const vssId = normalizeLang(track.vssId);
  if (vssId && (vssId.includes(`.${normalizedCode}`) || vssId.includes(`a.${normalizedCode}`))) {
    return true;
  }
  const label = getCaptionTrackLabel(track).toLowerCase();
  if (label && label.includes(normalizedCode)) return true;
  return false;
}

function findCaptionTrack(captionTracks, preferredCodes) {
  if (!Array.isArray(captionTracks) || captionTracks.length === 0) return null;
  if (!Array.isArray(preferredCodes) || preferredCodes.length === 0) return null;
  for (const code of preferredCodes) {
    const match = captionTracks.find((track) => isCaptionTrackMatch(track, code));
    if (match) return match;
  }
  return null;
}

async function getSubtitlesFromCaptionTrack(videoId, track) {
  if (!track?.baseUrl) return [];
  // Skip if timedtext is blocked to avoid 429 errors
  if (isTimedtextBlocked()) {
    if (window.__kcfsTimedtextDebug) {
      // console.log('Caption track fetch skipped - timedtext blocked');
    }
    return [];
  }
  const captionUrl = track.baseUrl;
  // Try via page context first (has cookies/credentials)
  const result = await fetchTimedtextViaPage(captionUrl);
  if (result.subtitles.length > 0) {
    return result.subtitles;
  }
  if (result.blocked) {
    return [];
  }
  // Only fallback if page fetch didn't attempt or wasn't from cache
  if (!result.attempted || (!result.fromCache && !isTimedtextBlocked())) {
    try {
      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Referer': `https://www.youtube.com/watch?v=${videoId}`
      };
      const response = await fetch(captionUrl, { headers, credentials: 'include' });
      if (response.status === 429) {
        markTimedtextBlocked();
        return [];
      }
      if (!response.ok) return [];
      const rawText = await response.text();
      if (isGoogleBlockPage(rawText)) {
        markTimedtextBlocked();
        return [];
      }
      return parseTimedtextResponse(rawText);
    } catch (error) {
      console.warn('Caption track fetch failed:', error);
      return [];
    }
  }
  return [];
}

async function fetchTimedtextViaPage(url, timeoutMs = 4000) {
  const result = await requestTimedtextFetch(url, timeoutMs);
  if (!result) return { subtitles: [], attempted: false };

  // Handling the listener blocking situation
  if (result.blocked) {
    if (result.blockedUntil > timedtextBlockedUntil) {
      timedtextBlockedUntil = result.blockedUntil;
    }
    return { subtitles: [], attempted: true, blocked: true, blockedUntil: result.blockedUntil };
  }

  if (result.status === 429 || isGoogleBlockPage(result.text)) {
    markTimedtextBlocked();
    return { subtitles: [], attempted: true, blocked: true };
  }

  // Reset backoff on success
  if (result.ok && backoffIndex > 0) {
    backoffIndex = Math.max(0, backoffIndex - 1);
  }

  if (result.text && window.__kcfsTimedtextDebug) {
    // console.log('Timedtext response text (first 200 chars):', result.text.substring(0, 200));
  }
  if (!result.text) return { subtitles: [], attempted: true, status: result.status };
  return {
    subtitles: parseTimedtextResponse(result.text),
    attempted: true,
    fromCache: result.fromCache,
    status: result.status,
  };
}

async function fetchTimedtextByUrl(url) {
  if (!url || !isValidTimedtextUrl(url)) {
    // console.log('[KCFS] Skipping fetch - invalid URL (no signature)');
    return [];
  }

  // Remove fmt=json3 if found because it causes an empty response
  let cleanUrl = url;
  if (url.includes('fmt=json3')) {
    cleanUrl = removeQueryParams(url, ['fmt']);
    if (window.__kcfsTimedtextDebug) {
      // console.log('[KCFS] Removed fmt=json3 from URL');
    }
  }

  try {
    const response = await fetch(cleanUrl, { credentials: 'include' });
    if (response.status === 429) {
      markTimedtextBlocked();
      return [];
    }
    if (!response.ok) {
      // console.log('[KCFS] Timedtext fetch failed with status:', response.status);
      return [];
    }
    const rawText = await response.text();
    if (isGoogleBlockPage(rawText)) {
      markTimedtextBlocked();
      return [];
    }
    if (!isValidTimedtextResponse(rawText)) {
      // console.log('[KCFS] Invalid/empty timedtext response, length:', rawText?.length);
      return [];
    }
    if (rawText && window.__kcfsTimedtextDebug) {
      // console.log('[KCFS] Timedtext response (first 200 chars):', rawText.substring(0, 200));
    }
    return parseTimedtextResponse(rawText);
  } catch (error) {
    console.warn('[KCFS] Timedtext fetch failed:', error);
  }
  return [];
}

async function getTimedtextSubtitles(videoId, targetLang, timeoutMs = 3000, captionTracks = null) {
  if (isTimedtextBlocked()) {
    // console.log('[KCFS] Timedtext blocked, skipping');
    return { subtitles: [], isTranslated: false, sourceLang: null };
  }

  const urlInfo = await requestTimedtextUrl(videoId, timeoutMs);
  let url = urlInfo?.url || '';
  let rawUrl = urlInfo?.rawUrl || '';
  const cachedText = urlInfo?.cachedText || null;

  // If we have cached text from YouTube's original request, use it directly
  if (cachedText) {
    const subtitles = parseTimedtextResponse(cachedText);
    if (subtitles.length > 0) {
      const existingTlang = normalizeLang(getTimedtextParam(url, 'tlang'));
      const sourceLang = normalizeLang(getTimedtextParam(rawUrl || url, 'lang'));
      const desiredLang = normalizeLang(targetLang);
      // If tlang matches desired language, subtitles are already translated
      const isTranslated = !!(existingTlang && desiredLang && existingTlang === desiredLang);
      if (window.__kcfsTimedtextDebug) {
        // console.log('[KCFS] Using cached timedtext response, isTranslated:', isTranslated);
      }
      return { subtitles, isTranslated, sourceLang };
    }
  }

  // Verify that the returned URL is valid
  if (url && !isValidTimedtextUrl(url)) {
    // console.log('[KCFS] Invalid timedtext URL (no signature):', url.substring(0, 100));
    url = '';
    rawUrl = '';
  }

  const rawLangHint = normalizeLang(getTimedtextParam(rawUrl || url, 'lang'));
  if (Array.isArray(captionTracks) && captionTracks.length > 0) {
    const matchingTracks = rawLangHint
      ? captionTracks.filter((track) => isCaptionTrackMatch(track, rawLangHint))
      : [];
    const bestTrackUrl = selectBestTimedtextUrlFromTracks(matchingTracks.length ? matchingTracks : captionTracks);
    if (window.__kcfsTimedtextDebug) {
      // console.log('[KCFS] Timedtext track candidate:', bestTrackUrl ? bestTrackUrl.substring(0, 150) : 'none');
    }
    if (!url && bestTrackUrl) {
      url = bestTrackUrl;
      rawUrl = bestTrackUrl;
    } else if (bestTrackUrl && isBetterTimedtextUrl(bestTrackUrl, rawUrl || url)) {
      const bestVideoId = extractVideoIdFromTimedtextUrl(bestTrackUrl);
      if (!videoId || !bestVideoId || bestVideoId === videoId) {
        url = bestTrackUrl;
        rawUrl = bestTrackUrl;
        timedtextState = {
          url: bestTrackUrl,
          rawUrl: bestTrackUrl,
          videoId: bestVideoId || videoId || '',
          ts: Date.now()
        };
        if (window.__kcfsTimedtextDebug) {
          // console.log('[KCFS] Timedtext track URL selected:', bestTrackUrl.substring(0, 150));
        }
      }
    }
  }

  // If we don't have a valid URL, we don't try
  if (!url || !isValidTimedtextUrl(url)) {
    // console.log('[KCFS] No valid signed timedtext URL available');
    return { subtitles: [], isTranslated: false, sourceLang: null };
  }
  const urlVideoId = extractVideoIdFromTimedtextUrl(rawUrl || url);
  if (videoId && urlVideoId && urlVideoId !== videoId) {
    return { subtitles: [], isTranslated: false };
  }

  const existingTlang = normalizeLang(getTimedtextParam(url, 'tlang'));
  const sourceLang = normalizeLang(getTimedtextParam(rawUrl || url, 'lang'));
  const desiredLang = normalizeLang(targetLang);
  const originalUrl = removeQueryParams(rawUrl || url, ['tlang']);
  const helpers = globalThis.KurdishYoutubeCaptions;
  const allowYoutubeMt = helpers?.shouldRequestYoutubeMachineTranslation?.() === true;

  if (sourceLang && desiredLang && sourceLang === desiredLang) {
    let result = await fetchTimedtextViaPage(originalUrl);
    if (result.subtitles.length > 0) {
      return { subtitles: result.subtitles, isTranslated: true, sourceLang };
    }
    if (!result.blocked && !result.fromCache && !isTimedtextBlocked()) {
      const fallback = await fetchTimedtextByUrl(originalUrl);
      if (fallback.length > 0) {
        return { subtitles: fallback, isTranslated: true, sourceLang };
      }
    }
  }

  if (allowYoutubeMt && existingTlang && desiredLang && existingTlang === desiredLang) {
    let result = await fetchTimedtextViaPage(url);
    if (result.subtitles.length > 0) {
      return { subtitles: result.subtitles, isTranslated: true, sourceLang };
    }
  }

  if (allowYoutubeMt) {
    const tlangCandidates = [];
    if (desiredLang && desiredLang !== 'auto') {
      tlangCandidates.push(desiredLang);
    } else if (existingTlang) {
      tlangCandidates.push(existingTlang);
    }

    const tried = new Set();
    for (const lang of tlangCandidates) {
      const normalized = normalizeLang(lang);
      if (!normalized || tried.has(normalized)) continue;
      tried.add(normalized);
      const translatedUrl = buildTlangUrl(rawUrl || url, normalized);
      let result = await fetchTimedtextViaPage(translatedUrl);
      if (result.subtitles.length > 0) {
        return { subtitles: result.subtitles, isTranslated: true, sourceLang };
      }
      if (result.blocked || result.status === 429) {
        break;
      }
    }
  }

  let result = await fetchTimedtextViaPage(originalUrl);
  if (result.subtitles.length > 0) {
    return { subtitles: result.subtitles, isTranslated: false, sourceLang };
  }
  if (!result.blocked && !result.fromCache && !isTimedtextBlocked()) {
    const fallback = await fetchTimedtextByUrl(originalUrl);
    return { subtitles: fallback, isTranslated: false, sourceLang };
  }
  return { subtitles: [], isTranslated: false, sourceLang };
}

async function ensureYouTubeTranscriptApi() {
  if (globalThis.YouTubeTranscriptApiJS?.YouTubeTranscriptApi) {
    return globalThis.YouTubeTranscriptApiJS;
  }
  if (!youTubeTranscriptApiPromise) {
    const url = chrome.runtime.getURL('src/caption/yt_caption.js');
    youTubeTranscriptApiPromise = import(url).catch((error) => {
      console.warn('Failed to load YouTubeTranscriptApiJS:', error);
      return null;
    });
  }
  await youTubeTranscriptApiPromise;
  return globalThis.YouTubeTranscriptApiJS || null;
}

async function getYouTubeTranscriptApiSubtitles(videoId, targetLang) {
  const api = await ensureYouTubeTranscriptApi();
  if (!api?.YouTubeTranscriptApi) {
    throw new Error('YouTube transcript API not available');
  }

  const preferredLangs = [];
  const helpers = globalThis.KurdishYoutubeCaptions;
  const allowYoutubeMt = helpers?.shouldRequestYoutubeMachineTranslation?.() === true;
  const normalizedTarget = normalizeLang(targetLang);
  if (allowYoutubeMt && normalizedTarget && normalizedTarget !== 'auto') {
    preferredLangs.push(normalizedTarget);
  }
  const sourceLang = normalizeLang(settings.Fromlanguagevalue);
  if (sourceLang && sourceLang !== 'auto' && !preferredLangs.includes(sourceLang)) {
    preferredLangs.push(sourceLang);
  }
  ['en', 'en-US', 'en-GB'].forEach((lang) => {
    if (!preferredLangs.includes(lang)) preferredLangs.push(lang);
  });

  const client = new api.YouTubeTranscriptApi();
  const transcriptList = await client.list(videoId);
  let transcript = null;

  try {
    transcript = transcriptList.findTranscript(preferredLangs);
  } catch (error) {
    const iterator = transcriptList[Symbol.iterator]();
    const first = iterator.next();
    if (!first.done) {
      transcript = first.value;
    }
  }

  if (!transcript) {
    return [];
  }

  if (
    allowYoutubeMt &&
    normalizedTarget &&
    normalizedTarget !== 'auto' &&
    transcript.languageCode !== normalizedTarget &&
    transcript.isTranslatable
  ) {
    try {
      transcript = transcript.translate(normalizedTarget);
    } catch (error) {
      console.warn('Transcript translation failed:', error);
    }
  }

  const fetched = await transcript.fetch({ preserveFormatting: false });
  const snippets = fetched?.snippets || fetched || [];
  return snippets.map((snippet) => ({
    start: snippet.start || 0,
    end: (snippet.start || 0) + (snippet.duration || 0),
    text: snippet.text || ''
  })).filter((item) => item.text.trim());
}

function getYouTubeCaptionTracksFromWindow() {
  try {
    const playerResponse = window?.ytInitialPlayerResponse
      || window?.ytplayer?.config?.args?.raw_player_response;
    const tracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    return Array.isArray(tracks) && tracks.length ? tracks : null;
  } catch {
    return null;
  }
}

async function getSubtitlesFromCaptionTracks(videoId, captionTracks, lang = 'en') {
  if (!Array.isArray(captionTracks) || captionTracks.length === 0) return [];
  const playerData = {
    captions: {
      playerCaptionsTracklistRenderer: { captionTracks }
    }
  };
  return getSubtitlesFromCaptions(videoId, playerData, lang);
}

function requestYouTubeCaptionTracksFromPage(timeoutMs = 1500) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', listener);
      clearTimeout(timer);
      resolve(payload || null);
    };
    const listener = (event) => {
      if (event.source !== window) return;
      if (!event.data || event.data.type !== 'FROM_PAGE_SCRIPT') return;
      const payload = event.data.payload || {};
      if (payload.captionTracks || payload.videoID) {
        finish(payload);
      }
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    window.addEventListener('message', listener);
    injectScriptForFM();
  });
}


class Subtitle {
  constructor(start, dur, text) {
    this.start = start;
    this.dur = dur;
    this.text = text;
  }
}

class VideoDetails {
  constructor(title, description, subtitles) {
    this.title = title;
    this.description = description;
    this.subtitles = subtitles;
  }
}

function generateVisitorData() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let result = '';
  for (let i = 0; i < 11; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

function getSessionData() {
  const visitorData = generateVisitorData();
  return {
    context: {
      client: {
        hl: 'en',
        gl: 'US',
        clientName: 'WEB',
        clientVersion: WEB_CLIENT_VERSION,
        visitorData: visitorData,
      },
      user: { enableSafetyMode: false },
      request: { useSsl: true },
    },
    visitorData: visitorData,
  };
}

async function fetchInnertube(endpoint, data) {
  throw new Error(`InnerTube ${endpoint} disabled (isolated-world HTTP 400)`);
}

async function getVideoInfo(videoId) {
  throw new Error('getVideoInfo disabled (isolated-world HTTP 400)');
}

function extractTextFromRuns(runs) {
  if (!runs) return "";
  return runs.map(run => run.text || '').join('');
}

// In The XML There is HTML & XML Something like entities 
// So function decodes the common named entities back into their original characters
function decodeHtmlEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code));
}


function extractSubtitlesFromXml(xmlText) {
  const subtitles = [];
  const regex = /<text start="([\d.]+)" dur="([\d.]+)">(.*?)<\/text>/gs;
  let match;
  while ((match = regex.exec(xmlText)) !== null) {
    let [_, start, dur, htmlText] = match;
    let text = decodeHtmlEntities(htmlText.replace(/<[^>]+>/g, ''));
    if (text.trim()) {
      const startNum = parseFloat(start);
      const durNum = parseFloat(dur);
      const end = (startNum + durNum); // toFixed(3) not use full  
      subtitles.push({
        start: startNum,
        end: end,
        text: text
      });
    }
  }
  return subtitles;
}

async function getSubtitlesFromCaptions(videoId, playerData, lang = 'en') {
  const captionTracks = playerData?.captions?.playerCaptionsTracklistRenderer?.captionTracks || []; // It Is Just orginal captionTracks Provided by Video owner OR Youtube ...YouTube also has automatic translation but it is not very good for Kurdish I think 
  if (!captionTracks.length) {
    console.warn("No caption tracks found in player data");
    setSubtitleStatusReason('noCaptions');
    return [];
  }

  const helpers = globalThis.KurdishYoutubeCaptions;
  const subtitleTrack = helpers?.pickSourceCaptionTrack
    ? helpers.pickSourceCaptionTrack(captionTracks, [lang, 'en'])
    : (captionTracks.find(track => {
      const vssId = track.vssId || '';
      return vssId.includes(`.${lang}`) || vssId.includes(`a.${lang}`);
    }) || captionTracks[0]);

  if (!subtitleTrack?.baseUrl) {
    return [];
  }

  let captionUrl = helpers?.stripTlang
    ? helpers.stripTlang(subtitleTrack.baseUrl)
    : removeQueryParams(subtitleTrack.baseUrl, ['tlang']);
  if (!captionUrl.includes('fmt=')) {
    captionUrl += (captionUrl.includes('?') ? '&' : '?') + 'fmt=json3';
  }

  const viaPage = await fetchTimedtextViaPage(captionUrl);
  if (viaPage.subtitles && viaPage.subtitles.length > 0) {
    return viaPage.subtitles;
  }
  if (viaPage.status === 429 || viaPage.blocked) {
    markTimedtextBlocked(viaPage.blockedUntil);
    throw new Error('Failed to fetch captions: 429');
  }

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    'Referer': `https://www.youtube.com/watch?v=${videoId}`,
  };

  const response = await fetch(captionUrl, { headers, credentials: 'include' });
  if (response.status === 429) {
    markTimedtextBlocked();
    throw new Error('Failed to fetch captions: 429');
  }
  if (!response.ok) throw new Error(`Failed to fetch captions: ${response.status}`);
  const rawText = await response.text();
  const trimmed = rawText.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const od = getCaptionODFetcher();
      if (od?.parseCaptionData) {
        const parsed = od.parseCaptionData(rawText, od.detectFormat?.(rawText) || 'json');
        if (parsed && parsed.length) return parsed;
      }
    } catch { }
  }
  if (trimmed.startsWith('WEBVTT')) {
    return PsTTV(rawText);
  }
  if (!trimmed.includes('<text')) {
    return [];
  }
  return extractSubtitlesFromXml(rawText);
}

async function getTranscriptFromEngagementPanel(videoId, nextData) {
  // Isolated-world InnerTube get_transcript POSTs return HTTP 400; do not call the network.
  return [];
}

/// ///

function findSubtitleIndexByTime(list, time, hintIndex) {
  if (!Array.isArray(list) || list.length === 0) return -1;
  if (Number.isInteger(hintIndex) && hintIndex >= 0 && hintIndex < list.length) {
    let i = hintIndex;
    let item = list[i];
    if (item && time >= item.start && time <= item.end) return i;
    if (item && time > item.end) {
      while (i + 1 < list.length) {
        const next = list[i + 1];
        if (time < next.start) break;
        i += 1;
        if (time <= next.end) return i;
      }
    } else if (item && time < item.start) {
      while (i - 1 >= 0) {
        const prev = list[i - 1];
        if (time > prev.end) break;
        i -= 1;
        if (time >= prev.start) return i;
      }
    }
  }

  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const item = list[mid];
    if (!item) return -1;
    if (time < item.start) {
      hi = mid - 1;
    } else if (time > item.end) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }
  return -1;
}

async function getDynamicYouTubeSubtitles(videoID, lang = 'en', captionTracks = null) {
  // Page-sourced caption tracks only. Do not POST youtubei/v1/player with a stale
  // ANDROID/WEB InnerTube context (HTTP 400) or cascade after rate limits.
  if (Array.isArray(captionTracks) && captionTracks.length > 0) {
    try {
      return await getSubtitlesFromCaptionTracks(videoID, captionTracks, lang);
    } catch (e) {
      console.warn(`Caption tracks fetch failed: ${e}`);
      const msg = String(e || '').toLowerCase();
      if (msg.includes('429') || msg.includes('ipblocked') || msg.includes('too many requests')) {
        setSubtitleStatusReason('rateLimited');
        markTimedtextBlocked();
      } else {
        setSubtitleStatusReason('network');
      }
      return [];
    }
  }
  setSubtitleStatusReason('noCaptions');
  return [];
}


// My First Test & Example usage of getSubtitles
// (async () => {
//   const videoId = 'V9PVRfjEBTI';
//   try {
//     const subtitles = await getSubtitles(videoId, 'en');
//     // console.log("--- Subtitles ---");
//     subtitles.forEach(sub => {
//       // console.log(`${sub.start}s - ${parseFloat(sub.end)}s: ${sub.text}`);
//     });
//   } catch (e) {
//     console.error("Error ", e);
//   }
// })();




async function getFrontendMastersContext() {
  return new Promise(resolve => {
    const listener = event => {
      if (event.source === window && event.data.type === 'FROM_PAGE_SCRIPT') {
        const { courseSlug, pathname } = event.data.payload || {};
        if (courseSlug && pathname) {
          window.removeEventListener('message', listener);
          resolve({ courseSlug, pathname });
        }
      }
    };
    window.addEventListener('message', listener);
    injectScriptForFM(); //  Calling injectScript
  });
}
/// FrontendMasters ///

/// YouTube ///
async function getYouTubeSubtitles(videoID, targetLang, pathname) {
  if (videoID) {
    const inlineTracks = getYouTubeCaptionTracksFromWindow();
    if (inlineTracks) {
      const inlineResult = await getDynamicYouTubeSubtitles(videoID, targetLang, inlineTracks);
      if (inlineResult && inlineResult.length > 0) return inlineResult;
    }
    const injected = await requestYouTubeCaptionTracksFromPage();
    if (injected?.captionTracks) {
      const injectedResult = await getDynamicYouTubeSubtitles(
        videoID,
        targetLang,
        injected.captionTracks
      );
      if (injectedResult && injectedResult.length > 0) return injectedResult;
    }
    // No page tracks — do not POST InnerTube with stale ANDROID/WEB context.
    return [];
  }
  return new Promise(resolve => {
    const listener = event => {
      if (event.source === window && event.data.type === 'FROM_PAGE_SCRIPT') {
        window.removeEventListener('message', listener);
        const { videoID: injectedId, captionTracks } = event.data.payload || {};
        if (injectedId) {
          resolve(getDynamicYouTubeSubtitles(injectedId, targetLang, captionTracks));
        }
      }
    };
    window.addEventListener('message', listener);
    injectScriptForFM(); //  Calling injectScript & Ya injectScriptForFM It is not for just FrondEnd Masters It is like Hybrid 
  });
}

/// YouTube ///


// Udemy //
async function getUdemySubtitles(courseid, lectureid) {
  //https://www.udemy.com/api-2.0/assets/22563452/?fields[asset]=@min,status,delayed_asset_message,processing_errors,time_estimation,media_license_token,media_sources,thumbnail_url,captions,thumbnail_sprite,created&fields[caption]=@default,is_translation
  // https://www.udemy.com/api-2.0/users/me/subscribed-courses/6435225/lectures/48690463/?fields[lecture]=asset,description,download_url,is_free,last_watched_second&fields[asset]=asset_type,length,media_license_token,course_is_drmed,media_sources,captions,thumbnail_sprite,slides,slide_urls,download_urls,external_url&q=0.12050425496469797
  let url;
  if (courseid && lectureid) {
    const query = Math.random(); // Idk random num
    url = `https://www.udemy.com/api-2.0/users/me/subscribed-courses/${courseid}/lectures/${lectureid}/?fields[lecture]=asset,description,download_url,is_free,last_watched_second&fields[asset]=asset_type,length,media_license_token,course_is_drmed,media_sources,captions,thumbnail_sprite,slides,slide_urls,download_urls,external_url&q=${query}`;
  } else if (courseid) {
    url = `https://www.udemy.com/api-2.0/assets/${courseid}/?fields[asset]=@min,status,delayed_asset_message,processing_errors,time_estimation,media_license_token,media_sources,thumbnail_url,captions,thumbnail_sprite,created&fields[caption]=@default,is_translation`;
  };

  try {
    const response = await fetch(url, {
      method: "GET",
      credentials: "include", // It Won't Work With Out Token & Cookes 
      headers: {
        "Accept": "application/json, text/plain, */*",
        "X-Requested-With": "XMLHttpRequest"
      }
    });


    if (!response.ok) throw new Error(`Status Error ${response.status}`);

    const data = await response.json();
    const captions = data?.asset?.captions || data?.captions

    if (!captions || captions.length === 0) {
      throw new Error("Caption content is empty or invalid");
    }

    const english = captions.find(caption => caption.locale_id === "en_US")
    const vttUrl = english.url || captions[0].url;

    return vttUrl;
  } catch (e) {
    console.error("Error ", e);
    return null;
  }

}

function getCurrentTitle() {
  const currentPreviewBtn = document.querySelector('button[class*="current-preview-row"]');
  const titleElementb = currentPreviewBtn?.querySelector('div.ud-heading-sm');
  return titleElementb?.textContent?.trim() || null;
}

async function decodeParse(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  const targetElement = doc.querySelector('[data-module-args]');
  if (!targetElement) throw new Error("data-module-args doesn't exist");
  const htmlData = targetElement.getAttribute('data-module-args');
  return JSON.parse(decodeHtmlEntities(htmlData));
}


async function getUdemyPreview(courseId, previewVideoId) {
  const url = `https://www.udemy.com/course/${courseId}/preview/?startPreviewId=${previewVideoId}&uiRegion=introductionAsset&display_type=popup`;
  const response = await fetch(url, {
    method: "GET",
    credentials: "include",
    headers: {
      "Accept": "application/json, text/plain, */*",
      "X-Requested-With": "XMLHttpRequest"
    }
  });
  const text = await response.text();
  return decodeParse(text);
}
// Udemy //

/// Call & Show ///
async function startTranslation(subtitles) {
  // console.log('[KCFS] startTranslation called with', subtitles?.length, 'subtitles, translated:', subtitlesAreTranslated);

  // Log first and last caption for debugging
  if (subtitles && subtitles.length > 0) {
    // console.log('[KCFS] First caption:', subtitles[0]);
    // console.log('[KCFS] Last caption:', subtitles[subtitles.length - 1]);
  }

  if (subtitleIntervalId !== null) {
    clearInterval(subtitleIntervalId); // Just in case
  }

  const sessionId = ++subtitleRenderSessionId;
  const boundYouTubeVideoId = window.location.hostname.includes('youtube.com') ? getYouTubeVideoId() : null;
  let lastText = null;
  let lastTime = 0;
  let lastIndex = -1;
  const hoverVideo = (!getWatchPageVideoId() && hoverVideoElement && hoverVideoElement.isConnected) ? hoverVideoElement : null;
  let video = hoverVideo || ((activeVideo && activeVideo.isConnected) ? activeVideo : document.querySelector("video")); // Sometimes the videos in the pages doesn't load too slow because of internet or thier server
  while (!video) {
    await new Promise(resolve => setTimeout(resolve, 100)); // Waite 100ms
    video = document.querySelector("video");
  }

  if (!video) {
    console.warn('[KCFS] No video element found');
    return;
  }
  if (typeof findSubtitleIndexByTime !== 'function') {
    console.error('[KCFS] findSubtitleIndexByTime missing; refusing to start subtitle interval');
    return;
  }
  activeVideo = video;
  console.log('[KCFS] Video found, starting subtitle interval');

  if (!subtitlesAreTranslated) {
    prefetchTranslations(subtitles, 0);
  }

  subtitleIntervalId = setInterval(() => {
    if (sessionId !== subtitleRenderSessionId) {
      if (subtitleIntervalId) {
        clearInterval(subtitleIntervalId);
        subtitleIntervalId = null;
      }
      return;
    }
    if (window.location.hostname.includes('youtube.com') && boundYouTubeVideoId) {
      const currentYouTubeVideoId = getYouTubeVideoId();
      if (currentYouTubeVideoId && currentYouTubeVideoId !== boundYouTubeVideoId) {
        if (subtitleIntervalId) {
          clearInterval(subtitleIntervalId);
          subtitleIntervalId = null;
        }
        return;
      }
    }
    const currentTime = video.currentTime;
    const searchTime = (!getWatchPageVideoId() ? currentTime + HOVER_SUBTITLE_LEAD_SECONDS : currentTime);
    let current = null;
    let currentIndex = findSubtitleIndexByTime(subtitles, searchTime, lastIndex);

    // Debug logging every 5 seconds
    if (Math.floor(currentTime) % 5 === 0) {
      // console.log(`[KCFS] Interval tick - time: ${currentTime.toFixed(2)}, index: ${currentIndex}, total: ${subtitles.length}`);
    }

    if (currentIndex >= 0) {
      current = subtitles[currentIndex];
    }
    if (lastTime && Math.abs(currentTime - lastTime) > 1.5) {
      clearTranslationState();
      lastText = null;
    }
    if (lastIndex >= 0 && currentIndex >= 0 && Math.abs(currentIndex - lastIndex) > TRANSLATION_LOOKAHEAD) {
      clearTranslationState();
      lastText = null;
    }
    lastTime = currentTime;
    lastIndex = currentIndex;
    if (current && current.text !== lastText) {
      lastText = current.text;
      // console.log('[KCFS] Showing subtitle:', current.text?.substring(0, 50));
      if (subtitlesAreTranslated) {
        showSubtitle(current.text);
      } else {
        prefetchTranslations(subtitles, currentIndex);
        translateAndShow(current);
      }
    }
  }, SUBTITLE_TICK_MS);
  // console.log('[KCFS] Subtitle interval started with ID:', subtitleIntervalId);
}


function Run() {
  chrome.storage.local.get(['translationEnabled', 'Tolanguagevalue', 'PAG_API_KEY', 'FONT_SIZE', 'privacyConsent'], (result) => {
    // Nothing is translated or sent until the privacy policy is accepted in the popup.
    settings.translationEnabled = !!result?.privacyConsent && result.translationEnabled !== false;
    settings.Tolanguagevalue = result?.Tolanguagevalue || 'ckb';
    settings.PAG_API_KEY = result?.PAG_API_KEY || null;
    settings.FONT_SIZE = normalizeFontSize(result?.FONT_SIZE);

    // Hide original YouTube subtitles if subtitles are enabled
    if (settings.translationEnabled) {
      setNativeYouTubeCaptionsHidden(true);
      // We don't need to press the CC button - Player API works directly
      // reloadSubtitles(); // Disabled - We use the Player API
    }
    if (window.location.hostname.includes('youtube.com')) {
      // Acquisition stays source-only; never rewrite timedtext with tlang=ckb.
      setTimedtextForcedLanguage('');
    }

    observeYouTubeCaptions();
    initHoverPreviewSupport();
    main();
  });
}
// Consent given while this page is already open.
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area !== 'local' || !changes.privacyConsent?.newValue) return;
  // Run() already set the page up; only turn translation on and load captions.
  chrome.storage.local.get(['translationEnabled'], (result) => {
    settings.translationEnabled = result?.translationEnabled !== false;
    reloadSubtitles();
  });
});
/// Call & Show ///


// LinkedIn Learning courses are paid content, so their captions are never sent
// to the Kurdish Subtitles server: they are translated and cached locally only.
function buildLinkedInCacheId(assetUrn) {
  return assetUrn ? `linkedin:${assetUrn}` : '';
}

function isLinkedInCaptionsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'www.linkedin.com';
  } catch {
    return false;
  }
}

// Fallback for players that expose a text track instead of a caption URL.
function readLinkedInTextTrack(video) {
  const tracks = Array.from(video.textTracks || [])
    .filter((track) => track.kind === 'captions' || track.kind === 'subtitles');
  const track = tracks.find((item) => String(item.language).startsWith('en')) || tracks[0];
  if (!track) return undefined;
  if (track.mode === 'disabled') track.mode = 'hidden'; // cues load only when enabled
  const cues = Array.from(track.cues || []).map((cue) => ({
    start: cue.startTime,
    end: cue.endTime,
    text: cue.text.replace(/\s+/g, ' ').trim()
  }));
  return cues.length ? cues : undefined;
}

// The signed-in player has no caption URL and no video text track. Its whole
// caption track is asked from linkedin_cues.js; until that answers, each line is
// translated as the player draws it.
let linkedInCue = '';
let linkedInCuesKey = '';
let linkedInCheckedAt = 0;

function readLinkedInPlayerCues() {
  const element = document.querySelector('.video-js');
  if (!element) return undefined;
  element.removeAttribute('data-kcfs-cues');
  document.dispatchEvent(new CustomEvent('kcfs:linkedin-cues')); // answered before this returns
  const cues = JSON.parse(element.getAttribute('data-kcfs-cues') || '[]')
    .map(([start, end, text]) => ({ start, end, text: normalizeSubtitleText(text) }));
  return cues.length ? cues : undefined;
}

function getLinkedInCuesKey(cues) {
  return cues ? `${cues.length}|${cues[0].text}|${cues[cues.length - 1].text}` : '';
}

// The track arrives after the player, and changes with the lesson.
function refreshLinkedInCues() {
  const video = document.querySelector('video');
  if (!video || video.dataset.captionsUrl || video.textTracks.length) return;
  if (!settings.translationEnabled || mainInFlight || Date.now() - linkedInCheckedAt < 500) return;
  linkedInCheckedAt = Date.now();
  const cues = readLinkedInPlayerCues();
  if (cues && getLinkedInCuesKey(cues) !== linkedInCuesKey) main();
}

async function syncLinkedInLiveCaption() {
  const video = document.querySelector('video');
  const display = video?.closest('.video-js')?.querySelector('.vjs-text-track-display');
  if (!display || video.dataset.captionsUrl || video.textTracks.length) return;
  if (!settings.translationEnabled) {
    linkedInCue = '';
    display.style.opacity = '';
    return;
  }
  if (linkedInCuesKey && subtitles?.length) {
    // The whole track is being shown; hide the player's own line while it is.
    display.style.opacity = document.getElementById('ckb-subtitle')?.textContent ? '0' : '';
    return;
  }

  const lines = Array.from(display.querySelectorAll('.vjs-text-track-cue'), (cue) => cue.textContent);
  const text = normalizeSubtitleText(lines.join(' '));
  if (text === linkedInCue) return;
  linkedInCue = text;
  if (!text) {
    showSubtitle('');
    return;
  }

  const translated = getCachedTranslation(text) || await enqueueTranslation(text);
  if (text !== linkedInCue) return;
  // The original line stays visible if it could not be translated.
  display.style.opacity = translated ? '0' : '';
  showSubtitle(translated || '');
}

// Returns undefined while the lesson player or its captions are not there yet.
async function fetchLinkedInSubtitles() {
  const video = document.querySelector('video[data-captions-url]') || document.querySelector('video');
  if (!video) return undefined;

  const captionsUrl = video.dataset.captionsUrl;
  if (!captionsUrl || !isLinkedInCaptionsUrl(captionsUrl)) {
    const playerCues = readLinkedInPlayerCues();
    linkedInCuesKey = getLinkedInCuesKey(playerCues);
    if (playerCues) {
      subtitlesAreTranslated = false;
      setSubtitleStatusReason(null);
      await ensurePersistentTranslationCache(buildLinkedInCacheId(window.location.pathname));
      return playerCues;
    }
    const cues = readLinkedInTextTrack(video);
    if (cues) subtitlesAreTranslated = false;
    return cues;
  }

  // The id comes from the same element as the captions, so lessons cannot mix.
  const cacheId = buildLinkedInCacheId(video.dataset.digitalmediaAssetUrn);
  if (cacheId) {
    await ensurePersistentTranslationCache(cacheId);
    const cached = await getSubtitleCache(cacheId, settings.Tolanguagevalue);
    if (cached && Array.isArray(cached.subtitles) && cached.subtitles.length > 0) {
      subtitlesAreTranslated = !!cached.isTranslated;
      setSubtitleStatusReason(null);
      return cached.subtitles;
    }
  }

  const subs = await GetpsVTT(captionsUrl);
  subtitlesAreTranslated = false;
  if (subs.length > 0) {
    setSubtitleStatusReason(null);
    if (cacheId) queueSubtitleCacheSave(cacheId, settings.Tolanguagevalue, subs, false);
  }
  return subs;
}

async function fetchSubtitlesForHost(hostname) {
  let fetched = null;

  //Switching by Domain name
  if (hostname.includes('frontendmasters.com')) {
    // console.log("Frontend Masters");
    let vttUrl;
    const previewVideo = document.querySelector('.PromoPlayer video[data-fmp]');

    try {
      if (previewVideo && previewVideo?.dataset?.fmp) {
        const vtt = previewVideo.dataset.fmp;
        const cacheId = buildFrontendMastersCacheId(null, null, vtt);
        if (cacheId) {
          await ensurePersistentTranslationCache(cacheId);
          const cached = await getSubtitleCache(cacheId, settings.Tolanguagevalue);
          if (cached && Array.isArray(cached.subtitles) && cached.subtitles.length > 0) {
            subtitlesAreTranslated = !!cached.isTranslated;
            setSubtitleStatusReason(null);
            return cached.subtitles;
          }
        }

        const laravelPreview = await applyLaravelCaptionsIfAvailable('frontendmasters', cacheId, cacheId);
        if (laravelPreview && laravelPreview.length) {
          return laravelPreview;
        }

        vttUrl = vtt + '/captions.vtt';
        fetched = await GetpsVTT(vttUrl);
        if (fetched && fetched.length > 0 && cacheId) {
          subtitlesAreTranslated = false;
          setSubtitleStatusReason(null);
          queueSubtitleCacheSave(cacheId, settings.Tolanguagevalue, fetched, subtitlesAreTranslated);
          return fetched;
        }
      } else {
        const context = await getFrontendMastersContext();
        const cacheId = buildFrontendMastersCacheId(context?.courseSlug, context?.pathname, null);
        if (cacheId) {
          await ensurePersistentTranslationCache(cacheId);
          const cached = await getSubtitleCache(cacheId, settings.Tolanguagevalue);
          if (cached && Array.isArray(cached.subtitles) && cached.subtitles.length > 0) {
            subtitlesAreTranslated = !!cached.isTranslated;
            setSubtitleStatusReason(null);
            return cached.subtitles;
          }
        }

        const laravelCourse = await applyLaravelCaptionsIfAvailable('frontendmasters', cacheId, cacheId);
        if (laravelCourse && laravelCourse.length) {
          return laravelCourse;
        }

        if (context?.courseSlug && context?.pathname) {
          vttUrl = await getDynamicVttUrl(context.courseSlug, context.pathname);
        }
        if (vttUrl) {
          fetched = await GetpsVTT(vttUrl);
        }
        if (fetched && fetched.length > 0 && cacheId) {
          subtitlesAreTranslated = false;
          setSubtitleStatusReason(null);
          queueSubtitleCacheSave(cacheId, settings.Tolanguagevalue, fetched, subtitlesAreTranslated);
          return fetched;
        }
      }
    } catch (error) {
      console.error("Frontend Masters error:", error);
    }
  } else if (hostname.includes('youtube.com')) {
    injectTimedtextListener();
    setNativeYouTubeCaptionsHidden(true);

    const videoID = getYouTubeVideoId();
    if (!videoID) return undefined;

    await ensurePersistentTranslationCache(videoID);
    const cached = await getSubtitleCache(videoID, settings.Tolanguagevalue);
    if (cached && Array.isArray(cached.subtitles) && cached.subtitles.length > 0) {
      subtitlesAreTranslated = !!cached.isTranslated;
      setSubtitleStatusReason(null);
      return cached.subtitles;
    }

    const laravelYoutube = await applyLaravelCaptionsIfAvailable('youtube', videoID, videoID);
    if (laravelYoutube && laravelYoutube.length) {
      return laravelYoutube;
    }

    // Acquire SOURCE captions only. Translation is server AI / client fallback — never YouTube tlang.
    try {
      const ODFetcher = getCaptionODFetcher();
      const ODResult = await ODFetcher.getCaptions({
        languageCode: 'en',
        timeout: 5000
      });

      if (ODResult.success && ODResult.captions?.length > 0) {
        console.log(`[CaptionOD] Loaded ${ODResult.captions.length} captions from: ${ODResult.source}`);
        const ensured = await ensureServerOrFallbackTranslation(
          'youtube',
          videoID,
          ODResult.captions,
          videoID,
          false,
        );
        if (ensured && ensured.length) {
          return ensured;
        }
        subtitlesAreTranslated = false;
        setSubtitleStatusReason(null);
        queueSubtitleCacheSave(videoID, settings.Tolanguagevalue, ODResult.captions, false);
        return ODResult.captions;
      }
    } catch (optError) {
      console.warn('[CaptionOD] Failed:', optError);
    }

    // Fallback attempts after OD fetch. Some may fail if signature-protected URLs are invalid.
    const preferredCodes = getPreferredCaptionLanguageCodes('en');
    const targetLang = normalizeLang(settings.Tolanguagevalue);
    let captionTracks = getYouTubeCaptionTracksFromWindow();
    if (!captionTracks) {
      const injected = await requestYouTubeCaptionTracksFromPage();
      captionTracks = injected?.captionTracks || null;
    }
    if (window.__kcfsTimedtextDebug) {
      const trackCount = Array.isArray(captionTracks) ? captionTracks.length : 0;
      const bestTrackUrl = selectBestTimedtextUrlFromTracks(captionTracks || []);
    }
    if (Array.isArray(captionTracks) && captionTracks.length > 0) {
      const helpers = globalThis.KurdishYoutubeCaptions;
      const preferredTrack = helpers?.pickSourceCaptionTrack
        ? helpers.pickSourceCaptionTrack(captionTracks, preferredCodes)
        : (preferredCodes.length > 0 ? findCaptionTrack(captionTracks, preferredCodes) : null);
      const fallbackTrack = preferredTrack || captionTracks[0];
      if (fallbackTrack) {
        const sourceUrl = helpers?.stripTlang
          ? helpers.stripTlang(fallbackTrack.baseUrl)
          : removeQueryParams(fallbackTrack.baseUrl, ['tlang']);
        const sourceResult = await fetchTimedtextViaPage(sourceUrl);
        if (sourceResult.subtitles && sourceResult.subtitles.length > 0) {
          const ensured = await ensureServerOrFallbackTranslation(
            'youtube',
            videoID,
            sourceResult.subtitles,
            videoID,
            false,
          );
          if (ensured && ensured.length) {
            return ensured;
          }
          subtitlesAreTranslated = false;
          setSubtitleStatusReason(null);
          queueSubtitleCacheSave(videoID, settings.Tolanguagevalue, sourceResult.subtitles, false);
          return sourceResult.subtitles;
        }
        if (sourceResult.status === 429 || sourceResult.blocked) {
          markTimedtextBlocked(sourceResult.blockedUntil);
        }
      }
    }

    const timedtextResult = await getTimedtextSubtitles(videoID, 'en', 1500, captionTracks);
    fetched = timedtextResult.subtitles || [];
    if (fetched && fetched.length > 0) {
      const ensured = await ensureServerOrFallbackTranslation(
        'youtube',
        videoID,
        fetched,
        videoID,
        false,
      );
      if (ensured && ensured.length) {
        return ensured;
      }
      subtitlesAreTranslated = false;
      setSubtitleStatusReason(null);
      queueSubtitleCacheSave(videoID, settings.Tolanguagevalue, fetched, false);
      return fetched;
    }

    if ((!fetched || fetched.length === 0) && !isTimedtextBlocked()) {
      const preferredLang = normalizeLang(settings.Fromlanguagevalue);
      const requestedLang = preferredLang && preferredLang !== 'auto' ? preferredLang : 'en';
      fetched = await getYouTubeSubtitles(videoID, requestedLang, window.location.pathname);
      if ((!fetched || fetched.length === 0) && requestedLang !== 'auto') {
        fetched = await getYouTubeSubtitles(videoID, 'auto', window.location.pathname);
      }
      if (fetched && fetched.length > 0) {
        const ensured = await ensureServerOrFallbackTranslation(
          'youtube',
          videoID,
          fetched,
          videoID,
          false,
        );
        if (ensured && ensured.length) {
          return ensured;
        }
        subtitlesAreTranslated = false;
        setSubtitleStatusReason(null);
        queueSubtitleCacheSave(videoID, settings.Tolanguagevalue, fetched, false);
        return fetched;
      }
    }

    if (!subtitleStatusReason) {
      setSubtitleStatusReason('noCaptions');
    }
    return [];



  } else if (hostname.includes('udemy.com')) {
    // // console.log("Soon ...");
    let appInfo = document.querySelector('.ud-app-loader.ud-component--course-taking--app') || document.querySelector('.ud-app-loader.ud-component--course-landing-page.udemy')

    if (!appInfo) {
      console.warn("The ud-app-loader ud-component--course-taking--app div does't exist");
      return undefined;
    }

    const HtmlData = appInfo.getAttribute('data-module-args');
    if (!HtmlData) {
      console.warn("data-module-args does't exist");
      return undefined;
    }

    try {
      // Convert HTML entities To JSON
      const JsonData = JSON.parse(decodeHtmlEntities(HtmlData));
      const courseId = JsonData.courseId || JsonData.course_id;
      const lectureId = JsonData.initialCurriculumItemId;
      const preview = JsonData?.serverSideProps?.introductionAsset?.course_preview_path;

      // preview
      if (preview) {
        const previewVideoIdMatch = preview.match(/startPreviewId=(\d+)/);
        const previewVideoId = previewVideoIdMatch ? previewVideoIdMatch[1] : null;

        if (!previewVideoId) return undefined;

        const cacheId = buildUdemyCacheId(courseId, null, previewVideoId);
        if (cacheId) {
          await ensurePersistentTranslationCache(cacheId);
          const cached = await getSubtitleCache(cacheId, settings.Tolanguagevalue);
          if (cached && Array.isArray(cached.subtitles) && cached.subtitles.length > 0) {
            subtitlesAreTranslated = !!cached.isTranslated;
            setSubtitleStatusReason(null);
            return cached.subtitles;
          }
        }

        const laravelUdemyPreview = await applyLaravelCaptionsIfAvailable('udemy', cacheId, cacheId);
        if (laravelUdemyPreview && laravelUdemyPreview.length) {
          return laravelUdemyPreview;
        }

        const PreviewData = await getUdemyPreview(courseId, previewVideoId)
        const currentPreviewBtn = document.querySelector('button[class*="current-preview-row"]'); // From current page
        const titleElementb = currentPreviewBtn?.querySelector('div.ud-heading-sm');
        const currentTitle = titleElementb?.textContent?.trim();

        const currentVideoData = PreviewData.previews?.find(video => video.title.trim() === currentTitle);
        if (!currentVideoData) return undefined;
        const currentVideocaptions = currentVideoData.captions?.find(caption => caption.video_label.includes("English"));
        const vttUrl = currentVideocaptions?.url || currentVideoData.captions?.[0]?.url

        if (vttUrl) {
          fetched = await GetpsVTT(vttUrl);
        }
        if (fetched && fetched.length > 0 && cacheId) {
          subtitlesAreTranslated = false;
          setSubtitleStatusReason(null);
          queueSubtitleCacheSave(cacheId, settings.Tolanguagevalue, fetched, subtitlesAreTranslated);
          return fetched;
        }

      } else {
        const cacheId = buildUdemyCacheId(courseId, lectureId, null);
        if (cacheId) {
          await ensurePersistentTranslationCache(cacheId);
          const cached = await getSubtitleCache(cacheId, settings.Tolanguagevalue);
          if (cached && Array.isArray(cached.subtitles) && cached.subtitles.length > 0) {
            subtitlesAreTranslated = !!cached.isTranslated;
            setSubtitleStatusReason(null);
            return cached.subtitles;
          }
        }

        const laravelUdemy = await applyLaravelCaptionsIfAvailable('udemy', cacheId, cacheId);
        if (laravelUdemy && laravelUdemy.length) {
          return laravelUdemy;
        }

        const vttUrl = await getUdemySubtitles(courseId, lectureId);
        if (vttUrl) {
          fetched = await GetpsVTT(vttUrl);
        }
        if (fetched && fetched.length > 0 && cacheId) {
          subtitlesAreTranslated = false;
          setSubtitleStatusReason(null);
          queueSubtitleCacheSave(cacheId, settings.Tolanguagevalue, fetched, subtitlesAreTranslated);
          return fetched;
        }
      }

    } catch (e) {
      console.error("Error ", e);
    }

  } else if (hostname.includes('linkedin.com')) {
    return fetchLinkedInSubtitles();
  }

  return fetched;
}

async function loadSubtitlesOnly() {
  const hostname = window.location.hostname;
  const requestId = subtitleFetchRequestId;
  const fetched = await fetchSubtitlesForHost(hostname);
  if (fetched === undefined || requestId !== subtitleFetchRequestId) return null;

  if (fetched && fetched.length > 0) {
    setSubtitleStatusReason(null);
    subtitles = fetched;
    lastVideoSrc = getCurrentVideoSrc();
    return subtitles;
  }

  return null;
}

async function main() {
  if (mainInFlight) {
    mainQueued = true;
    return;
  }
  const requestId = ++subtitleFetchRequestId;
  mainInFlight = true;
  try {
    StopACleanup();
    if (!settings.translationEnabled) return;

    const hostname = window.location.hostname;
    // LinkedIn may have no caption file to load. Remember the video anyway, or
    // every page change would call main() again and wipe the translated line.
    if (hostname.includes('linkedin.com')) lastVideoSrc = getCurrentVideoSrc();
    const requestedYouTubeVideoId = hostname.includes('youtube.com') ? getYouTubeVideoId() : null;
    const fetched = await fetchSubtitlesForHost(hostname);
    if (requestId !== subtitleFetchRequestId) return;
    if (fetched === undefined) return;
    if (hostname.includes('youtube.com') && requestedYouTubeVideoId) {
      const currentYouTubeVideoId = getYouTubeVideoId();
      if (currentYouTubeVideoId && currentYouTubeVideoId !== requestedYouTubeVideoId) {
        return;
      }
    }

    subtitles = fetched;

    if (subtitles && subtitles.length > 0) {
      startTranslation(subtitles);
      lastVideoSrc = getCurrentVideoSrc();
      // // console.log(subtitles)
    } else {
      const hasVideo = !!document.querySelector("video");
      if (hasVideo || hostname.includes('frontendmasters.com') || hostname.includes('youtube.com') || hostname.includes('udemy.com') || hostname.includes('linkedin.com')) {
        console.warn("subtitles does't exist");
        showNoSubtitlesMessage();
      }
    }
  } catch (error) {
    console.error("Main error:", error);
  } finally {
    mainInFlight = false;
    if (mainQueued) {
      mainQueued = false;
      main();
    }
  }
}


const AI_MODEL_AUTO = 'auto';
const AI_PROVIDER_AUTO = 'auto';
const AI_IMAGE_PROVIDER_AUTO = 'auto';
const AI_IMAGE_MODEL_AUTO = 'auto';
const AI_SUPPORTED_HOSTS = ['youtube.com', 'frontendmasters.com', 'udemy.com'];

const AI_PROVIDERS = [
  { id: 'auto', label: 'Auto (Fallback)', endpoint: '', defaultModel: 'gpt-4o-mini', requiresKey: false },
  { id: 'pollinations', label: 'Pollinations (free)', endpoint: 'https://text.pollinations.ai/openai', defaultModel: 'openai', requiresKey: false, modelsEndpoint: 'https://text.pollinations.ai/models' },
  { id: 'g4f', label: 'G4F', endpoint: 'https://g4f.space/v1/chat/completions', modelsEndpoint: 'https://g4f.space/v1/models', defaultModel: 'auto', requiresKey: false },
  { id: 'openai', label: 'OpenAI', endpoint: 'https://api.openai.com/v1/chat/completions', defaultModel: 'gpt-4o-mini', requiresKey: true, modelsEndpoint: 'https://api.openai.com/v1/models' },
  { id: 'custom', label: 'Custom (OpenAI-compatible)', endpoint: '', defaultModel: 'gpt-4o-mini', requiresKey: false }
];

const AI_IMAGE_PROVIDERS = [
  { id: 'auto', label: 'Auto (Fallback)' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'gemini', label: 'Google Gemini' },
  { id: 'pollinations', label: 'Pollinations (free)' }
];

const DEFAULT_IMAGE_MODEL = {
  openai: 'gpt-image-1',
  gemini: 'imagen-3.0-generate-001',
  pollinations: 'flux'
};

// AI UI Translations
const AI_UI_LANG = {
  ckb: {
    name: 'کوردی (سۆرانی)',
    g4fCredits: 'باڵانسی G4F بەس نییە. کلیلی G4F یان دابینکەرێکی تر بەکاربهێنە.',
    retryAfter: 'دوای {n} چرکە دووبارە هەوڵ بدەوە.',
    aiUnavailable: 'خزمەتگوزاریی زیرەکیی دەستکرد ئێستا بەردەست نییە.',
    prompts: ["پوختەی ڤیدیۆکە", "خاڵە سەرەکییەکان", "ئەنجامەکە چییە؟"],
    you: 'تۆ',
    retry: 'دووبارە هەوڵ بدەوە',
    send: 'ناردن',
    actions: 'کردارەکان',
    copyFailed: 'کۆپی نەکرا',
    aiAssistant: 'AI',
    askAboutVideo: 'پرسیار لەسەر ڤیدیۆکە بکە',
    settings: 'ڕێکخستنەکان',
    save: 'پاشەکەوتکردن',
    close: 'داخستن',
    provider: 'provider',
    model: 'مۆدێل',
    apiKey: 'کلیلی API',
    baseUrl: 'لینک',
    contextSource: 'سەرچاوەی ناوەڕۆک',
    fullTranscript: 'ڕستەی تەواو',
    currentSubtitle: 'ژێرنووسی ئێستا',
    outputLanguage: 'زمانی دەرچوو',
    imageProvider: 'provider وێنە',
    imageModel: 'مۆدێلی وێنە',
    geminiKey: 'کلیلی Gemini',
    summary: 'پوختە',
    summaryDesc: 'پوختەیەک لە ڤیدیۆکە ببینە',
    generateImage: 'دروستکردنی وێنە',
    generateImageDesc: 'لە پرۆمپتەوە وێنەیەک دروستبکە',
    analyzeImage: 'شیکاری وێنە',
    analyzeImageDesc: 'پرسیار لەسەر وێنەیەکی هەڵبژێردراو بکە',
    reloadTranscript: 'ڕیلۆدکردنی ڕستە',
    showOnVideo: 'پیشاندان لەسەر ڤیدیۆ',
    clearChat: 'سڕینەوەی گفتوگۆ',
    noTranscript: 'کابشنی ڤیدیۆ بونی نییە',
    loadingCaptions: 'کابشنەکان بار دەکرێن…',
    captionsLoaded: 'کابشنەکان بار کران',
    captionLoadFailed: 'کابشنەکان بار نەکران.',
    playForCaption: 'بۆ بینینی کابشنی ئێستا، ڤیدیۆکە لێ بدە.',
    sendingCaptionParts: 'بەشەکانی کابشن کە دەنێردرێن',
    loading: 'بارکردن...',
    loaded: 'بارکرا',
    refreshModels: 'نوێکردنەوەی مۆدێلەکان',
    auto: 'Auto',
    autoModels: 'Auto (هەموو مۆدێلەکان)',
    thinking: 'AI ...',
    chatFailed: 'گفتوگۆ سەرکەوتوو نەبوو',
    summarizeFailed: 'پوختەکردن سەرکەوتوو نەبوو',
    improveFailed: 'باشترکردن سەرکەوتوو نەبوو',
    wordsFailed: 'وشەکان سەرکەوتوو نەبوون',
    useAutoModel: 'ئایە دەتەوێت Auto بەکاربهێنیت؟',
    useAuto: 'بەکارهێنانی Auto',
    copy: 'کۆپیکردن',
    copied: 'کۆپی کرا!',
    openai: 'OpenAI',
    pollinations: 'Pollinations (خۆڕایی)',
    custom: 'دابینکەری تایبەت',
    availableModels: 'مۆدێلە بەردەستەکان',
    serviceWarning: 'هەندێک جار خزمەتگوزارییەکان خاون یان کارناکەن. ئەگەر کێشەیەک ڕویدا، Provider بگۆڕە.',
    openVideo: 'کردنەوەی ڤیدیۆ'
  },
  ar: {
    name: 'العربية',
    g4fCredits: 'رصيد G4F غير كافٍ. تحقّق من مفتاح G4F والرصيد أو اختر مزوّداً آخر.',
    retryAfter: 'حاول مجدداً بعد {n} ثانية.',
    aiUnavailable: 'خدمة الذكاء الاصطناعي غير متاحة حالياً.',
    prompts: ["لخّص الفيديو", "أهم النقاط", "ما هي الخلاصة؟"],
    you: 'أنت',
    retry: 'إعادة المحاولة',
    send: 'إرسال',
    actions: 'خيارات',
    copyFailed: 'تعذّر النسخ',
    aiAssistant: 'AI',
    askAboutVideo: 'اسأل عن الفيديو...',
    settings: 'الإعدادات',
    save: 'حفظ',
    close: 'إغلاق',
    provider: 'المزود',
    model: 'النموذج',
    apiKey: 'مفتاح API',
    baseUrl: 'عنوان URL الأساسي',
    contextSource: 'مصدر المحتوى',
    fullTranscript: 'النص الكامل',
    currentSubtitle: 'الترجمة الحالية',
    outputLanguage: 'لغة المخرجات',
    imageProvider: 'مزود الصور',
    imageModel: 'نموذج الصور',
    geminiKey: 'مفتاح Gemini',
    summary: 'ملخص',
    summaryDesc: 'احصل على نظرة عامة سريعة للفيديو',
    generateImage: 'توليد صورة',
    generateImageDesc: 'أنشئ صورة من وصف',
    analyzeImage: 'تحليل صورة',
    analyzeImageDesc: 'اسأل عن صورة محددة',
    reloadTranscript: 'إعادة تحميل النص',
    showOnVideo: 'عرض على الفيديو',
    clearChat: 'مسح المحادثة',
    noTranscript: 'كابنشن غير متوفر',
    loadingCaptions: 'جارٍ تحميل الكابشن…',
    captionsLoaded: 'تم تحميل الكابشن',
    captionLoadFailed: 'تعذّر تحميل الكابشن.',
    playForCaption: 'شغّل الفيديو لعرض الكابشن الحالي.',
    sendingCaptionParts: 'أجزاء الكابشن الجاري إرسالها',
    loading: 'جاري التحميل...',
    loaded: 'تم التحميل',
    refreshModels: 'تحديث النماذج',
    auto: 'تلقائي (Auto)',
    autoModels: 'تلقائي (جميع النماذج)',
    thinking: 'AI يفكر...',
    chatFailed: 'فشلت المحادثة',
    summarizeFailed: 'فشل الملخص',
    improveFailed: 'فشل التحسين',
    wordsFailed: 'فشل جمع الكلمات',
    useAutoModel: 'هل تريد استخدام Auto؟',
    useAuto: 'استخدام Auto',
    copy: 'نسخ',
    copied: 'تم النسخ!',
    openai: 'OpenAI',
    pollinations: 'Pollinations (مجاني)',
    custom: 'مزوّد مخصص',
    availableModels: 'النماذج المتاحة',
    serviceWarning: 'قد تكون الخدمة بطيئة أو لا تعمل أحياناً. إذا واجهت مشكلة، جرب تغيير المزود.',
    openVideo: 'فتح الفيديو'
  },
  en: {
    name: 'English',
    g4fCredits: 'Insufficient G4F credits. Check your G4F key and balance or choose another provider.',
    retryAfter: 'Try again in {n} seconds.',
    aiUnavailable: 'AI service is currently unavailable.',
    prompts: ["Summarize video", "Key points", "What’s the takeaway?"],
    you: 'You',
    retry: 'Try again',
    send: 'Send',
    actions: 'Actions',
    copyFailed: 'Copy failed',
    aiAssistant: 'AI',
    askAboutVideo: 'Ask about the video...',
    settings: 'Settings',
    save: 'Save',
    close: 'Close',
    provider: 'Provider',
    model: 'Model',
    apiKey: 'API Key',
    baseUrl: 'Base URL',
    contextSource: 'Context Source',
    fullTranscript: 'Full Transcript',
    currentSubtitle: 'Current Subtitle',
    outputLanguage: 'Output Language',
    imageProvider: 'Image Provider',
    imageModel: 'Image Model',
    geminiKey: 'Gemini Key',
    summary: 'Summary',
    summaryDesc: 'Get a quick overview of the video',
    generateImage: 'Generate Image',
    generateImageDesc: 'Create an image from a prompt',
    analyzeImage: 'Analyze Image',
    analyzeImageDesc: 'Ask about a selected image',
    reloadTranscript: 'Reload Transcript',
    showOnVideo: 'Show on Video',
    clearChat: 'Clear Chat',
    noTranscript: 'Video captions are unavailable',
    loadingCaptions: 'Loading captions…',
    captionsLoaded: 'Captions loaded',
    captionLoadFailed: 'Could not load captions.',
    playForCaption: 'Play the video to see the current caption.',
    sendingCaptionParts: 'Caption parts being sent',
    loading: 'Loading...',
    loaded: 'Loaded',
    refreshModels: 'Refresh Models',
    auto: 'Auto',
    autoModels: 'Auto (All Models)',
    thinking: 'AI is thinking...',
    chatFailed: 'Chat failed',
    summarizeFailed: 'Summary failed',
    improveFailed: 'Improve failed',
    wordsFailed: 'Words failed',
    useAutoModel: 'Do you want to use Auto?',
    useAuto: 'Use Auto',
    copy: 'Copy',
    copied: 'Copied!',
    openai: 'OpenAI',
    pollinations: 'Pollinations (free)',
    custom: 'Custom provider',
    availableModels: 'Available Models',
    serviceWarning: 'Services may be slow or unavailable at times. If you encounter issues, try changing the provider.',
    openVideo: 'Open video'
  }
};

const AI_LANGUAGE_OPTIONS = [
  { value: 'auto', label: 'Auto (Subtitle Target)' },
  { value: 'ckb', label: 'Kurdish (Sorani)' },
  { value: 'ku', label: 'Kurdish (Kurmanji)' },
  { value: 'ar', label: 'Arabic' },
  { value: 'fa', label: 'Persian' },
  { value: 'tr', label: 'Turkish' },
  { value: 'ru', label: 'Russian' },
  { value: 'en', label: 'English' }
];

const AI_LANGUAGE_LABELS = {
  ckb: 'Kurdish (Sorani)',
  ku: 'Kurdish (Kurmanji)',
  ar: 'Arabic',
  fa: 'Persian',
  tr: 'Turkish',
  ru: 'Russian',
  en: 'English'
};

// Simple Markdown Parser
function parseMarkdown(text) {
  if (!text) return '';

  // The output goes to innerHTML, so escape everything the model sent first.
  const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  return String(text)
    .replace(/[&<>"']/g, (char) => escapes[char])
    // Code blocks
    .replace(/```(\w+)?\n([\s\S]*?)```/g, '<pre><code>$2</code></pre>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    // Bold
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    // Italic
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/_([^_]+)_/g, '<em>$1</em>')
    // Links
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, label, url) => (
      /^https?:\/\//i.test(url) ? `<a href="${url}" target="_blank" rel="noopener">${label}</a>` : label
    ))
    // Headers
    .replace(/^### (.*$)/gim, '<h3>$1</h3>')
    .replace(/^## (.*$)/gim, '<h2>$1</h2>')
    .replace(/^# (.*$)/gim, '<h1>$1</h1>')
    // Lists
    .replace(/^\* (.*$)/gim, '<li>$1</li>')
    .replace(/^- (.*$)/gim, '<li>$1</li>')
    .replace(/^(\d+)\. (.*$)/gim, '<li>$2</li>')
    // Line breaks
    .replace(/\n/g, '<br>');
}

// Get UI language - defaults to Kurdish (ckb)
function getAiUiLang() {
  return AI_UI_LANG[settings.uiLanguage] || AI_UI_LANG.ckb;
}

function isSupportedHost() {
  const hostname = window.location.hostname;
  return AI_SUPPORTED_HOSTS.some((host) => hostname.includes(host));
}

function loadAiSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get([
      'MNLANGUAGE',
      'AI_ENABLED',
      'AI_PROVIDER',
      'AI_MODEL',
      'AI_API_KEY',
      'AI_G4F_KEY',
      'AI_BASE_URL',
      'AI_IMAGE_PROVIDER',
      'AI_IMAGE_MODEL',
      'AI_GEMINI_KEY',
      'AI_OUTPUT_LANGUAGE',
      'AI_CONTEXT_MODE'
    ], (result) => {
      settings.uiLanguage = result?.MNLANGUAGE || 'ckb';
      const savedProvider = getProviderById(result?.AI_PROVIDER === 'g4f-dev' ? 'g4f' : result?.AI_PROVIDER);
      resolve({
        enabled: result?.AI_ENABLED === true,
        provider: savedProvider?.id || AI_PROVIDER_AUTO,
        model: savedProvider && result.AI_MODEL ? result.AI_MODEL : AI_MODEL_AUTO,
        apiKey: result?.AI_API_KEY || '',
        g4fKey: result?.AI_G4F_KEY || '',
        baseUrl: result?.AI_BASE_URL || '',
        imageProvider: result?.AI_IMAGE_PROVIDER || AI_IMAGE_PROVIDER_AUTO,
        imageModel: result?.AI_IMAGE_MODEL || AI_IMAGE_MODEL_AUTO,
        geminiKey: result?.AI_GEMINI_KEY || '',
        outputLanguage: result?.AI_OUTPUT_LANGUAGE || 'auto',
        contextMode: result?.AI_CONTEXT_MODE || 'full'
      });
    });
  });
}

function saveAiSettings(settingsToSave) {
  chrome.storage.local.set({
    AI_ENABLED: settingsToSave.enabled,
    AI_PROVIDER: settingsToSave.provider,
    AI_MODEL: settingsToSave.model,
    AI_API_KEY: settingsToSave.apiKey,
    AI_G4F_KEY: settingsToSave.g4fKey,
    AI_BASE_URL: settingsToSave.baseUrl,
    AI_IMAGE_PROVIDER: settingsToSave.imageProvider,
    AI_IMAGE_MODEL: settingsToSave.imageModel,
    AI_GEMINI_KEY: settingsToSave.geminiKey,
    AI_OUTPUT_LANGUAGE: settingsToSave.outputLanguage,
    AI_CONTEXT_MODE: settingsToSave.contextMode
  });
}

function getProviderById(providerId) {
  return AI_PROVIDERS.find((provider) => provider.id === providerId);
}

function providerToken(providerId, prefs) {
  if (providerId === 'g4f') return prefs.g4fKey;
  if (providerId === 'openai' || providerId === 'custom') return prefs.apiKey;
  return '';
}

function resolveProviderEndpoint(providerId, settingsToUse) {
  const provider = getProviderById(providerId);
  if (!provider) return '';
  if (providerId === 'custom') {
    if (!settingsToUse.baseUrl) return '';
    const trimmed = settingsToUse.baseUrl.replace(/\/+$/, '');
    return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
  }
  return provider.endpoint || '';
}

function resolveModelsEndpoint(providerId, settingsToUse) {
  const provider = getProviderById(providerId);
  if (!provider) return '';
  if (providerId === 'custom') {
    if (!settingsToUse.baseUrl) return '';
    const trimmed = settingsToUse.baseUrl.replace(/\/+$/, '');
    const base = trimmed.replace(/\/chat\/completions$/, '');
    return `${base}/models`;
  }
  return provider.modelsEndpoint || '';
}

function resolveProviderModel(providerId, settingsToUse) {
  if (settingsToUse.model && settingsToUse.model !== AI_MODEL_AUTO) return settingsToUse.model;
  const provider = getProviderById(providerId);
  return provider?.defaultModel || 'gpt-4o-mini';
}

function resolveOutputLanguageLabel(settingsToUse) {
  if (settingsToUse.outputLanguage && settingsToUse.outputLanguage !== 'auto') {
    const code = normalizeLang(settingsToUse.outputLanguage);
    return AI_LANGUAGE_LABELS[code] || settingsToUse.outputLanguage;
  }
  const fallback = normalizeLang(settings.Tolanguagevalue || 'en');
  return AI_LANGUAGE_LABELS[fallback] || fallback || 'English';
}

function setAiEnabledState(isEnabled) {
  aiEnabled = !!isEnabled;
  refreshAiAvailability();
}

function refreshAiAvailability() {
  if (!aiEnabled || !isSupportedHost()) {
    removeAiUi();
    return;
  }
  ensureAiUi();
}

function ensureAiUi() {
  if (aiUi?.root && document.body.contains(aiUi.root)) {
    return;
  }
  if (!isSupportedHost()) return;

  const root = document.createElement('div');
  root.id = 'ks-ai-root';
  const t = getAiUiLang();
  root.innerHTML = `
    <button class="ks-ai-fab" id="ks-ai-fab" aria-label="${t.aiAssistant}" type="button" title="${t.aiAssistant}">
      <span class="ks-ai-fab-label">AI</span>
    </button>
    <div class="ks-ai-backdrop" id="ks-ai-backdrop"></div>
    <div class="ks-ai-panel" id="ks-ai-panel" aria-hidden="true">
      <div class="ks-ai-header">
        <div class="ks-ai-header-left">
          <span class="ks-ai-title">${t.aiAssistant}</span>
          <div class="ks-ai-model-selector">
            <select id="ks-ai-model" aria-label="${t.model}"></select>
            <button class="ks-ai-refresh-mini" id="ks-ai-refresh-models" type="button" title="${t.refreshModels}">↻</button>
          </div>
        </div>
        <div class="ks-ai-header-actions">
          <span class="ks-ai-provider-badge" id="ks-ai-provider-badge">${getProviderById(AI_PROVIDER_AUTO).label}</span>
          <button class="ks-ai-icon" id="ks-ai-settings-toggle" type="button" title="${t.settings}">⚙</button>
          <button class="ks-ai-close" id="ks-ai-close" aria-label="${t.close}" type="button">✕</button>
        </div>
      </div>
      
      <div class="ks-ai-settings" id="ks-ai-settings" hidden>
        <div class="ks-ai-warning">${t.serviceWarning}</div>
        <div class="ks-ai-settings-section">
          <div class="ks-ai-settings-title">🎯 ${t.provider}</div>
          <div class="ks-ai-settings-grid">
            <label class="ks-ai-field">
              <span>${t.provider}</span>
              <select id="ks-ai-provider"></select>
            </label>
            <label class="ks-ai-field" id="ks-ai-g4f-field">
              <span>G4F · ${t.apiKey}</span>
              <input id="ks-ai-g4f-key" type="password" autocomplete="off">
            </label>
          </div>
        </div>
        
        <div class="ks-ai-settings-section" id="ks-ai-api-section">
          <div class="ks-ai-settings-title">🔑 API</div>
          <div class="ks-ai-settings-grid">
            <label class="ks-ai-field">
              <span>${t.apiKey}</span>
              <input id="ks-ai-key" type="password" placeholder="sk-..." autocomplete="off">
            </label>
            <label class="ks-ai-field">
              <span>${t.baseUrl}</span>
              <input id="ks-ai-base" type="text" placeholder="https://api.example.com/v1" autocomplete="off">
            </label>
          </div>
        </div>

        <div class="ks-ai-settings-section">
          <div class="ks-ai-settings-title">⚙️ ${t.settings}</div>
          <div class="ks-ai-settings-grid">
            <label class="ks-ai-field">
              <span>${t.contextSource}</span>
              <select id="ks-ai-context">
                <option value="full">${t.fullTranscript}</option>
                <option value="current">${t.currentSubtitle}</option>
              </select>
            </label>
            <label class="ks-ai-field">
              <span>${t.outputLanguage}</span>
              <select id="ks-ai-lang"></select>
            </label>
          </div>
        </div>

        <div class="ks-ai-settings-section">
          <div class="ks-ai-settings-title">🖼️ ${t.imageProvider}</div>
          <div class="ks-ai-settings-grid">
            <label class="ks-ai-field">
              <span>${t.imageProvider}</span>
              <select id="ks-ai-image-provider"></select>
            </label>
            <label class="ks-ai-field ks-ai-field-model">
              <span>${t.imageModel}</span>
              <select id="ks-ai-image-model"></select>
            </label>
            <label class="ks-ai-field" id="ks-ai-gemini-field">
              <span>${t.geminiKey}</span>
              <input id="ks-ai-gemini-key" type="password" placeholder="Required for Gemini" autocomplete="off">
            </label>
          </div>
        </div>

        <div class="ks-ai-settings-row">
          <button class="ks-ai-primary" id="ks-ai-save" type="button">💾 ${t.save}</button>
          <span class="ks-ai-settings-status" id="ks-ai-settings-status"></span>
        </div>
      </div>

      <div class="ks-ai-video" id="ks-ai-video">
        <div class="ks-ai-video-thumb" id="ks-ai-video-thumb-wrap">
          <img id="ks-ai-video-thumb" alt="">
        </div>
        <div class="ks-ai-video-meta">
          <div class="ks-ai-video-title" id="ks-ai-video-title" dir="auto"></div>
          <div class="ks-ai-video-status" id="ks-ai-transcript-status" role="status">${t.noTranscript} ⏳</div>
          <span id="ks-ai-channel" hidden></span>
        </div>
        <a class="ks-ai-video-link" id="ks-ai-video-link" target="_blank" rel="noreferrer">${t.openVideo} ↗</a>
      </div>

      <div class="ks-ai-chat" id="ks-ai-chat"></div>
      
      <div class="ks-ai-status-row">
        <span class="ks-ai-status" id="ks-ai-action-status"></span>
      </div>
      
      <div class="ks-ai-input-area">
        <div class="ks-ai-prompts">
          ${t.prompts.map(prompt => `<button type="button">${prompt}</button>`).join('')}
        </div>
        <div class="ks-ai-input-row">
          <button class="ks-ai-plus" id="ks-ai-plus" type="button" title="${t.actions}" aria-label="${t.actions}">+</button>
          <input id="ks-ai-input" dir="auto" type="text" placeholder="${t.askAboutVideo}" autocomplete="off">
          <button class="ks-ai-send" id="ks-ai-send" type="button" title="${t.send}" aria-label="${t.send}">↑</button>
        </div>
      </div>
      
      <div class="ks-ai-actions" id="ks-ai-actions" aria-hidden="true">
        <button class="ks-ai-action" id="ks-ai-summary" type="button">
          <span class="ks-ai-action-icon">📋</span>
          <span class="ks-ai-action-text">${t.summary}</span>
          <small>${t.summaryDesc}</small>
        </button>
        <button class="ks-ai-action" id="ks-ai-image-generate" type="button">
          <span class="ks-ai-action-icon">🎨</span>
          <span class="ks-ai-action-text">${t.generateImage}</span>
          <small>${t.generateImageDesc}</small>
        </button>
        <button class="ks-ai-action" id="ks-ai-image-analyze" type="button">
          <span class="ks-ai-action-icon">🔍</span>
          <span class="ks-ai-action-text">${t.analyzeImage}</span>
          <small>${t.analyzeImageDesc}</small>
        </button>
        <div class="ks-ai-actions-divider"></div>
        <button class="ks-ai-secondary" id="ks-ai-load" type="button">🔄 ${t.reloadTranscript}</button>
        <button class="ks-ai-danger" id="ks-ai-clear" type="button">🗑️ ${t.clearChat}</button>
      </div>
      <input id="ks-ai-image-input" type="file" accept="image/*" hidden>
    </div>
  `;

  const style = document.createElement('style');
  style.id = 'ks-ai-style';
  style.textContent = `
    @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=Noto+Sans+Arabic:wght@400;500;600;700&family=Noto+Sans+Kurdish:wght@400;500;600;700&display=swap');
    #ks-ai-root {
      --ks-ai-bg: #0a0f13;
      --ks-ai-panel: #0f161c;
      --ks-ai-surface: #162029;
      --ks-ai-border: rgba(255, 255, 255, 0.1);
      --ks-ai-text: #f0f4f8;
      --ks-ai-muted: #8a96a3;
      --ks-ai-accent: #92baff;
      --ks-ai-accent-strong: #34d399;
      --ks-ai-accent-soft: rgba(110, 231, 183, 0.15);
      --ks-ai-shadow: rgba(0, 0, 0, 0.6);
      --ks-ai-radius: 16px;
      font-family: "Space Grotesk", "Noto Sans Kurdish", "Noto Sans Arabic", "Segoe UI", system-ui, sans-serif;
      font-size: 17px;
    }
    #ks-ai-root * { box-sizing: border-box; }
    #ks-ai-root {
      position: fixed;
      right: 24px;
      bottom: 24px;
      z-index: 2147483647;
      color: var(--ks-ai-text);
    }
    /* RTL Support for Arabic and Kurdish */
    #ks-ai-root[dir="rtl"] {
      right: auto;
      left: 24px;
    }
    /* Panel is centered so no RTL needed for position */
    #ks-ai-root[dir="rtl"] .ks-ai-panel {
      right: auto;
      left: 50%;
      transform: translate(-50%, -50%) scale(0.96);
    }
    #ks-ai-root[dir="rtl"] .ks-ai-panel.is-open {
      transform: translate(-50%, -50%) scale(1);
    }
    #ks-ai-root[dir="rtl"] .ks-ai-model-select-wrap {
      flex-direction: row-reverse;
    }
    .ks-ai-fab {
      width: 64px;
      height: 64px;
      border-radius: 20px;
      border: none;
      cursor: pointer;
      background: linear-gradient(135deg, #6ee7b7 0%, #3b82f6 100%);
      color: #0a0f13;
      font-weight: 700;
      font-size: 1.1rem;
      letter-spacing: 0.5px;
      box-shadow: 0 10px 40px rgba(110, 231, 183, 0.4), 0 4px 12px rgba(0, 0, 0, 0.3);
      transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .ks-ai-fab:hover {
      transform: translateY(-3px) scale(1.05);
      box-shadow: 0 14px 50px rgba(110, 231, 183, 0.5), 0 6px 16px rgba(0, 0, 0, 0.4);
    }
    .ks-ai-fab:active {
      transform: translateY(-1px) scale(0.98);
    }
    .ks-ai-panel {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) scale(0.96);
      width: min(900px, calc(100vw - 32px));
      max-width: calc(100vw - 32px);
      height: min(94vh, 780px);
      max-height: 95vh;
      display: flex;
      flex-direction: column;
      background: #161617;
      border: 1px solid var(--ks-ai-border);
      border-radius: 18px;
      box-shadow: 0 20px 80px #0009;
      overflow: hidden;
      opacity: 0;
      pointer-events: none;
      transition: all 0.35s cubic-bezier(0.4, 0, 0.2, 1);
      font-size: 16px;
      z-index: 2147483647;
    }
    .ks-ai-panel.is-open {
      opacity: 1;
      transform: translate(-50%, -50%) scale(1);
      pointer-events: auto;
    }
    /* Overlay backdrop */
    .ks-ai-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.6);
      backdrop-filter: blur(8px);
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.3s ease;
      z-index: 2147483646;
    }
    .ks-ai-backdrop.is-open {
      opacity: 1;
      pointer-events: auto;
    }
    .ks-ai-header, .ks-ai-header-left, .ks-ai-model-selector {
      display: flex;
      align-items: center;
      min-width: 0;
      gap: 10px;
    }
    .ks-ai-header { justify-content: space-between; padding: 10px 20px; }
    .ks-ai-title { font-size: 16px; font-weight: 600; }
    .ks-ai-panel button { cursor: pointer; font-family: inherit; }
    .ks-ai-panel button:disabled { cursor: wait; }
    .ks-ai-panel button:focus-visible { outline: 2px solid #80aaff; outline-offset: 2px; }
    .ks-ai-model-selector select {
      flex: 1;
      min-width: 0;
      width: min(36vw, 220px);
      background: #232325;
      border: 1px solid #414144;
      color: var(--ks-ai-text);
      border-radius: 10px;
      padding: 8px 32px 8px 14px;
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;
      appearance: none;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' fill='%236ee7b7'%3E%3Cpath d='M6 8L1 3h10z'/%3E%3C/svg%3E");
      background-repeat: no-repeat;
      background-position: right 12px center;
    }
    .ks-ai-model-selector select:focus {
      outline: none;
      border-color: var(--ks-ai-accent);
    }
    .ks-ai-refresh-mini {
      padding: 0;
      width: 34px;
      height: 34px;
      flex: none;
      background: #242425;
      border: 1px solid #414144;
      border-radius: 10px;
      color: var(--ks-ai-accent);
      cursor: pointer;
      font-size: 19px;
      transition: all 0.2s ease;
    }
    .ks-ai-refresh-mini:hover {
      background: rgba(110, 231, 183, 0.2);
      transform: rotate(180deg);
    }
    .ks-ai-provider-badge {
      font-size: 13px;
      max-width: 20vw;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--ks-ai-accent);
      background: var(--ks-ai-accent-soft);
      padding: 6px 14px;
      border-radius: 999px;
      font-weight: 600;
      white-space: nowrap;
    }
    .ks-ai-header-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    
    /* Warning Banner */
    .ks-ai-warning {
      background: linear-gradient(90deg, rgba(251, 191, 36, 0.15) 0%, rgba(245, 158, 11, 0.1) 100%);
      border-left: 4px solid #fbbf24;
      padding: 10px 16px;
      font-size: 0.9rem;
      color: #fbbf24;
      display: flex;
      align-items: center;
      gap: 8px;
      font-weight: 500;
      flex-shrink: 0;
    }
    #ks-ai-root[dir="rtl"] .ks-ai-warning {
      border-left: none;
      border-right: 4px solid #fbbf24;
    }
    .ks-ai-icon {
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(30, 41, 50, 0.8);
      color: var(--ks-ai-text);
      padding: 10px 14px;
      border-radius: 12px;
      font-size: 0.9rem;
      cursor: pointer;
      transition: all 0.2s ease;
    }
    .ks-ai-icon:hover {
      background: rgba(110, 231, 183, 0.15);
      border-color: rgba(110, 231, 183, 0.3);
      transform: translateY(-1px);
    }
    .ks-ai-close {
      border: none;
      background: rgba(239, 68, 68, 0.15);
      color: #ef4444;
      font-size: 1rem;
      cursor: pointer;
      width: 36px;
      height: 36px;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.2s ease;
    }
    .ks-ai-close:hover {
      background: rgba(239, 68, 68, 0.25);
      transform: scale(1.05);
    }
    
    .ks-ai-settings {
      padding: 20px;
      border-bottom: 1px solid var(--ks-ai-border);
      background: rgba(12, 19, 24, 0.6);
      max-height: 60vh;
      overflow-y: auto;
    }
    .ks-ai-settings-section {
      margin-bottom: 20px;
      padding-bottom: 16px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    }
    .ks-ai-settings-section:last-child {
      border-bottom: none;
      margin-bottom: 0;
    }
    .ks-ai-settings-title {
      font-size: 0.9rem;
      font-weight: 600;
      color: var(--ks-ai-accent);
      margin-bottom: 12px;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .ks-ai-settings-grid {
      display: grid;
      gap: 16px;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    }
    .ks-ai-field {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ks-ai-field span {
      font-size: 0.95rem;
      color: var(--ks-ai-muted);
      font-weight: 600;
    }
    .ks-ai-field input,
    .ks-ai-field select {
      width: 100%;
      border-radius: 14px;
      border: 2px solid rgba(255, 255, 255, 0.1);
      padding: 14px 16px;
      background: rgba(25, 38, 48, 0.9);
      font-size: 1rem;
      color: var(--ks-ai-text);
      font-size: 0.9rem;
      transition: all 0.2s ease;
    }
    .ks-ai-field input:focus,
    .ks-ai-field select:focus {
      outline: none;
      border-color: var(--ks-ai-accent);
      box-shadow: 0 0 0 3px rgba(110, 231, 183, 0.15);
    }
    .ks-ai-model-select-wrap {
      display: flex;
      gap: 8px;
    }
    .ks-ai-model-select-wrap select {
      flex: 1;
    }
    .ks-ai-refresh-btn {
      padding: 10px 14px;
      background: rgba(110, 231, 183, 0.1);
      border: 1px solid rgba(110, 231, 183, 0.2);
      border-radius: 12px;
      color: var(--ks-ai-accent);
      cursor: pointer;
      font-size: 1rem;
      transition: all 0.2s ease;
    }
    .ks-ai-refresh-btn:hover {
      background: rgba(110, 231, 183, 0.2);
      transform: rotate(180deg);
    }
    .ks-ai-settings-row {
      display: flex;
      align-items: center;
      gap: 16px;
      margin-top: 20px;
      padding-top: 16px;
      border-top: 1px solid rgba(255, 255, 255, 0.05);
    }
    .ks-ai-settings-status {
      font-size: 0.85rem;
      color: var(--ks-ai-muted);
    }
    .ks-ai-video {
      display: flex;
      direction: ltr;
      align-items: center;
      flex: none;
      margin: 0 20px;
      gap: 16px;
      padding: 15px;
      background: #202021;
      border: 1px solid #39393b;
      border-radius: 14px;
    }
    .ks-ai-video-thumb { width: 16%; max-width: 134px; aspect-ratio: 1.6; flex: none; }
    .ks-ai-video-thumb img { width: 100%; height: 100%; object-fit: cover; border-radius: 9px; }
    .ks-ai-video-meta { flex: 1; min-width: 0; line-height: 1.45; }
    .ks-ai-video-title {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      font-size: 16px;
      font-weight: 600;
      overflow-wrap: anywhere;
    }
    .ks-ai-video-status { margin-top: 6px; font-size: 13px; color: #adb1b6; }
    .ks-ai-video-status.is-ready::before { content: '✓'; color: #43d797; margin-right: 7px; }
    #ks-ai-channel:not([hidden]) {
      display: inline-block;
      max-width: 100%;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
      vertical-align: middle;
      margin-top: 7px;
      border-radius: 16px;
      background: #29292b;
      border: 1px solid #414145;
      color: #bfc0c4;
      font-size: 11px;
      padding: 2px 8px;
    }
    .ks-ai-video-link { flex: none; font-size: 13px; color: #eee; text-decoration: none; }
    .ks-ai-video-link:hover { text-decoration: underline; }
    .ks-ai-chat {
      direction: ltr;
      min-height: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 20px;
      padding: 20px;
      overflow-y: auto;
      scrollbar-width: thin;
      scrollbar-color: #444 transparent;
    }
    .ks-ai-msg {
      display: flex;
      flex: none;
      flex-direction: column;
      max-width: 88%;
      gap: 7px;
      overflow-wrap: anywhere;
      white-space: pre-wrap;
    }
    .ks-ai-msg__meta {
      order: 1;
      color: #a1a1a9;
      font-size: 12px;
      display: flex;
      gap: 8px;
      justify-content: flex-start;
      direction: ltr;
      flex-direction: row-reverse;
    }
    .ks-ai-msg__content {
      font-size: 16px;
      line-height: 1.65;
      text-align: start;
      min-width: 0;
    }
    .ks-ai-msg__content p { margin: 0; }
    .ks-ai-msg__content p + p { margin-top: 10px; }
    .ks-ai-msg__content a {
      color: var(--ks-ai-accent);
      text-decoration: underline;
      word-break: break-word;
    }
    .ks-ai-msg__content pre {
      margin: 10px 0 0;
      background: rgba(8, 12, 16, 0.9);
      border: 1px solid rgba(255, 255, 255, 0.08);
      padding: 14px;
      border-radius: 14px;
      overflow-x: auto;
      font-family: "JetBrains Mono", "Cascadia Code", ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.88rem;
    }
    .ks-ai-msg__content code {
      font-family: "JetBrains Mono", "Cascadia Code", ui-monospace, SFMono-Regular, Menlo, monospace;
      background: rgba(110, 231, 183, 0.1);
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 0.9em;
    }
    /* Markdown Styles */
    .ks-ai-msg__content h1,
    .ks-ai-msg__content h2,
    .ks-ai-msg__content h3 {
      margin: 12px 0 8px;
      font-weight: 700;
      color: var(--ks-ai-accent);
    }
    .ks-ai-msg__content h1 { font-size: 1.4em; }
    .ks-ai-msg__content h2 { font-size: 1.25em; }
    .ks-ai-msg__content h3 { font-size: 1.1em; }
    .ks-ai-msg__content ul,
    .ks-ai-msg__content ol {
      margin: 8px 0;
      padding-left: 20px;
    }
    .ks-ai-msg__content li {
      margin: 4px 0;
    }
    .ks-ai-msg__content strong {
      color: var(--ks-ai-accent);
      font-weight: 700;
    }
    .ks-ai-msg__content em {
      font-style: italic;
    }
    .ks-ai-msg__content a {
      color: var(--ks-ai-accent);
      text-decoration: underline;
      word-break: break-word;
    }
    .ks-ai-msg__content a:hover {
      opacity: 0.8;
    }
    .ks-ai-msg__content blockquote {
      border-left: 3px solid var(--ks-ai-accent);
      margin: 10px 0;
      padding: 8px 16px;
      background: rgba(110, 231, 183, 0.05);
      border-radius: 0 8px 8px 0;
    }
    .ks-ai-msg--user { align-self: flex-end; }
    .ks-ai-msg--assistant { align-self: flex-start; }
    .ks-ai-msg--user .ks-ai-msg__content {
      background: #2056db;
      color: white;
      border: 1px solid #3872f4;
      border-radius: 16px 16px 5px 16px;
      padding: 12px 14px;
    }
    .ks-ai-msg--assistant .ks-ai-msg__content {
      background: #222223;
      border: 1px solid #39393b;
      border-radius: 16px 16px 16px 5px;
      padding: 12px 14px;
    }
    .ks-ai-reply-tools { direction: ltr; display: flex; gap: 2px; }
    .ks-ai-reply-tools button {
      background: transparent;
      border: 0;
      padding: 0;
      width: 28px;
      height: 28px;
      color: #bfc1c7;
      font-size: 21px;
      border-radius: 7px;
      position: relative;
    }
    .ks-ai-reply-tools button:hover { color: white; background: #353537; }
    .ks-ai-copy:not(.is-copied)::before, .ks-ai-copy:not(.is-copied)::after {
      content: '';
      position: absolute;
      width: 10px;
      height: 11px;
      border: 1px solid currentColor;
      border-radius: 3px;
      left: 6px;
      top: 6px;
    }
    .ks-ai-copy:not(.is-copied)::after { left: 10px; top: 10px; background: #181819; }
    .ks-ai-copy.is-copied::after { content: '✓'; color: #43d797; }
    .ks-ai-msg--system {
      align-self: center;
      background: rgba(20, 30, 36, 0.7);
      color: var(--ks-ai-muted);
      border: 1px dashed rgba(110, 231, 183, 0.25);
      font-size: 0.85rem;
      text-align: center;
      padding: 12px 20px;
    }
    .ks-ai-msg--system button {
      margin-top: 10px;
      background: var(--ks-ai-accent);
      color: #0a1f15;
      border: none;
      padding: 8px 16px;
      border-radius: 999px;
      font-size: 0.85rem;
      cursor: pointer;
      font-weight: 600;
      transition: all 0.2s ease;
    }
    .ks-ai-msg--system button:hover {
      transform: translateY(-2px);
      box-shadow: 0 4px 12px rgba(110, 231, 183, 0.3);
    }
    .ks-ai-msg.is-typing {
      font-style: italic;
      color: var(--ks-ai-muted);
    }
    .ks-ai-typing-dots {
      display: inline-flex;
      gap: 4px;
    }
    .ks-ai-typing-dots span {
      width: 6px;
      height: 6px;
      background: rgba(134, 242, 193, 0.9);
      border-radius: 50%;
      animation: ks-ai-bounce 1.1s infinite ease-in-out;
    }
    .ks-ai-typing-dots span:nth-child(2) { animation-delay: 0.15s; }
    .ks-ai-typing-dots span:nth-child(3) { animation-delay: 0.3s; }
    .ks-ai-status-row { text-align: center; font-size: 13px; color: #aaa; }
    .ks-ai-status:not(:empty) { display: block; padding: 4px 14px 8px; }
    .ks-ai-status.is-error { color: #ffaba9; }
    .ks-ai-input-area { padding: 16px 20px 20px; border-top: 1px solid #303033; }
    .ks-ai-prompts, .ks-ai-input-row { display: flex; align-items: center; gap: 12px; }
    .ks-ai-prompts { gap: 8px; flex-wrap: wrap; margin-bottom: 16px; }
    #ks-ai-root[dir="ltr"] .ks-ai-prompts { justify-content: flex-end; }
    .ks-ai-prompts button, .ks-ai-plus, .ks-ai-input-row input {
      background: #242425;
      color: #f3f3f5;
      border: 1px solid #424245;
      border-radius: 30px;
    }
    .ks-ai-prompts button { font-size: 13px; padding: 4px 12px; line-height: 1.5; }
    .ks-ai-prompts button:hover, .ks-ai-plus:hover { background: #373739; }
    .ks-ai-input-row { direction: ltr; }
    .ks-ai-input-row input {
      flex: 1;
      min-width: 0;
      padding: 0 16px;
      height: 44px;
      font: inherit;
    }
    #ks-ai-root[dir="rtl"] .ks-ai-input-row input:placeholder-shown { text-align: right; }
    .ks-ai-input-row input::placeholder { color: #a0a1ac; }
    .ks-ai-input-row input:focus { outline: 1px solid #477bec; }
    .ks-ai-plus, .ks-ai-send {
      width: 43px;
      height: 43px;
      flex: none;
      padding: 0;
      display: grid;
      place-items: center;
      font-size: 26px;
      line-height: 1;
    }
    .ks-ai-send { color: white; border: 0; border-radius: 50%; background: #326ef1; }
    .ks-ai-send:hover { background: #4781ff; }
    .ks-ai-actions {
      position: absolute;
      left: 20px;
      right: 20px;
      bottom: 76px;
      max-height: calc(100% - 96px);
      overflow-y: auto;
      background: rgba(12, 18, 23, 0.98);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 20px;
      padding: 16px;
      display: grid;
      gap: 10px;
      grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
      opacity: 0;
      transform: translateY(15px);
      pointer-events: none;
      transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
      backdrop-filter: blur(20px);
    }
    .ks-ai-actions.is-open {
      opacity: 1;
      transform: translateY(0);
      pointer-events: auto;
    }
    .ks-ai-actions button {
      border-radius: 14px;
      border: none;
      background: var(--ks-ai-accent);
      color: #0a1f15;
      font-weight: 600;
      padding: 12px 16px;
      cursor: pointer;
      font-size: 0.9rem;
      transition: all 0.2s ease;
    }
    .ks-ai-action {
      display: flex;
      flex-direction: column;
      gap: 6px;
      text-align: left;
      padding: 16px;
      background: linear-gradient(135deg, rgba(30, 41, 50, 0.95) 0%, rgba(20, 30, 38, 0.95) 100%);
      color: var(--ks-ai-text);
      border: 1px solid rgba(255, 255, 255, 0.08);
      transition: all 0.2s ease;
    }
    .ks-ai-action:hover {
      transform: translateY(-2px);
      border-color: rgba(110, 231, 183, 0.2);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3);
    }
    .ks-ai-action-icon {
      font-size: 1.5rem;
    }
    .ks-ai-action-text {
      font-size: 1.05rem;
      font-weight: 600;
    }
    .ks-ai-action small {
      font-size: 0.8rem;
      color: var(--ks-ai-muted);
      font-weight: 400;
      line-height: 1.4;
    }
    .ks-ai-actions-divider {
      grid-column: 1 / -1;
      height: 1px;
      background: rgba(255, 255, 255, 0.08);
      margin: 8px 0;
    }
    .ks-ai-actions .ks-ai-secondary {
      background: rgba(30, 41, 50, 0.9);
      color: var(--ks-ai-text);
      border: 1px solid rgba(255, 255, 255, 0.1);
    }
    .ks-ai-actions .ks-ai-secondary:hover {
      background: rgba(40, 51, 60, 0.9);
      border-color: rgba(110, 231, 183, 0.2);
    }
    .ks-ai-actions .ks-ai-danger {
      background: linear-gradient(135deg, #f87171 0%, #ef4444 100%);
      color: #fff;
    }
    .ks-ai-actions .ks-ai-danger:hover {
      box-shadow: 0 4px 16px rgba(239, 68, 68, 0.3);
    }
    .ks-ai-primary {
      background: linear-gradient(135deg, #6ee7b7 0%, #34d399 100%);
      color: #0a1f15;
      border: none;
      border-radius: 12px;
      padding: 10px 20px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.2s ease;
    }
    .ks-ai-primary:hover {
      transform: translateY(-2px);
      box-shadow: 0 8px 24px rgba(110, 231, 183, 0.3);
    }
    .ks-ai-secondary {
      background: rgba(30, 41, 50, 0.9);
      color: var(--ks-ai-text);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 12px;
      padding: 10px 16px;
      cursor: pointer;
      transition: all 0.2s ease;
      font-size: 0.9rem;
    }
    .ks-ai-secondary:hover {
      background: rgba(40, 51, 60, 0.9);
      border-color: rgba(110, 231, 183, 0.2);
    }
    @keyframes ks-ai-rise {
      from {
        opacity: 0;
        transform: translateY(6px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }
    @keyframes ks-ai-bounce {
      0%, 80%, 100% { transform: scale(0); }
      40% { transform: scale(1); }
    }
    @media (max-width: 768px) {
      #ks-ai-root {
        right: 16px;
        bottom: 16px;
      }
      #ks-ai-root[dir="rtl"] {
        right: auto;
        left: 16px;
      }
      .ks-ai-fab {
        width: 56px;
        height: 56px;
      }
      .ks-ai-panel {
        width: calc(100vw - 32px);
        height: calc(100vh - 100px);
        max-height: calc(100vh - 100px);
        left: 50%;
        transform: translate(-50%, -50%) scale(0.96);
      }
      .ks-ai-panel.is-open {
        transform: translate(-50%, -50%) scale(1);
      }
      .ks-ai-settings-grid {
        grid-template-columns: 1fr;
      }
      .ks-ai-actions {
        grid-template-columns: 1fr;
      }
      .ks-ai-actions-divider { grid-column: 1; }
    }
    @media (max-width: 560px), (max-height: 540px) {
      .ks-ai-panel { width: calc(100vw - 16px); max-width: 100vw; height: 96dvh; max-height: 96dvh; }
      .ks-ai-header, .ks-ai-input-area, .ks-ai-chat { padding: 10px; }
      .ks-ai-video { margin: 0 10px; gap: 9px; padding: 8px; }
      .ks-ai-video-title { font-size: 13px; -webkit-line-clamp: 1; }
      .ks-ai-video-link, .ks-ai-video-status { font-size: 11px; }
      #ks-ai-channel:not([hidden]), .ks-ai-provider-badge { display: none; }
      .ks-ai-prompts { flex-wrap: nowrap; overflow-x: auto; margin-bottom: 9px; gap: 5px; }
      #ks-ai-root[dir="ltr"] .ks-ai-prompts { justify-content: flex-start; }
      .ks-ai-prompts button { white-space: nowrap; font-size: 12px; padding: 4px 8px; }
      .ks-ai-msg { max-width: 95%; }
      .ks-ai-input-row { gap: 6px; }
    }
    .ks-ai-settings:not([hidden]) { position: absolute; inset: 60px 0 0; max-height: none; background: #1c1c1e; z-index: 3; }
  `;

  (document.head || document.documentElement).appendChild(style);
  (document.body || document.documentElement).appendChild(root);

  aiUi = {
    root,
    panel: root.querySelector('#ks-ai-panel'),
    backdrop: root.querySelector('#ks-ai-backdrop'),
    fab: root.querySelector('#ks-ai-fab'),
    close: root.querySelector('#ks-ai-close'),
    providerBadge: root.querySelector('#ks-ai-provider-badge'),
    model: root.querySelector('#ks-ai-model'),
    refreshModels: root.querySelector('#ks-ai-refresh-models'),
    settingsToggle: root.querySelector('#ks-ai-settings-toggle'),
    settingsPanel: root.querySelector('#ks-ai-settings'),
    provider: root.querySelector('#ks-ai-provider'),
    apiKey: root.querySelector('#ks-ai-key'),
    g4fKey: root.querySelector('#ks-ai-g4f-key'),
    baseUrl: root.querySelector('#ks-ai-base'),
    imageProvider: root.querySelector('#ks-ai-image-provider'),
    imageModel: root.querySelector('#ks-ai-image-model'),
    geminiKey: root.querySelector('#ks-ai-gemini-key'),
    save: root.querySelector('#ks-ai-save'),
    settingsStatus: root.querySelector('#ks-ai-settings-status'),
    context: root.querySelector('#ks-ai-context'),
    outputLanguage: root.querySelector('#ks-ai-lang'),
    transcriptStatus: root.querySelector('#ks-ai-transcript-status'),
    channel: root.querySelector('#ks-ai-channel'),
    videoTitle: root.querySelector('#ks-ai-video-title'),
    videoLink: root.querySelector('#ks-ai-video-link'),
    videoThumbWrap: root.querySelector('#ks-ai-video-thumb-wrap'),
    videoThumb: root.querySelector('#ks-ai-video-thumb'),
    chat: root.querySelector('#ks-ai-chat'),
    actionStatus: root.querySelector('#ks-ai-action-status'),
    input: root.querySelector('#ks-ai-input'),
    send: root.querySelector('#ks-ai-send'),
    plus: root.querySelector('#ks-ai-plus'),
    actions: root.querySelector('#ks-ai-actions'),
    actionSummary: root.querySelector('#ks-ai-summary'),
    actionImageGenerate: root.querySelector('#ks-ai-image-generate'),
    actionImageAnalyze: root.querySelector('#ks-ai-image-analyze'),
    loadTranscript: root.querySelector('#ks-ai-load'),
    clear: root.querySelector('#ks-ai-clear'),
    imageInput: root.querySelector('#ks-ai-image-input')
  };

  aiUi.fab.addEventListener('click', () => toggleAiPanel());
  aiUi.close.addEventListener('click', () => toggleAiPanel(false));
  aiUi.backdrop?.addEventListener('click', () => toggleAiPanel(false));
  aiUi.settingsToggle.addEventListener('click', () => {
    const nextState = aiUi.settingsPanel.hasAttribute('hidden');
    if (nextState) {
      aiUi.settingsPanel.removeAttribute('hidden');
    } else {
      aiUi.settingsPanel.setAttribute('hidden', '');
    }
  });
  aiUi.refreshModels.addEventListener('click', () => {
    refreshModelsForProvider(aiUi.provider.value, readAiSettingsFromUi(), aiUi.model.value);
  });
  aiUi.save.addEventListener('click', () => {
    const settingsToSave = readAiSettingsFromUi();
    saveAiSettings(settingsToSave);
    setAiSettingsStatus('Settings saved.', 'success');
    refreshModelsForProvider(settingsToSave.provider, settingsToSave, settingsToSave.model);
    refreshImageModelsForProvider(settingsToSave.imageProvider, settingsToSave, settingsToSave.imageModel);
  });
  aiUi.loadTranscript.addEventListener('click', () => {
    loadAiTranscript(true);
  });
  aiUi.actionSummary.addEventListener('click', () => {
    toggleAiActionsMenu(false);
    runAiSummary();
  });
  aiUi.actionImageGenerate.addEventListener('click', () => {
    toggleAiActionsMenu(false);
    runAiImageGenerate();
  });
  aiUi.actionImageAnalyze.addEventListener('click', () => {
    toggleAiActionsMenu(false);
    if (aiUi.imageInput) aiUi.imageInput.click();
  });
  aiUi.clear.addEventListener('click', () => {
    clearAiChat();
    setAiOutput('');
    setAiStatus('Chat cleared.', 'success');
  });
  aiUi.provider.addEventListener('change', () => {
    aiUi.model.value = AI_MODEL_AUTO;
    updateAiProviderFields();
    const settingsToSave = readAiSettingsFromUi();
    saveAiSettings(settingsToSave);
    refreshModelsForProvider(settingsToSave.provider, settingsToSave, settingsToSave.model);
  });
  aiUi.g4fKey.addEventListener('change', () => {
    const prefs = readAiSettingsFromUi();
    saveAiSettings(prefs);
    refreshModelsForProvider(prefs.provider, prefs, prefs.model);
  });
  aiUi.apiKey.addEventListener('change', () => {
    const settingsToSave = readAiSettingsFromUi();
    saveAiSettings(settingsToSave);
    refreshModelsForProvider(settingsToSave.provider, settingsToSave, settingsToSave.model);
    const imageProvider = settingsToSave.imageProvider;
    if (imageProvider === 'openai' || imageProvider === AI_IMAGE_PROVIDER_AUTO) {
      refreshImageModelsForProvider(imageProvider, settingsToSave, settingsToSave.imageModel);
    }
  });
  aiUi.baseUrl.addEventListener('change', () => {
    const settingsToSave = readAiSettingsFromUi();
    saveAiSettings(settingsToSave);
    if (settingsToSave.provider === 'custom') {
      refreshModelsForProvider(settingsToSave.provider, settingsToSave, settingsToSave.model);
    }
  });
  aiUi.imageProvider.addEventListener('change', () => {
    updateAiImageProviderFields();
    const settingsToSave = readAiSettingsFromUi();
    saveAiSettings(settingsToSave);
    refreshImageModelsForProvider(settingsToSave.imageProvider, settingsToSave, settingsToSave.imageModel);
  });
  aiUi.model.addEventListener('change', () => {
    const settingsToSave = readAiSettingsFromUi();
    saveAiSettings(settingsToSave);
  });
  aiUi.imageModel.addEventListener('change', () => {
    const settingsToSave = readAiSettingsFromUi();
    saveAiSettings(settingsToSave);
  });
  aiUi.geminiKey.addEventListener('change', () => {
    const settingsToSave = readAiSettingsFromUi();
    saveAiSettings(settingsToSave);
    const imageProvider = settingsToSave.imageProvider;
    if (imageProvider === 'gemini' || imageProvider === AI_IMAGE_PROVIDER_AUTO) {
      refreshImageModelsForProvider(imageProvider, settingsToSave, settingsToSave.imageModel);
    }
  });
  aiUi.plus.addEventListener('click', () => toggleAiActionsMenu());
  root.querySelectorAll('.ks-ai-prompts button').forEach(button => {
    button.addEventListener('click', () => runAiChat(button.textContent));
  });
  aiUi.send.addEventListener('click', () => runAiChat());
  aiUi.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      runAiChat();
    }
  });
  aiUi.imageInput.addEventListener('change', () => {
    const file = aiUi.imageInput?.files?.[0];
    if (file) {
      runAiImageAnalyze(file);
    }
    aiUi.imageInput.value = '';
  });

  populateAiOptions();
  loadAiSettings().then((settingsToLoad) => {
    applyAiSettingsToUi(settingsToLoad);
  });
}

function removeAiUi() {
  if (!aiUi?.root) return;
  const style = document.getElementById('ks-ai-style');
  if (style) style.remove();
  aiUi.root.remove();
  aiUi = null;
}

function toggleAiPanel(open) {
  if (!aiUi?.panel) return;
  const shouldOpen = open ?? !aiUi.panel.classList.contains('is-open');
  aiUi.panel.classList.toggle('is-open', shouldOpen);
  aiUi.backdrop?.classList.toggle('is-open', shouldOpen);
  aiUi.panel.setAttribute('aria-hidden', String(!shouldOpen));
  if (shouldOpen) {
    toggleAiActionsMenu(false);
    aiUi.input?.focus();
    loadAiTranscript(false);
  }
}

function toggleAiActionsMenu(open) {
  if (!aiUi?.actions) return;
  const shouldOpen = open ?? !aiUi.actions.classList.contains('is-open');
  aiUi.actions.classList.toggle('is-open', shouldOpen);
  aiUi.actions.setAttribute('aria-hidden', String(!shouldOpen));
}

function populateAiOptions() {
  if (!aiUi) return;
  aiUi.provider.innerHTML = '';
  AI_PROVIDERS.forEach((provider) => {
    const option = document.createElement('option');
    option.value = provider.id;
    option.textContent = provider.label;
    aiUi.provider.appendChild(option);
  });

  aiUi.imageProvider.innerHTML = '';
  AI_IMAGE_PROVIDERS.forEach((provider) => {
    const option = document.createElement('option');
    option.value = provider.id;
    option.textContent = provider.label;
    aiUi.imageProvider.appendChild(option);
  });
  updateImageModelSelectOptions([], AI_IMAGE_MODEL_AUTO);

  aiUi.outputLanguage.innerHTML = '';
  AI_LANGUAGE_OPTIONS.forEach((item) => {
    const option = document.createElement('option');
    option.value = item.value;
    option.textContent = item.label;
    aiUi.outputLanguage.appendChild(option);
  });
}

function updateModelSelectOptions(models, selectedModel) {
  if (!aiUi) return;
  const t = getAiUiLang();
  const uniqueModels = dedupeList(models || []).filter(model => model !== AI_MODEL_AUTO);
  aiUi.model.innerHTML = '';
  const autoOption = document.createElement('option');
  autoOption.value = AI_MODEL_AUTO;
  autoOption.textContent = t.autoModels;
  aiUi.model.appendChild(autoOption);

  uniqueModels.forEach((model) => {
    const option = document.createElement('option');
    option.value = model;
    option.textContent = model;
    aiUi.model.appendChild(option);
  });

  if (selectedModel && selectedModel !== AI_MODEL_AUTO && !uniqueModels.includes(selectedModel)) {
    const option = document.createElement('option');
    option.value = selectedModel;
    option.textContent = selectedModel;
    aiUi.model.appendChild(option);
  }

  const targetValue = selectedModel && (selectedModel === AI_MODEL_AUTO || uniqueModels.includes(selectedModel))
    ? selectedModel
    : AI_MODEL_AUTO;
  aiUi.model.value = targetValue;
}

function isImagenModel(modelId) {
  return /imagen|image/i.test(String(modelId || ''));
}

function updateImageModelSelectOptions(models, selectedModel) {
  if (!aiUi) return;
  const uniqueModels = dedupeList(models || []);
  aiUi.imageModel.innerHTML = '';
  const autoOption = document.createElement('option');
  autoOption.value = AI_IMAGE_MODEL_AUTO;
  autoOption.textContent = 'Auto (best available)';
  aiUi.imageModel.appendChild(autoOption);

  uniqueModels.forEach((model) => {
    const option = document.createElement('option');
    option.value = model;
    option.textContent = model;
    aiUi.imageModel.appendChild(option);
  });

  if (selectedModel && selectedModel !== AI_IMAGE_MODEL_AUTO && !uniqueModels.includes(selectedModel)) {
    const option = document.createElement('option');
    option.value = selectedModel;
    option.textContent = selectedModel;
    aiUi.imageModel.appendChild(option);
  }

  const targetValue = selectedModel && (selectedModel === AI_IMAGE_MODEL_AUTO || uniqueModels.includes(selectedModel))
    ? selectedModel
    : AI_IMAGE_MODEL_AUTO;
  aiUi.imageModel.value = targetValue;
}

async function refreshImageModelsForProvider(providerId, settingsToUse, selectedModel) {
  if (!aiUi) return;
  setAiSettingsStatus('Loading image models...');
  const models = await fetchImageModelsForProvider(providerId, settingsToUse);
  aiState.imageModelsByProvider[providerId] = models;
  updateImageModelSelectOptions(models, selectedModel || settingsToUse.imageModel);
  if (models.length > 0) {
    setAiSettingsStatus(`Image models loaded (${models.length}).`, 'success');
  } else {
    setAiSettingsStatus('Using default image model.', 'info');
  }
}

async function refreshModelsForProvider(providerId, settingsToUse, selectedModel) {
  if (!aiUi) return;
  setAiSettingsStatus('Loading models...');
  const models = await fetchModelsForProvider(providerId, settingsToUse);
  if (!aiUi || aiUi.provider.value !== providerId) return;
  aiState.modelsByProvider[providerId] = models;
  updateModelSelectOptions(models, selectedModel || settingsToUse.model);
  if (models.length > 0) {
    setAiSettingsStatus(`Models loaded (${models.length}).`, 'success');
  } else {
    setAiSettingsStatus('Using default model.', 'info');
  }
}

function applyAiSettingsToUi(settingsToUse) {
  if (!aiUi) return;
  aiUi.provider.value = settingsToUse.provider;
  aiUi.model.value = settingsToUse.model;
  aiUi.g4fKey.value = settingsToUse.g4fKey || '';
  aiUi.apiKey.value = settingsToUse.apiKey;
  aiUi.baseUrl.value = settingsToUse.baseUrl;
  aiUi.imageProvider.value = settingsToUse.imageProvider || AI_IMAGE_PROVIDER_AUTO;
  aiUi.imageModel.value = settingsToUse.imageModel || AI_IMAGE_MODEL_AUTO;
  aiUi.geminiKey.value = settingsToUse.geminiKey || '';
  aiUi.outputLanguage.value = settingsToUse.outputLanguage;
  aiUi.context.value = settingsToUse.contextMode;

  // Apply RTL for Arabic and Kurdish
  const isRtl = getAiUiLang() !== AI_UI_LANG.en;
  aiUi.root.setAttribute('dir', isRtl ? 'rtl' : 'ltr');

  // Update UI translations
  updateAiUiTranslations();

  updateAiProviderFields();
  updateAiImageProviderFields();
  refreshModelsForProvider(settingsToUse.provider, settingsToUse, settingsToUse.model);
  refreshImageModelsForProvider(settingsToUse.imageProvider || AI_IMAGE_PROVIDER_AUTO, settingsToUse, settingsToUse.imageModel);
}

// Update UI text based on current language
function updateAiUiTranslations() {
  if (!aiUi) return;
  const t = getAiUiLang();

  // Update placeholders and labels
  if (aiUi.input) aiUi.input.placeholder = t.askAboutVideo;

  // Update buttons with data attributes
  const refreshBtn = aiUi.root.querySelector('#ks-ai-refresh-models');
  if (refreshBtn) refreshBtn.title = t.refreshModels;

  const settingsToggle = aiUi.root.querySelector('#ks-ai-settings-toggle');
  if (settingsToggle) settingsToggle.title = t.settings;

  const closeBtn = aiUi.root.querySelector('#ks-ai-close');
  if (closeBtn) closeBtn.setAttribute('aria-label', t.close);
}

function readAiSettingsFromUi() {
  return {
    enabled: aiEnabled,
    provider: aiUi.provider.value,
    model: aiUi.model.value,
    apiKey: aiUi.apiKey.value.trim(),
    g4fKey: aiUi.g4fKey.value.trim(),
    baseUrl: aiUi.baseUrl.value.trim(),
    imageProvider: aiUi.imageProvider.value,
    imageModel: (aiUi.imageModel.value || AI_IMAGE_MODEL_AUTO).trim(),
    geminiKey: aiUi.geminiKey.value.trim(),
    outputLanguage: aiUi.outputLanguage.value,
    contextMode: aiUi.context.value
  };
}

function updateAiProviderFields() {
  if (!aiUi) return;
  const providerId = aiUi.provider.value;
  const provider = getProviderById(providerId);
  if (!provider) return;
  const isAuto = providerId === AI_PROVIDER_AUTO;
  aiUi.providerBadge.textContent = provider.label;
  aiUi.g4fKey.parentElement.style.display = isAuto || providerId === 'g4f' ? '' : 'none';
  aiUi.root.querySelector('#ks-ai-api-section').style.display = providerId === 'g4f' ? 'none' : '';
  const isCustom = providerId === 'custom';
  aiUi.baseUrl.disabled = !isAuto && !isCustom;
  aiUi.apiKey.disabled = (!isAuto && !isCustom && !provider.requiresKey);
}

function updateAiImageProviderFields() {
  if (!aiUi) return;
  const providerId = aiUi.imageProvider.value;
  const isAuto = providerId === 'auto';
  const isOpenAi = providerId === 'openai';
  const isGemini = providerId === 'gemini';
  aiUi.imageModel.disabled = false;
  aiUi.geminiKey.disabled = !isAuto && !isGemini;
  if (isOpenAi) {
    aiUi.geminiKey.disabled = true;
  }
  if (providerId === 'pollinations') {
    aiUi.imageModel.disabled = false;
    aiUi.geminiKey.disabled = true;
  }
}

function setModelToAuto() {
  if (!aiUi) return;
  aiUi.model.value = AI_MODEL_AUTO;
  const settingsToSave = readAiSettingsFromUi();
  saveAiSettings(settingsToSave);
  setAiStatus('Model set to auto.', 'success');
}

function setAiStatus(text, type = 'info') {
  if (!aiUi) return;
  if (!text) {
    aiUi.actionStatus.textContent = '';
    aiUi.actionStatus.className = 'ks-ai-status';
    return;
  }
  aiUi.actionStatus.textContent = text;
  aiUi.actionStatus.className = 'ks-ai-status';
  if (type === 'error') aiUi.actionStatus.classList.add('is-error');
  if (type === 'success') aiUi.actionStatus.classList.add('is-success');
}

function setAiSettingsStatus(text, type = 'info') {
  if (!aiUi) return;
  if (!text) {
    aiUi.settingsStatus.textContent = '';
    return;
  }
  const t = getAiUiLang();
  const prefixes = {
    error: '❌ ',
    success: '✅ ',
    info: 'ℹ️ '
  };
  aiUi.settingsStatus.textContent = (prefixes[type] || '') + text;
}

function setAiTranscriptStatus(text) {
  if (!aiUi) return;
  aiUi.transcriptStatus.classList.toggle('is-ready', text.startsWith(getAiUiLang().captionsLoaded));
  aiUi.transcriptStatus.textContent = text;
}

function setAiBusy(isBusy) {
  if (!aiUi) return;
  const buttons = [
    aiUi.loadTranscript,
    aiUi.actionSummary,
    aiUi.actionImageGenerate,
    aiUi.actionImageAnalyze,
    aiUi.clear,
    aiUi.send,
    aiUi.plus,
    ...aiUi.root.querySelectorAll('.ks-ai-prompts button, .ks-ai-retry')
  ];
  buttons.forEach((button) => {
    button.disabled = isBusy;
    button.style.opacity = isBusy ? '0.6' : '1';
  });
  aiUi.input.disabled = isBusy;
}

function setAiOutput(text) {
  aiState.lastOutput = text || '';
}

function clearAiChat() {
  if (!aiUi) return;
  aiUi.chat.innerHTML = '';
  aiState.lastOutput = '';
  aiState.noTranscriptNotice = false;
}

function scrollChatToBottom() {
  if (!aiUi?.chat) return;
  aiUi.chat.scrollTop = aiUi.chat.scrollHeight;
}

function formatChatTime(date = new Date()) {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(date);
  } catch {
    const h = String(date.getHours()).padStart(2, '0');
    const m = String(date.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }
}

function createMessageMeta(role) {
  const meta = document.createElement('div');
  meta.className = 'ks-ai-msg__meta';
  const roleLabel = document.createElement('span');
  roleLabel.className = 'ks-ai-role';
  roleLabel.textContent = role === 'user' ? getAiUiLang().you : role === 'assistant' ? 'AI' : 'System';
  const time = document.createElement('span');
  time.textContent = formatChatTime();
  meta.appendChild(roleLabel);
  meta.appendChild(time);
  return meta;
}

function appendTextWithLinks(container, text) {
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = String(text || '').split(urlRegex);
  parts.forEach((part) => {
    if (!part) return;
    if (urlRegex.test(part)) {
      const link = document.createElement('a');
      link.href = part;
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.textContent = part;
      container.appendChild(link);
      return;
    }
    const lines = part.split('\n');
    lines.forEach((line, index) => {
      container.appendChild(document.createTextNode(line));
      if (index < lines.length - 1) container.appendChild(document.createElement('br'));
    });
  });
}

function renderMessageContent(container, text) {
  // Use markdown parser for rich formatting
  const html = parseMarkdown(text);
  container.innerHTML = html;
}

function appendChatMessage(role, text, options = {}) {
  if (!aiUi) return null;
  const message = document.createElement('div');
  message.className = `ks-ai-msg ks-ai-msg--${role}`;
  message.setAttribute('dir', 'auto');
  if (!options.hideMeta && role === 'user') {
    message.appendChild(createMessageMeta(role));
  }
  const content = document.createElement('div');
  content.className = 'ks-ai-msg__content';
  if (options.typing) {
    message.classList.add('is-typing');
    const dots = document.createElement('span');
    dots.className = 'ks-ai-typing-dots';
    dots.innerHTML = '<span></span><span></span><span></span>';
    content.appendChild(dots);
  } else if (options.html) {
    content.innerHTML = options.html;
  } else {
    renderMessageContent(content, text);
  }
  message.appendChild(content);
  if (role === 'assistant' && !options.typing) {
    const t = getAiUiLang();
    const tools = document.createElement('div');
    tools.className = 'ks-ai-reply-tools';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.title = t.copy;
    copy.setAttribute('aria-label', t.copy);
    copy.className = 'ks-ai-copy';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(content.innerText);
        copy.classList.add('is-copied');
        copy.title = t.copied;
        setTimeout(() => {
          copy.classList.remove('is-copied');
          copy.title = t.copy;
        }, 1500);
      } catch {
        setAiStatus(t.copyFailed, 'error');
      }
    });
    tools.appendChild(copy);
    if (options.question) {
      const retry = document.createElement('button');
      retry.className = 'ks-ai-retry';
      retry.type = 'button';
      retry.title = t.retry;
      retry.setAttribute('aria-label', t.retry);
      retry.textContent = '↻';
      retry.addEventListener('click', () => runAiChat(options.question, message));
      tools.appendChild(retry);
    }
    message.appendChild(tools);
  }
  aiUi.chat.appendChild(message);
  scrollChatToBottom();
  return message;
}

function appendImageMessage(role, imageUrl, caption) {
  if (!aiUi || !imageUrl) return null;
  const message = document.createElement('div');
  message.className = `ks-ai-msg ks-ai-msg--${role}`;
  message.setAttribute('dir', 'auto');
  message.appendChild(createMessageMeta(role));
  const content = document.createElement('div');
  content.className = 'ks-ai-msg__content';
  const img = document.createElement('img');
  img.src = imageUrl;
  img.alt = caption || 'Image';
  img.style.width = '100%';
  img.style.borderRadius = '10px';
  img.style.display = 'block';
  const label = document.createElement('div');
  label.textContent = caption || '';
  label.style.marginTop = '6px';
  label.style.fontSize = '0.75rem';
  label.style.color = 'var(--ks-ai-muted)';
  content.appendChild(img);
  if (caption) content.appendChild(label);
  message.appendChild(content);
  aiUi.chat.appendChild(message);
  scrollChatToBottom();
  return message;
}

function appendSystemMessage(text, action) {
  if (!aiUi) return null;
  const message = document.createElement('div');
  message.className = 'ks-ai-msg ks-ai-msg--system';
  message.setAttribute('dir', 'auto');
  message.appendChild(createMessageMeta('system'));
  const textNode = document.createElement('div');
  textNode.className = 'ks-ai-msg__content';
  renderMessageContent(textNode, text);
  message.appendChild(textNode);
  if (action?.label && action?.onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action.label;
    button.addEventListener('click', action.onClick);
    message.appendChild(button);
  }
  aiUi.chat.appendChild(message);
  scrollChatToBottom();
  return message;
}

function appendTypingMessage() {
  return appendChatMessage('assistant', '', { typing: true });
}

function getMetaContent(selector) {
  const element = document.querySelector(selector);
  return element?.getAttribute('content')?.trim() || '';
}

function getWatchPageVideoId() {
  const params = new URLSearchParams(window.location.search);
  return params.get('v');
}

function getInlinePreviewPlayerRoot() {
  return document.querySelector('#video-preview #inline-preview-player.html5-video-player');
}

function getInlinePreviewVideoId() {
  const previewRoot = getInlinePreviewPlayerRoot();
  const href = previewRoot?.querySelector('.ytp-title-link[href*="watch"]')?.getAttribute('href') || '';
  return extractVideoIdFromUrl(href);
}

function getYouTubeVideoId() {
  const watchId = getWatchPageVideoId();
  if (watchId) return watchId;
  const inlinePreviewId = getInlinePreviewVideoId();
  if (inlinePreviewId) return inlinePreviewId;
  if (hoverVideoId) return hoverVideoId;
  return null;
}

function extractVideoIdFromUrl(url) {
  try {
    const parsed = new URL(url, window.location.href);
    const v = parsed.searchParams.get('v');
    if (v) return v;
    const match = parsed.pathname.match(/\/(shorts|embed)\/([^/?]+)/);
    if (match) return match[2];
  } catch {
  }
  return '';
}

function setHoverPreviewContext(videoId, videoEl, cardEl = null) {
  if (!videoId) return;
  if (!videoEl) {
    videoEl = findHoverPreviewVideo(cardEl) || null;
  }
  if (hoverVideoId === videoId && hoverVideoElement === videoEl && hoverCardElement === cardEl) return;
  hoverVideoId = videoId;
  hoverVideoElement = videoEl || hoverVideoElement;
  hoverCardElement = cardEl || videoEl.closest('ytd-rich-item-renderer, ytd-rich-grid-media, ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer');
  if (videoEl) {
    activeVideo = videoEl;
  }
  if (hoverPreviewTimer) clearTimeout(hoverPreviewTimer);
  if (videoEl) {
    hoverPreviewTimer = setTimeout(() => {
      if (!getWatchPageVideoId() && hoverVideoId === videoId) {
        main();
      }
    }, 200);
  }
}

function clearHoverPreviewContext(expectedCard = null) {
  if (expectedCard && hoverCardElement && expectedCard !== hoverCardElement) {
    return;
  }
  hoverVideoId = null;
  hoverVideoElement = null;
  hoverCardElement = null;
  if (hoverPreviewTimer) {
    clearTimeout(hoverPreviewTimer);
    hoverPreviewTimer = null;
  }
  if (!getWatchPageVideoId()) {
    subtitleFetchRequestId++;
    if (subtitleIntervalId) {
      clearInterval(subtitleIntervalId);
      subtitleIntervalId = null;
    }
    const box = document.getElementById('ckb-subtitle');
    if (box) box.remove();
    subtitles = null;
    subtitlesAreTranslated = false;
    activeVideo = null;
  }
}

function findHoverPreviewVideo(card) {
  const previewRoot = getInlinePreviewPlayerRoot();
  const previewVideo = previewRoot?.querySelector('video.html5-main-video') || previewRoot?.querySelector('video');
  if (previewVideo) return previewVideo;
  if (!card) return null;
  return card.querySelector('video') ||
    card.querySelector('ytd-moving-thumbnail-renderer video') ||
    card.querySelector('yt-image video');
}

function getHoverSubtitleContainer() {
  if (!hoverCardElement || !hoverCardElement.isConnected) return null;
  return hoverCardElement.querySelector('#dismissible') ||
    hoverCardElement.querySelector('ytd-thumbnail') ||
    hoverCardElement.querySelector('a#thumbnail') ||
    hoverCardElement.querySelector('#thumbnail') ||
    hoverCardElement;
}

function initHoverPreviewSupport() {
  if (!window.location.hostname.includes('youtube.com')) return;
  if (initHoverPreviewSupport._initialized) return;
  initHoverPreviewSupport._initialized = true;

  document.addEventListener('mouseover', (event) => {
    if (!settings.translationEnabled) return;
    if (getWatchPageVideoId()) return;
    const target = event.target;
    const card = target?.closest?.(
      'ytd-rich-item-renderer, ytd-rich-grid-media, ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer'
    );
    if (!card) return;
    const anchor = card.querySelector('a#thumbnail[href*="watch"]') || card.querySelector('a[href*="watch"]');
    const videoId = extractVideoIdFromUrl(anchor?.href || '');
    if (!videoId) return;
    let videoEl = findHoverPreviewVideo(card);
    if (!videoEl) {
      // On search/results pages preview video is created lazily; retry briefly.
      setHoverPreviewContext(videoId, null, card);
      let tries = 0;
      const retry = setInterval(() => {
        tries += 1;
        videoEl = findHoverPreviewVideo(card);
        if (videoEl) {
          clearInterval(retry);
          setHoverPreviewContext(videoId, videoEl, card);
        } else if (tries >= 12 || hoverCardElement !== card) {
          clearInterval(retry);
        }
      }, 150);
      return;
    }
    setHoverPreviewContext(videoId, videoEl, card);
    if (!card.__kcfsHoverBound) {
      card.__kcfsHoverBound = true;
      card.addEventListener('mouseleave', (ev) => {
        if (ev?.relatedTarget && card.contains(ev.relatedTarget)) return;
        const previewHost = document.querySelector('#video-preview');
        if (previewHost && ev?.relatedTarget && previewHost.contains(ev.relatedTarget)) return;
        if (!getWatchPageVideoId()) {
          clearHoverPreviewContext(card);
        }
      });
    }
  });
}

function getVideoMetadata() {
  const hostname = window.location.hostname;
  const url = window.location.href;
  const metaTitle = getMetaContent('meta[property="og:title"]') || getMetaContent('meta[name="title"]');
  const title = metaTitle || getCurrentTitle() || document.title || 'Video';
  let thumbnail = getMetaContent('meta[property="og:image"]') || getMetaContent('meta[name="twitter:image"]');
  if (hostname.includes('youtube.com')) {
    const videoId = getYouTubeVideoId();
    if (videoId) {
      thumbnail = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    }
  }
  return {
    title: title.trim(),
    channel: document.querySelector('ytd-watch-metadata #channel-name a')?.textContent.trim()
      || getMetaContent('meta[name="author"]') || getMetaContent('meta[property="og:site_name"]'),
    url,
    thumbnail
  };
}

function updateVideoHeader(info) {
  if (!aiUi) return;
  aiUi.channel.textContent = info?.channel || '';
  aiUi.channel.hidden = !info?.channel;
  aiUi.videoTitle.textContent = info?.title || 'Video';
  if (info?.url) {
    aiUi.videoLink.href = info.url;
    aiUi.videoLink.style.display = 'inline';
  } else {
    aiUi.videoLink.style.display = 'none';
  }
  if (info?.thumbnail) {
    aiUi.videoThumb.src = info.thumbnail;
    aiUi.videoThumbWrap.style.display = 'block';
  } else {
    aiUi.videoThumb.removeAttribute('src');
    aiUi.videoThumbWrap.style.display = 'none';
  }
}

function resetAiStateForNewVideo() {
  aiState.subtitles = null;
  aiState.videoInfo = null;
  aiState.lastOutput = '';
  aiState.noTranscriptNotice = false;
  aiState.lastAction = null;
  aiState.lastVideoUrl = window.location.href;
  // Abandon any transcript load still running for the previous video.
  aiState.generation++;
  aiState.isLoadingTranscript = false;
  if (aiUi) {
    clearAiChat();
    setAiTranscriptStatus(`${getAiUiLang().noTranscript} ⏳`);
    updateVideoHeader(getVideoMetadata());
    if (aiUi.panel?.classList.contains('is-open')) {
      loadAiTranscript(true);
    }
  }
}

async function loadAiTranscript(force = false) {
  if (!aiUi) return null;
  if (aiState.isLoadingTranscript) return aiState.subtitles;
  const currentUrl = window.location.href;
  if (!force && aiState.subtitles && aiState.lastVideoUrl === currentUrl) {
    return aiState.subtitles;
  }

  aiState.isLoadingTranscript = true;
  const generation = aiState.generation;
  const t = getAiUiLang();
  setAiTranscriptStatus(`${t.loadingCaptions} ⏳`);
  setAiStatus(t.loadingCaptions);
  const info = getVideoMetadata();
  aiState.videoInfo = info;
  aiState.lastVideoUrl = currentUrl;
  updateVideoHeader(info);


  try {
    const loaded = (subtitles && subtitles.length) ? subtitles : await loadSubtitlesOnly();
    if (generation !== aiState.generation) return null;
    if (!loaded || loaded.length === 0) {
      setAiTranscriptStatus(`${t.noTranscript} ⏳`);
      if (!aiState.noTranscriptNotice) {
        appendSystemMessage(t.noTranscript);
        aiState.noTranscriptNotice = true;
      }
      setAiStatus(t.noTranscript, 'error');
      aiState.subtitles = null;
      return null;
    }
    aiState.subtitles = loaded;
    setAiTranscriptStatus(`${t.captionsLoaded} (${loaded.length})`);
    setAiStatus('');
    return loaded;
  } catch (error) {
    if (generation !== aiState.generation) return null;
    setAiTranscriptStatus(`${t.noTranscript} ⏳`);
    setAiStatus(t.captionLoadFailed, 'error');
    return null;
  } finally {
    if (generation === aiState.generation) aiState.isLoadingTranscript = false;
  }
}

function buildTranscriptText(list, maxChars = 0) {
  const seen = new Set();
  let output = '';
  list.forEach((item) => {
    const text = normalizeSubtitleText(item?.text);
    if (!text || seen.has(text)) return;
    seen.add(text);
    if (maxChars && output.length + text.length + 1 > maxChars) return;
    output += output ? `\n${text}` : text;
  });
  return output;
}

function selectRelevantLines(list, question, maxChars = 8000) {
  const normalizedQuestion = normalizeSubtitleText(question).toLowerCase();
  const tokens = normalizedQuestion
    .split(/[^a-z0-9\u0600-\u06FF]+/i)
    .filter((token) => token.length > 2);

  if (tokens.length === 0) {
    return buildTranscriptText(list, maxChars);
  }

  const hits = new Set();
  list.forEach((item, index) => {
    const text = normalizeSubtitleText(item?.text).toLowerCase();
    if (!text) return;
    if (tokens.some((token) => text.includes(token))) {
      hits.add(index);
    }
  });

  if (hits.size === 0) {
    return buildTranscriptText(list, maxChars);
  }

  const expanded = new Set();
  hits.forEach((index) => {
    for (let i = index - 1; i <= index + 1; i++) {
      if (i >= 0 && i < list.length) expanded.add(i);
    }
  });

  let output = '';
  Array.from(expanded).sort((a, b) => a - b).forEach((index) => {
    const item = list[index];
    const text = normalizeSubtitleText(item?.text);
    if (!text) return;
    const line = text;
    if (maxChars && output.length + line.length + 1 > maxChars) return;
    output += output ? `\n${line}` : line;
  });
  return output;
}

function chunkTranscript(text, chunkSize = 6000) {
  const lines = text.split('\n');
  const chunks = [];
  let buffer = '';
  lines.forEach((line) => {
    if (!line) return;
    if (buffer.length + line.length + 1 > chunkSize) {
      if (buffer) chunks.push(buffer);
      buffer = line;
    } else {
      buffer += buffer ? `\n${line}` : line;
    }
  });
  if (buffer) chunks.push(buffer);
  return chunks;
}

function extractContent(data) {
  if (!data) return '';
  if (data.choices && data.choices.length > 0) {
    const choice = data.choices[0];
    const message = choice.message || choice.delta;
    if (message?.content) return message.content;
    if (message?.text) return message.text;
  }
  if (data.response) return `${data.response}`;
  if (data.message?.content) return data.message.content;
  if (Array.isArray(data.output)) {
    return data.output
      .map((item) => item?.content?.[0]?.text || item?.text || '')
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function parseModelList(data) {
  if (!data) return [];
  const extractModelId = (item) => {
    if (!item) return '';
    if (typeof item === 'string') return item;
    // Handle Pollinations format: { name: 'model-id', ... }
    return item.id || item.name || item.model || '';
  };
  // Handle array directly
  if (Array.isArray(data)) {
    return data.map(extractModelId).filter(Boolean);
  }
  // Handle OpenAI format: { data: [...] }
  if (Array.isArray(data.data)) {
    return data.data.map(extractModelId).filter(Boolean);
  }
  // Handle common alternatives
  if (Array.isArray(data.models)) {
    return data.models.map(extractModelId).filter(Boolean);
  }
  if (Array.isArray(data.result)) {
    return data.result.map(extractModelId).filter(Boolean);
  }
  // Handle object with model IDs as keys
  if (typeof data === 'object' && !Array.isArray(data)) {
    const keys = Object.keys(data);
    // If keys look like model IDs, use them
    if (keys.length > 0 && keys.some(k => k.includes('-') || k.includes('_'))) {
      return keys;
    }
  }
  return [];
}

function resolveImageModel(providerId, settingsToUse) {
  const selected = settingsToUse.imageModel;
  if (selected && selected !== AI_IMAGE_MODEL_AUTO) return selected;
  const stored = aiState.imageModelsByProvider[providerId] || [];
  if (stored.length > 0) return stored[0];
  if (providerId === 'openai') return DEFAULT_IMAGE_MODEL.openai;
  if (providerId === 'gemini') return DEFAULT_IMAGE_MODEL.gemini;
  if (providerId === 'pollinations') return DEFAULT_IMAGE_MODEL.pollinations;
  return DEFAULT_IMAGE_MODEL.openai;
}

function resolveGeminiImageGenerationModel(settingsToUse) {
  const selected = settingsToUse.imageModel;
  if (selected && selected !== AI_IMAGE_MODEL_AUTO && isImagenModel(selected)) {
    return selected;
  }
  const fallback = resolveImageModel('gemini', settingsToUse);
  return isImagenModel(fallback) ? fallback : DEFAULT_IMAGE_MODEL.gemini;
}

function resolveGeminiVisionModel(settingsToUse) {
  const selected = settingsToUse.imageModel;
  if (selected && selected !== AI_IMAGE_MODEL_AUTO && !isImagenModel(selected)) {
    return selected;
  }
  return 'gemini-1.5-flash';
}

function getImageProviderOrder(settingsToUse) {
  if (settingsToUse.imageProvider && settingsToUse.imageProvider !== 'auto') {
    return [settingsToUse.imageProvider];
  }
  const order = [];
  if (settingsToUse.apiKey) order.push('openai');
  if (settingsToUse.geminiKey) order.push('gemini');
  order.push('pollinations');
  return order;
}

function ensureImageKeysForProvider(providerId, settingsToUse) {
  if (providerId === 'openai' && !settingsToUse.apiKey) {
    throw new Error('OpenAI API key is required for this action.');
  }
  if (providerId === 'gemini' && !settingsToUse.geminiKey) {
    throw new Error('Gemini API key is required for this action.');
  }
}

async function callOpenAiImageGeneration(prompt, settingsToUse) {
  if (!settingsToUse.apiKey) throw new Error('OpenAI API key is required.');
  const response = await proxyFetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settingsToUse.apiKey}`
    },
    body: JSON.stringify({
      model: resolveImageModel('openai', settingsToUse),
      prompt,
      size: '1024x1024',
      response_format: 'url'
    })
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`OpenAI image error: ${text}`);
  }
  if (!response.ok) {
    const errorMessage = data?.error?.message || text;
    throw new Error(`OpenAI image error: ${errorMessage}`);
  }
  const url = data?.data?.[0]?.url;
  if (!url) throw new Error('No image URL returned.');
  return url;
}

async function callPollinationsImageGeneration(prompt) {
  const encoded = encodeURIComponent(prompt || '');
  return `https://image.pollinations.ai/prompt/${encoded}`;
}

async function callGeminiImageGeneration(prompt, settingsToUse) {
  if (!settingsToUse.geminiKey) throw new Error('Gemini API key is required.');
  const model = resolveGeminiImageGenerationModel(settingsToUse);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateImages?key=${settingsToUse.geminiKey}`;
  const response = await proxyFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: { text: prompt },
      safetySettings: [{ category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' }]
    })
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Gemini image error: ${text}`);
  }
  if (!response.ok) {
    const errorMessage = data?.error?.message || text;
    throw new Error(`Gemini image error: ${errorMessage}`);
  }
  const imageBytes = data?.generatedImages?.[0]?.bytesBase64Encoded;
  if (!imageBytes) {
    throw new Error('Gemini did not return an image.');
  }
  return `data:image/png;base64,${imageBytes}`;
}

async function callOpenAiImageAnalysis(question, dataUrl, settingsToUse) {
  if (!settingsToUse.apiKey) throw new Error('OpenAI API key is required.');
  const response = await proxyFetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settingsToUse.apiKey}`
    },
    body: JSON.stringify({
      model: resolveProviderModel('openai', settingsToUse),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: question },
            { type: 'image_url', image_url: { url: dataUrl } }
          ]
        }
      ]
    })
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`OpenAI vision error: ${text}`);
  }
  if (!response.ok) {
    const errorMessage = data?.error?.message || text;
    throw new Error(`OpenAI vision error: ${errorMessage}`);
  }
  const content = extractContent(data);
  if (!content) throw new Error('No response from OpenAI.');
  return content.trim();
}

async function callGeminiImageAnalysis(question, dataUrl, settingsToUse) {
  if (!settingsToUse.geminiKey) throw new Error('Gemini API key is required.');
  const model = resolveGeminiVisionModel(settingsToUse);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${settingsToUse.geminiKey}`;
  const base64 = dataUrl.split(',')[1] || '';
  const mime = dataUrl.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
  const response = await proxyFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { text: question },
            { inline_data: { mime_type: mime, data: base64 } }
          ]
        }
      ]
    })
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Gemini vision error: ${text}`);
  }
  if (!response.ok) {
    const errorMessage = data?.error?.message || text;
    throw new Error(`Gemini vision error: ${errorMessage}`);
  }
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const output = parts.map((part) => part?.text || '').join('\n').trim();
  if (!output) throw new Error('No response from Gemini.');
  return output;
}

function dedupeList(list) {
  const seen = new Set();
  const output = [];
  (list || []).forEach((item) => {
    if (!item || seen.has(item)) return;
    seen.add(item);
    output.push(item);
  });
  return output;
}

async function fetchImageModelsForProvider(providerId, settingsToUse) {
  if (providerId === AI_IMAGE_PROVIDER_AUTO) {
    const providerIds = [];
    if (settingsToUse.apiKey) providerIds.push('openai');
    if (settingsToUse.geminiKey) providerIds.push('gemini');
    providerIds.push('pollinations');
    const results = await Promise.all(providerIds.map((id) => fetchImageModelsForProvider(id, settingsToUse)));
    providerIds.forEach((id, index) => {
      aiState.imageModelsByProvider[id] = results[index] || [];
    });
    return dedupeList(results.flat());
  }

  if (providerId === 'openai') {
    if (!settingsToUse.apiKey) return [];
    try {
      const response = await proxyFetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${settingsToUse.apiKey}` }
      });
      if (!response.ok) return [DEFAULT_IMAGE_MODEL.openai];
      const data = await response.json();
      const models = parseModelList(data)
        .filter((model) => /gpt-image|dall-e|image/i.test(model));
      return dedupeList(models.length ? models : [DEFAULT_IMAGE_MODEL.openai]);
    } catch {
      return [DEFAULT_IMAGE_MODEL.openai];
    }
  }

  if (providerId === 'gemini') {
    if (!settingsToUse.geminiKey) return [];
    try {
      const response = await proxyFetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${settingsToUse.geminiKey}`);
      if (!response.ok) {
        return dedupeList([DEFAULT_IMAGE_MODEL.gemini, 'gemini-1.5-flash']);
      }
      const data = await response.json();
      const models = (data?.models || [])
        .map((model) => ({
          id: String(model?.name || '').replace(/^models\//, ''),
          methods: Array.isArray(model?.supportedGenerationMethods)
            ? model.supportedGenerationMethods
            : []
        }))
        .filter((entry) => entry.id && (entry.methods.includes('generateImages') || entry.methods.includes('generateContent')))
        .map((entry) => entry.id);
      return dedupeList(models.length ? models : [DEFAULT_IMAGE_MODEL.gemini, 'gemini-1.5-flash']);
    } catch {
      return dedupeList([DEFAULT_IMAGE_MODEL.gemini, 'gemini-1.5-flash']);
    }
  }

  if (providerId === 'pollinations') {
    return [DEFAULT_IMAGE_MODEL.pollinations];
  }

  return [];
}



async function fetchLaravelModels() {
  try {
    const response = await sendBackgroundMessage({ type: 'API_MODELS' }, 8000);
    if (!response || !response.success) return [];
    const models = [];
    (response.models || []).forEach((item) => {
      if (typeof item === 'string' && item) models.push(item);
      else if (item && item.id) models.push(item.id);
    });
    return dedupeList(models);
  } catch (error) {
    console.warn('[AI] Laravel models failed:', error.message);
    return [];
  }
}

async function fetchModelsForProvider(providerId, settingsToUse) {
  if (providerId === AI_PROVIDER_AUTO) {
    const providerIds = ['pollinations', 'g4f'];
    if (settingsToUse.apiKey) providerIds.push('openai');
    if (settingsToUse.baseUrl) providerIds.push('custom');
    const laravelModels = await fetchLaravelModels();
    if (laravelModels.length) {
      aiState.modelsByProvider.laravel = laravelModels;
      return laravelModels;
    }
    const results = await Promise.allSettled(providerIds.map((id) => fetchModelsForProvider(id, settingsToUse)));
    providerIds.forEach((id, index) => {
      aiState.modelsByProvider[id] = results[index].status === 'fulfilled' ? results[index].value || [] : [];
    });
    return dedupeList(results.filter(r => r.status === 'fulfilled').flatMap(r => r.value || []));
  }

  const endpoint = resolveModelsEndpoint(providerId, settingsToUse);
  if (!endpoint) return getDefaultModels(providerId);
  const headers = {};
  const token = providerToken(providerId, settingsToUse);
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const response = await proxyFetch(endpoint, { headers });
    if (!response.ok) {
      console.warn(`[AI] Failed to fetch models for ${providerId}: HTTP ${response.status}`);
      return getDefaultModels(providerId);
    }
    const body = (await response.text()).trim();
    if (!body.startsWith('{') && !body.startsWith('[')) return getDefaultModels(providerId);
    const models = parseModelList(JSON.parse(body));
    return models.length ? models : getDefaultModels(providerId);
  } catch (error) {
    if (error instanceof SyntaxError) return getDefaultModels(providerId);
    console.warn(`[AI] Error fetching models for ${providerId}:`, error.message);
    return getDefaultModels(providerId);
  }
}

// Default models for each provider when API fails
function getDefaultModels(providerId) {
  // Pollinations available models (verified from /models endpoint)
  const pollinationsModels = [
    'openai', 'openai-fast', 'openai-large', 'qwen-coder', 'mistral',
    'openai-audio', 'gemini', 'gemini-fast', 'deepseek', 'grok',
    'gemini-search', 'chickytutor', 'midijourney', 'claude-fast',
    'claude', 'perplexity-fast', 'perplexity-reasoning', 'kimi',
    'gemini-legacy', 'nova-fast', 'glm', 'minimax', 'nomnom'
  ];
  const defaults = {
    pollinations: pollinationsModels,
    g4f: ['auto'],  // G4F.space uses 'auto' for automatic model selection
    openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4-turbo', 'gpt-3.5-turbo'],
    custom: ['gpt-4o-mini', 'gpt-4o']
  };
  return defaults[providerId] || ['gpt-4o-mini'];
}

function getModelCandidates(providerId, settingsToUse) {
  const provider = getProviderById(providerId);
  const storedModels = aiState.modelsByProvider[providerId] || [];
  const candidates = [];
  const defaultModel = provider?.defaultModel || 'gpt-4o-mini';
  if (defaultModel) candidates.push(defaultModel);
  storedModels.forEach((model) => {
    if (model && !candidates.includes(model)) candidates.push(model);
  });
  return candidates;
}

const aiRetryTimes = new Map();

function providerRetryDelay(response, text) {
  const header = response.headers?.get('retry-after')?.trim();
  if (header) {
    if (/^\d+$/.test(header)) return Number(header) * 1000;
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  const seconds = text.match(/retry after\s+(\d+)\s*s/i);
  if (seconds) return Number(seconds[1]) * 1000;
  return response.status === 429 ? 30000 : 0;
}

function unavailableProvider(retryAt) {
  const t = getAiUiLang();
  const seconds = Math.ceil((retryAt - Date.now()) / 1000);
  const error = new Error(seconds > 0 ? t.retryAfter.replace('{n}', seconds) : t.aiUnavailable);
  error.retryAt = retryAt;
  return error;
}

async function callAiProvider(providerId, payload, settingsToUse, modelId) {
  const endpoint = resolveProviderEndpoint(providerId, settingsToUse);
  if (!endpoint) {
    throw new Error('Provider endpoint is not configured.');
  }
  const headers = { 'Content-Type': 'application/json' };
  const token = providerToken(providerId, settingsToUse);
  if (token) headers.Authorization = `Bearer ${token}`;
  // Pollinations requires Authorization header even without key
  if (providerId === 'pollinations') {
    headers.Authorization = 'Bearer pollinations-free';
  }
  const body = {
    model: modelId || resolveProviderModel(providerId, settingsToUse),
    temperature: 0.2,
    ...payload
  };

  const options = { method: 'POST', headers, body: JSON.stringify(body) };
  const useBackground = typeof chrome !== 'undefined' && chrome.runtime?.sendMessage;
  const request = useBackground ? proxyFetch : fetch;
  const response = await request(endpoint, options);
  const text = (await response.text()).trim();
  if (!response.ok) {
    const delay = providerRetryDelay(response, text);
    if (delay > 0) {
      const retryAt = Date.now() + delay;
      aiRetryTimes.set(endpoint, retryAt);
      throw unavailableProvider(retryAt);
    }
  }

  let data;
  if (text.startsWith('{')) {
    try {
      data = JSON.parse(text);
    } catch {
      throw unavailableProvider();
    }
  }
  if (providerId === 'g4f' && data?.error?.type === 'insufficient_credits') {
    throw new Error(getAiUiLang().g4fCredits);
  }
  if (!response.ok || data?.error) {
    const error = new Error(response.ok ? getAiUiLang().aiUnavailable : 'HTTP ' + response.status);
    const detail = data?.error?.message || data?.error || '';
    error.modelRejected = [400, 404, 422, 200].includes(response.status) &&
      (data?.error?.code === 'model_not_found' || /invalid model|model.*(not allowed|not found|not available|unsupported|does not exist)/i.test(detail));
    throw error;
  }

  const content = extractContent(data);
  if (typeof content !== 'string' || !content.trim()) throw unavailableProvider();
  return content.trim();
}

async function callProviderWithModels(providerId, payload, settingsToUse) {
  const endpoint = resolveProviderEndpoint(providerId, settingsToUse);
  const retryAt = aiRetryTimes.get(endpoint);
  if (retryAt > Date.now()) throw unavailableProvider(retryAt);
  aiRetryTimes.delete(endpoint);

  const models = getModelCandidates(providerId, settingsToUse);
  if (settingsToUse.model && settingsToUse.model !== AI_MODEL_AUTO) {
    models.unshift(settingsToUse.model);
  }
  for (const model of new Set(models)) {
    try {
      return await callAiProvider(providerId, payload, settingsToUse, model);
    } catch (error) {
      // Only a model-specific rejection warrants another request to this provider.
      const lockedInAuto = settingsToUse.provider === AI_PROVIDER_AUTO &&
        settingsToUse.model && settingsToUse.model !== AI_MODEL_AUTO;
      if (!error.modelRejected || lockedInAuto) throw error;
    }
  }
  throw unavailableProvider();
}

async function callAiWithFallback(payload, settingsToUse) {
  if (settingsToUse.provider === 'g4f') {
    return callProviderWithModels('g4f', payload, settingsToUse);
  }
  try {
    const laravel = await sendBackgroundMessage({
      type: 'API_CHAT',
      messages: payload.messages,
      provider: settingsToUse.provider && settingsToUse.provider !== AI_PROVIDER_AUTO ? settingsToUse.provider : undefined,
      model: settingsToUse.model && settingsToUse.model !== AI_MODEL_AUTO ? settingsToUse.model : undefined,
    }, 60000);
    if (laravel && laravel.success && laravel.content) {
      return String(laravel.content).trim();
    }
  } catch (error) {
    console.warn('[AI] Laravel chat failed, falling back:', error.message);
  }

  const providerId = settingsToUse.provider;
  if (providerId !== AI_PROVIDER_AUTO) {
    return callProviderWithModels(providerId, payload, settingsToUse);
  }

  const order = [];
  if (settingsToUse.baseUrl) order.push('custom');
  if (settingsToUse.apiKey) order.push('openai');
  if (settingsToUse.g4fKey) order.push('g4f');
  order.push('pollinations');
  if (!settingsToUse.g4fKey) order.push('g4f');

  let earliestRetry;
  for (const candidate of order) {
    try {
      return await callProviderWithModels(candidate, payload, settingsToUse);
    } catch (error) {
      if (error.retryAt && (!earliestRetry || error.retryAt < earliestRetry)) {
        earliestRetry = error.retryAt;
      }
    }
  }
  throw unavailableProvider(earliestRetry);
}

function handleAiError(error, settingsToUse, contextLabel) {
  const t = getAiUiLang();
  const messages = {
    'Chat': t.chatFailed,
    'Summary': t.summarizeFailed,
    'Improve': t.improveFailed,
    'Words': t.wordsFailed || 'Words failed'
  };
  const message = `${messages[contextLabel] || contextLabel}: ${error.message}`;
  setAiStatus(message, 'error');
  if (!error.retryAt && settingsToUse.model && settingsToUse.model !== AI_MODEL_AUTO) {
    appendSystemMessage(t.useAutoModel, {
      label: t.useAuto,
      onClick: () => setModelToAuto()
    });
  }
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result || '');
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function runAiImageGenerate() {
  if (!aiUi) return;
  const prompt = aiUi.input.value.trim();
  if (!prompt) {
    setAiStatus('Enter a prompt to generate an image.', 'error');
    return;
  }
  aiUi.input.value = '';
  appendChatMessage('user', prompt);
  setAiBusy(true);
  setAiStatus('Generating image...');
  try {
    const settingsToUse = readAiSettingsFromUi();
    const providerOrder = getImageProviderOrder(settingsToUse);
    let lastError = null;
    for (const providerId of providerOrder) {
      try {
        ensureImageKeysForProvider(providerId, settingsToUse);
        if (providerId === 'openai') {
          const url = await callOpenAiImageGeneration(prompt, settingsToUse);
          appendImageMessage('assistant', url, 'Generated image');
          setAiStatus('Image ready.', 'success');
          return;
        }
        if (providerId === 'gemini') {
          const url = await callGeminiImageGeneration(prompt, settingsToUse);
          appendImageMessage('assistant', url, 'Generated image');
          setAiStatus('Image ready.', 'success');
          return;
        }
        if (providerId === 'pollinations') {
          const url = await callPollinationsImageGeneration(prompt);
          appendImageMessage('assistant', url, 'Generated image');
          setAiStatus('Image ready.', 'success');
          return;
        }
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error('No image provider available.');
  } catch (error) {
    setAiStatus(`Image generation failed: ${error.message}`, 'error');
  } finally {
    setAiBusy(false);
  }
}

async function runAiImageAnalyze(file) {
  if (!aiUi || !file) return;
  const question = aiUi.input.value.trim() || 'Describe this image.';
  aiUi.input.value = '';
  appendChatMessage('user', question);
  setAiBusy(true);
  setAiStatus('Analyzing image...');
  try {
    const settingsToUse = readAiSettingsFromUi();
    const dataUrl = await fileToDataUrl(file);
    const providerOrder = getImageProviderOrder(settingsToUse).filter((id) => id !== 'pollinations');
    let lastError = null;
    for (const providerId of providerOrder) {
      try {
        ensureImageKeysForProvider(providerId, settingsToUse);
        if (providerId === 'openai') {
          const result = await callOpenAiImageAnalysis(question, dataUrl, settingsToUse);
          appendChatMessage('assistant', result);
          setAiStatus('Image analyzed.', 'success');
          return;
        }
        if (providerId === 'gemini') {
          const result = await callGeminiImageAnalysis(question, dataUrl, settingsToUse);
          appendChatMessage('assistant', result);
          setAiStatus('Image analyzed.', 'success');
          return;
        }
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error('No vision provider available. Add OpenAI or Gemini key.');
  } catch (error) {
    setAiStatus(`Image analysis failed: ${error.message}`, 'error');
  } finally {
    setAiBusy(false);
  }
}

async function runAiSummary() {
  setAiBusy(true);
  setAiStatus('Summarizing...');
  const typing = appendTypingMessage();
  try {
    const settingsToUse = readAiSettingsFromUi();
    const list = aiState.subtitles || await loadAiTranscript();
    if (!list) {
      if (typing) typing.remove();
      return;
    }
    const transcript = buildTranscriptText(list);
    const chunks = chunkTranscript(transcript);
    const languageName = resolveOutputLanguageLabel(settingsToUse);

    if (chunks.length === 1) {
      const result = await callAiWithFallback({
        messages: [
          { role: 'system', content: `Summarize clearly. Respond in ${languageName}.` },
          { role: 'user', content: `Title: ${aiState.videoInfo?.title || 'Unknown'}\n\nTranscript:\n${chunks[0]}` }
        ]
      }, settingsToUse);
      if (typing) typing.remove();
      appendChatMessage('assistant', result);
      setAiOutput(result);
      setAiStatus('Summary ready.', 'success');
      return;
    }

    const partials = [];
    for (const chunk of chunks) {
      const part = await callAiWithFallback({
        messages: [
          { role: 'system', content: `Summarize this section in ${languageName}.` },
          { role: 'user', content: chunk }
        ]
      }, settingsToUse);
      partials.push(part);
    }

    const finalSummary = await callAiWithFallback({
      messages: [
        { role: 'system', content: `Combine the summaries into one response in ${languageName}.` },
        { role: 'user', content: partials.join('\n') }
      ]
    }, settingsToUse);
    if (typing) typing.remove();
    appendChatMessage('assistant', finalSummary);
    setAiOutput(finalSummary);
    setAiStatus('Summary ready.', 'success');
  } catch (error) {
    if (typing) typing.remove();
    handleAiError(error, readAiSettingsFromUi(), 'Summary');
  } finally {
    setAiBusy(false);
  }
}

async function runAiChat(prompt, retryMessage) {
  if (!aiUi || aiUi.send.disabled) return;
  const question = prompt || aiUi.input.value.trim();
  if (!question) {
    setAiStatus('Please enter a question.', 'error');
    return;
  }
  if (!prompt) aiUi.input.value = '';
  if (!retryMessage) appendChatMessage('user', question);
  setAiBusy(true);
  setAiStatus('Sending...');
  const typing = appendTypingMessage();
  try {
    const settingsToUse = readAiSettingsFromUi();
    const languageName = resolveOutputLanguageLabel(settingsToUse);
    const messages = [
      { role: 'system', content: `Answer using only the transcript context. Respond in ${languageName}.` }
    ];

    if (settingsToUse.contextMode === 'current') {
      if (!subtitles || subtitles.length === 0) {
        const list = aiState.subtitles || await loadAiTranscript();
        if (!list) {
          if (typing) typing.remove();
          return;
        }
      }
      const context = getCurrentSubtitleContext();
      const contextText = [context?.previous?.text, context?.current?.text, context?.next?.text]
        .filter(Boolean)
        .map((line) => normalizeSubtitleText(line))
        .join('\n');
      if (!contextText) {
        setAiStatus(getAiUiLang().playForCaption, 'error');
        if (typing) typing.remove();
        return;
      }
      messages.push({
        role: 'user', content: `Context:
${contextText}

Question: ${question}`
      });
    } else {
      const list = aiState.subtitles || await loadAiTranscript();
      if (!list) {
        if (typing) typing.remove();
        return;
      }
      const transcriptText = buildTranscriptText(list);
      if (!transcriptText) {
        setAiStatus(getAiUiLang().noTranscript, 'error');
        if (typing) typing.remove();
        return;
      }
      const chunks = chunkTranscript(transcriptText, 6000);
      if (chunks.length > 1) {
        setAiStatus(`${getAiUiLang().sendingCaptionParts} (${chunks.length})…`);
      }
      chunks.forEach((chunk, index) => {
        messages.push({
          role: 'user', content: `Transcript part ${index + 1}/${chunks.length}:
${chunk}`
        });
      });
      messages.push({ role: 'user', content: `Question: ${question}` });
    }

    const response = await callAiWithFallback({ messages }, settingsToUse);
    if (typing) typing.remove();
    if (retryMessage) {
      renderMessageContent(retryMessage.querySelector('.ks-ai-msg__content'), response);
      retryMessage.scrollIntoView({ block: 'nearest' });
    } else {
      appendChatMessage('assistant', response, { question });
    }
    setAiOutput(response);
    setAiStatus('');
  } catch (error) {
    if (typing) typing.remove();
    handleAiError(error, readAiSettingsFromUi(), 'Chat');
  } finally {
    setAiBusy(false);
  }
}

async function runAiImprove() {
  setAiBusy(true);
  setAiStatus('Improving translation...');
  const typing = appendTypingMessage();
  try {
    const settingsToUse = readAiSettingsFromUi();
    if (!subtitles || subtitles.length === 0) {
      const list = aiState.subtitles || await loadAiTranscript();
      if (!list) {
        if (typing) typing.remove();
        return;
      }
    }
    const context = getCurrentSubtitleContext();
    if (!context?.current?.text) {
      setAiStatus(getAiUiLang().playForCaption, 'error');
      if (typing) typing.remove();
      return;
    }
    const languageName = resolveOutputLanguageLabel(settingsToUse);
    const response = await callAiWithFallback({
      messages: [
        { role: 'system', content: `Improve the translation. Output only the improved translation in ${languageName}.` },
        { role: 'user', content: `Previous: ${normalizeSubtitleText(context?.previous?.text) || 'N/A'}\nCurrent: ${normalizeSubtitleText(context.current.text)}\nNext: ${normalizeSubtitleText(context?.next?.text) || 'N/A'}` }
      ]
    }, settingsToUse);
    if (typing) typing.remove();
    appendChatMessage('assistant', response);
    setAiOutput(response);
    setAiStatus('Translation improved.', 'success');
  } catch (error) {
    if (typing) typing.remove();
    handleAiError(error, readAiSettingsFromUi(), 'Improve');
  } finally {
    setAiBusy(false);
  }
}

async function runAiWords() {
  setAiBusy(true);
  setAiStatus('Collecting words...');
  const typing = appendTypingMessage();
  try {
    const settingsToUse = readAiSettingsFromUi();
    const list = aiState.subtitles || await loadAiTranscript();
    if (!list) {
      if (typing) typing.remove();
      return;
    }
    const transcript = buildTranscriptText(list, 9000);
    const languageName = resolveOutputLanguageLabel(settingsToUse);
    const response = await callAiWithFallback({
      messages: [
        { role: 'system', content: `Extract useful vocabulary. Respond in ${languageName}.` },
        { role: 'user', content: `Transcript:\n${transcript}\n\nReturn 8-12 useful words or phrases with meanings and a short example.` }
      ]
    }, settingsToUse);
    if (typing) typing.remove();
    appendChatMessage('assistant', response);
    setAiOutput(response);
    setAiStatus('Suggestions ready.', 'success');
  } catch (error) {
    if (typing) typing.remove();
    handleAiError(error, readAiSettingsFromUi(), 'Words');
  } finally {
    setAiBusy(false);
  }
}

function initAiPanel() {
  const start = () => {
    loadAiSettings().then((settingsToLoad) => {
      setAiEnabledState(settingsToLoad.enabled);
      if (aiUi) {
        applyAiSettingsToUi(settingsToLoad);
      }
    });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}

let lastTitle = getCurrentTitle();

let currentPath = window.location.pathname;
let currentHerf = window.location.href; // YouTube has Same pathname /watch for his all videos so by using href wich it is the url we can reload the main fun when the user or the player changes the vid...
function resetStateForNewNavigation() {
  clearTranslationState();
  resetPersistentTranslationCache();
  subtitleFetchRequestId++;
  clearHoverPreviewContext();
  subtitles = null;
  subtitlesAreTranslated = false;
  timedtextState = { url: '', rawUrl: '', videoId: '', ts: 0, cachedText: null };
  try {
    const od = typeof window !== 'undefined' ? window.__kcfsCaptionODInstance : null;
    if (od) {
      if (od.cache?.clear) od.cache.clear();
      od.captionData = null;
      od.baseUrl = null;
    }
  } catch { }
}

function handleLocationChange() {
  if (window.location.pathname === currentPath && window.location.href === currentHerf) return false;
  currentPath = window.location.pathname;
  currentHerf = window.location.href;
  resetStateForNewNavigation();
  setNativeYouTubeCaptionsHidden(!!settings.translationEnabled);
  main();
  resetAiStateForNewVideo();
  return true;
}

// Thank You Stackoverflow https://stackoverflow.com/questions/56889759/how-javascript-engine-detects-dom-changes
const observer = new MutationObserver((doc) => {
  refreshAiAvailability();
  if (window.location.hostname.includes('linkedin.com')) {
    refreshLinkedInCues();
    syncLinkedInLiveCaption();
  }
  if (handleLocationChange()) {
    return;
  } else if (window.location.hostname.includes('udemy.com')) {
    // // console.log(doc)
    for (const mutation of doc) {
      if (mutation.addedNodes.length > 0) {
        const newTitle = getCurrentTitle();
        if (newTitle && newTitle !== lastTitle) {
          lastTitle = newTitle;
          // console.log("Title changed ", newTitle);
          main();
          resetAiStateForNewVideo();
          break;
        }
      }
    }
  } else {
    const hostname = window.location.hostname;
    if (!hostname.includes('youtube.com')) {
      const currentVideoSrc = getCurrentVideoSrc();
      if (currentVideoSrc && currentVideoSrc !== lastVideoSrc) {
        lastVideoSrc = currentVideoSrc;
        main();
        resetAiStateForNewVideo();
      }
    }
  }
});

// Special monitoring of video changes on YouTube (SPA navigation)
if (window.location.hostname.includes('youtube.com') && !window.__kcfsYtSpaBound) {
  window.__kcfsYtSpaBound = true;
  window.addEventListener('yt-navigate-finish', () => {
    handleLocationChange();
  });
  window.addEventListener('popstate', () => {
    setTimeout(() => handleLocationChange(), 0);
  });

  // Monitoring page title changes (YouTube changes the title when the video changes)
  let lastPageTitle = document.title;
  const titleObserver = new MutationObserver(() => {
    if (document.title !== lastPageTitle) {
      lastPageTitle = document.title;
      handleLocationChange();
    }
  });

  // Monitoring the title element
  const titleElement = document.querySelector('title');
  if (titleElement) {
    titleObserver.observe(titleElement, { childList: true });
  }
}

// Separate monitoring to hide the original translation on YouTube
let captionObserver = null;
function observeYouTubeCaptions() {
  if (!window.location.hostname.includes('youtube.com')) return;
  if (captionObserver) return;

  let container = document.querySelector('.ytp-caption-window-container');
  if (!container) {
    // Wait until the item becomes available
    const checkContainer = setInterval(() => {
      container = document.querySelector('.ytp-caption-window-container');
      if (container) {
        clearInterval(checkContainer);
        startCaptionObserver(container);
      }
    }, 500);
    // timeout after 10 seconds
    setTimeout(() => clearInterval(checkContainer), 10000);
    return;
  }
  startCaptionObserver(container);
}

function startCaptionObserver(container) {
  if (captionObserver) return;

  // console.log('[KCFS] Starting caption observer on container');
  captionObserver = new MutationObserver((mutations) => {
    if (!settings.translationEnabled) return;

    for (const mutation of mutations) {
      if (mutation.addedNodes.length > 0) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE &&
            node.classList &&
            (node.classList.contains('ytp-caption-window') || node.classList.contains('caption-window')) &&
            node.id !== 'ckb-subtitle') {
            //Hide the original translation using inline styles
            node.style.setProperty('display', 'none', 'important');
            node.style.setProperty('visibility', 'hidden', 'important');
            node.style.setProperty('opacity', '0', 'important');
            if (window.__kcfsDebugSubtitle) {
              // console.log('[KCFS] Hiding native caption window');
            }
          }
        }
      }
    }
  });

  captionObserver.observe(container, { childList: true, subtree: false });
}


// force YouTube to request subtitles (by clicking the CC button)
function reloadSubtitles() {
  if (!settings.translationEnabled) return;
  subtitleFetchRequestId++; // drop results fetched with the previous settings
  main();
  // main() cleans up first, which restores the native captions.
  setNativeYouTubeCaptionsHidden(true);
}

const currentPreviewBtn = document.querySelector('button[class*="current-preview-row"]'); // From current page
const heading = currentPreviewBtn?.querySelector('div.ud-heading-sm') || document.body;

if (!window.__kcfsDomObserverBound) {
  window.__kcfsDomObserverBound = true;
  observer.observe(heading, { childList: true, subtree: true });
}

// Listen to reloadSubtitles messages from popup
initAiPanel();
Run();
