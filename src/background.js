if (typeof importScripts === 'function' && typeof self.KurdishPlatform === 'undefined') {
  importScripts('platform/config.js', 'platform/hmac.js', 'platform/api.js', 'platform/caption-flow.js');
}

const LEGACY_LOCAL_API_BASES = new Set([
  'http://127.0.0.1:8081',
  'http://localhost:8081',
  'http://127.0.0.1:8080',
  'http://localhost:8080',
]);

function ensureDefaults() {
  const defaults = {
    translationEnabled: true,
    Tolanguagevalue: 'ckb',
    MNLANGUAGE: 'ckb',
    FONT_SIZE: 20,
    AI_ENABLED: false,
    SERVER_TRANSLATE_ENABLED: true,
    CLIENT_FALLBACK_ENABLED: true,
    SHARE_CLIENT_TRANSLATIONS: true,
  };
  return new Promise((resolve) => {
    chrome.storage.local.get(Object.keys(defaults), (current) => {
      const updates = {};
      for (const [key, value] of Object.entries(defaults)) {
        if (current[key] === undefined) {
          updates[key] = value;
        }
      }
      if (Object.keys(updates).length === 0) {
        resolve();
        return;
      }
      chrome.storage.local.set(updates, resolve);
    });
  });
}

async function migrateStorageSchema() {
  const keys = KurdishPlatform.storageKeys;
  const stored = await KurdishPlatform.storageGet([keys.schemaVersion, keys.apiBase]);
  const currentVersion = Number(stored[keys.schemaVersion] || 0);
  const updates = {};

  if (currentVersion < 1) {
    const apiBase = String(stored[keys.apiBase] || '').replace(/\/+$/, '');
    if (!apiBase || LEGACY_LOCAL_API_BASES.has(apiBase)) {
      updates[keys.apiBase] = KurdishPlatform.DEFAULT_API_BASE;
    }
    updates[keys.schemaVersion] = KurdishPlatform.STORAGE_SCHEMA_VERSION;
  }

  if (Object.keys(updates).length) {
    await KurdishPlatform.storageSet(updates);
  }
}

chrome.runtime.onInstalled.addListener((details) => {
  const reason = details.reason;
  if (reason === 'install' || reason === 'update') {
    ensureDefaults()
      .then(() => migrateStorageSchema())
      .then(() => bootstrapPlatform())
      .catch(() => {});
  }

  if (reason === 'install') {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('src/icons/128.png'),
      title: 'Kurdish Subtitles Installed',
      message: 'Thanks for installing Kurdish Subtitles',
    });
  } else if (reason === 'update') {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('src/icons/128.png'),
      title: 'Kurdish Subtitles Updated',
      message: `Updated to version ${chrome.runtime.getManifest().version}`,
    });
  }
});

chrome.storage.onChanged?.addListener((changes, area) => {
  if (area !== 'local' || !changes.privacyConsent) return;
  showConsentBadge();
  bootstrapPlatform();
});
showConsentBadge().catch(() => {});

chrome.runtime.onStartup?.addListener(() => {
  migrateStorageSchema()
    .then(() => bootstrapPlatform())
    .catch(() => {});
});

migrateStorageSchema()
  .then(() => ensureDefaults())
  .then(() => bootstrapPlatform())
  .catch(() => {});

const ISOLATED_CONTENT_SCRIPTS = [
  'src/platform/caption-flow.js',
  'src/platform/youtube-captions.js',
  'src/caption/yt_caption_fe.js',
  'src/caption/yt_caption_od.js',
  'src/content.js',
];

const YOUTUBE_MAIN_SCRIPTS = ['src/caption/yt_timedtext.js'];

function isSupportedHostUrl(url) {
  try {
    const { hostname: host, pathname } = new URL(url);
    return (
      host.includes('youtube.com') ||
      host.includes('frontendmasters.com') ||
      host.includes('udemy.com') ||
      (host === 'www.linkedin.com' && pathname.startsWith('/learning'))
    );
  } catch {
    return false;
  }
}

async function ensureHostContentScripts(tabId, url) {
  if (!tabId || !isSupportedHostUrl(url)) {
    return { injected: false, skipped: true };
  }
  try {
    const probe = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({
        hasContent: typeof globalThis.fetchSubtitlesForHost === 'function',
        hasOd: !!globalThis.__kcfsCaptionODInstance,
      }),
    });
    const state = probe?.[0]?.result;
    if (state?.hasContent) {
      return { injected: false, already: true };
    }

    await chrome.scripting.executeScript({
      target: { tabId },
      files: ISOLATED_CONTENT_SCRIPTS,
    });

    if (String(url).includes('youtube.com')) {
      await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        files: YOUTUBE_MAIN_SCRIPTS,
      });
    }
    return { injected: true };
  } catch (error) {
    console.warn('[KCFS] ensureHostContentScripts failed:', error && error.message ? error.message : error);
    return { injected: false, error: String(error && error.message ? error.message : error) };
  }
}

if (chrome.tabs?.onUpdated) {
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status !== 'complete' || !tab?.url) return;
    ensureHostContentScripts(tabId, tab.url);
  });
}

function hasPrivacyConsent() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['privacyConsent'], (result) => resolve(!!result?.privacyConsent));
  });
}

// A "!" on the toolbar icon tells the user the popup is waiting for their consent.
async function showConsentBadge() {
  const action = chrome.action || chrome.browserAction;
  action?.setBadgeText({ text: (await hasPrivacyConsent()) ? '' : '!' });
}

async function bootstrapPlatform() {
  if (!(await hasPrivacyConsent())) return;
  try {
    await KurdishPlatform.ensureInstallation();
    await KurdishPlatform.apiRequestWithRetry('POST', '/api/v1/installations/authenticate');
    await refreshClientConfig();
    try {
      const base = await KurdishPlatform.getApiBase();
      await fetch(base + '/api/v1/health', { method: 'GET', headers: { Accept: 'application/json' } });
    } catch (error) {
      // ignore health probe failures
    }
  } catch (error) {
    console.warn('[Platform] Bootstrap failed:', error && error.message ? error.message : error);
  }
}

async function refreshClientConfig() {
  const keys = KurdishPlatform.storageKeys;
  const [configRes, versionRes] = await Promise.all([
    KurdishPlatform.apiRequestWithRetry('GET', '/api/v1/client/config'),
    KurdishPlatform.apiRequestWithRetry('GET', '/api/v1/version'),
  ]);
  const updates = {};
  if (configRes.ok && configRes.json?.success) {
    updates[keys.clientConfig] = {
      feature_flags: configRes.json.feature_flags || {},
      client: configRes.json.client || {},
      version: configRes.json.version || {},
    };
    updates[keys.maintenance] = !!configRes.json.version?.maintenance_mode;
    updates[keys.forceUpdate] = !!configRes.json.version?.force_update;
  }
  if (versionRes.ok && versionRes.json?.success) {
    updates[keys.versionInfo] = versionRes.json;
    updates[keys.maintenance] = !!versionRes.json.maintenance_mode;
    updates[keys.forceUpdate] = !!versionRes.json.force_update;
  }
  if (Object.keys(updates).length) {
    await KurdishPlatform.storageSet(updates);
  }
  return updates;
}

function publicError(result, fallback) {
  return result.json?.error || fallback;
}

function premiumDisabledResponse() {
  return {
    success: false,
    error: 'Premium is currently unavailable',
    error_code: 'premium_disabled',
  };
}

function requirePremiumEnabled() {
  if (KurdishPlatform.PREMIUM_ENABLED) {
    return null;
  }
  return premiumDisabledResponse();
}

function isPrivilegedSender(sender) {
  return !sender || !sender.tab;
}

function stripSecrets(payload, sender) {
  if (!payload || typeof payload !== 'object') return payload;
  if (isPrivilegedSender(sender)) return payload;
  const copy = { ...payload };
  delete copy.recovery_code;
  delete copy.secret;
  delete copy.installation_secret;
  return copy;
}

function isAiFetchAllowed(endpoint) {
  let url;
  try {
    url = new URL(String(endpoint || ''));
  } catch (error) {
    return false;
  }
  if (url.protocol !== 'https:') {
    return false;
  }
  const origin = url.origin;
  const allow = KurdishPlatform.AI_FETCH_ALLOWLIST || [];
  if (allow.some((prefix) => origin === prefix || String(endpoint).startsWith(prefix + '/'))) {
    return true;
  }
  // The user's own OpenAI-compatible provider, read from storage so a request
  // cannot name an arbitrary destination.
  return new Promise((resolve) => {
    chrome.storage.local.get(['AI_BASE_URL'], (result) => {
      try {
        resolve(new URL(result?.AI_BASE_URL).origin === origin);
      } catch (error) {
        resolve(false);
      }
    });
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'PING') {
    sendResponse({ pong: true });
    return false;
  }

  const refused = { success: false, error: 'Accept the privacy policy first', error_code: 'consent_required' };

  if (message.type === 'AI_FETCH') {
    hasPrivacyConsent().then((ok) => (ok ? handleAiFetch(message.payload, sender) : refused)).then(sendResponse).catch((error) => {
      sendResponse({ success: false, error: error.message || 'AI request failed' });
    });
    return true;
  }

  if (message.type === 'ENSURE_HOST_CONTENT_SCRIPTS') {
    const tabId = message.tabId || sender?.tab?.id;
    const url = message.url || sender?.tab?.url || '';
    ensureHostContentScripts(tabId, url).then(sendResponse).catch((error) => {
      sendResponse({ injected: false, error: error.message || 'ensure failed' });
    });
    return true;
  }

  const handlers = {
    API_HEALTH: handleHealth,
    API_CAPTIONS_RESOLVE: handleCaptionsResolve,
    API_CAPTIONS_GET: handleCaptionsGet,
    API_CAPTIONS_UPLOAD_TRANSLATION: handleCaptionsUploadTranslation,
    API_AI_TRANSLATE: handleAiTranslateText,
    API_AI_TRANSLATE_CAPTIONS: handleAiTranslateCaptions,
    API_MODELS: handleModels,
    API_CHAT: handleChat,
    API_SUBSCRIPTION_PLANS: handleSubscriptionPlans,
    API_LICENSE: handleLicense,
    API_LICENSE_RECOVER: handleLicenseRecover,
    API_LICENSE_SEATS: handleLicenseSeats,
    API_LICENSE_REVOKE: handleLicenseRevoke,
    API_BILLING_CREATE: handleBillingCreate,
    API_BILLING_VERIFY: handleBillingVerify,
    API_PLATFORM_STATUS: handlePlatformStatus,
    API_SAVE_RECOVERY: handleSaveRecovery,
  };

  const handler = handlers[message.type];
  if (!handler) {
    return false;
  }

  // The status request only reads local storage; everything else reaches the server.
  const allowed = message.type === 'API_PLATFORM_STATUS' ? Promise.resolve(true) : hasPrivacyConsent();
  allowed.then((ok) => (ok ? handler(message, sender) : refused)).then((result) => {
    sendResponse(stripSecrets(result, sender));
  }).catch((error) => {
    sendResponse({ success: false, error: error.message || 'Request failed' });
  });
  return true;
});

async function handleHealth() {
  const result = await KurdishPlatform.apiRequestWithRetry('GET', '/api/v1/health');
  if (!result.ok || !result.json?.success) {
    return { success: false, error: publicError(result, 'Service unavailable') };
  }
  return { success: true, service: result.json.service, version: result.json.version };
}

async function handleCaptionsResolve(message) {
  const body = {
    source: message.source,
    source_id: message.sourceId,
    language: message.language || 'en',
  };
  if (message.translateTo) {
    body.translate_to = message.translateTo;
  }
  const result = await KurdishPlatform.apiRequestWithRetry('POST', '/api/v1/captions/resolve', body);
  if (!result.ok || !result.json?.success || !Array.isArray(result.json.segments)) {
    return {
      success: false,
      error: publicError(result, 'Captions unavailable'),
      error_code: result.json?.error_code,
      status: result.status,
    };
  }

  const target = message.translateTo || null;
  const picked = target
    ? (globalThis.KurdishCaptionFlow || {}).pickResolvedTranslation?.(result.json, target)
    : null;

  return {
    success: true,
    caption_id: result.json.caption_id || null,
    segments: result.json.segments,
    cached: !!result.json.cached,
    provider: result.json.provider || null,
    translations: result.json.translations || null,
    translation: picked,
  };
}

async function handleCaptionsGet(message) {
  const captionId = message.captionId;
  if (!captionId) {
    return { success: false, error: 'caption_id required' };
  }
  let path = '/api/v1/captions/' + encodeURIComponent(captionId);
  if (message.translateTo) {
    path += '?translate_to=' + encodeURIComponent(message.translateTo);
  }
  const result = await KurdishPlatform.apiRequestWithRetry('GET', path);
  if (!result.ok || !result.json?.success) {
    return {
      success: false,
      error: publicError(result, 'Caption unavailable'),
      error_code: result.json?.error_code,
      status: result.status,
    };
  }
  const target = message.translateTo || null;
  const picked = target
    ? (globalThis.KurdishCaptionFlow || {}).pickResolvedTranslation?.(result.json, target)
    : null;
  return {
    success: true,
    caption_id: result.json.caption_id || captionId,
    segments: result.json.segments || [],
    cached: !!result.json.cached,
    translations: result.json.translations || null,
    translation: picked,
  };
}

async function handleCaptionsUploadTranslation(message) {
  const prefs = await KurdishPlatform.storageGet(['SHARE_CLIENT_TRANSLATIONS']);
  if (prefs.SHARE_CLIENT_TRANSLATIONS === false) {
    return { success: false, error_code: 'sharing_disabled' };
  }
  const body = {
    source: message.source,
    source_id: message.sourceId,
    source_language: message.sourceLanguage || 'en',
    target_language: message.targetLanguage,
    segments: message.segments,
  };
  if (message.captionId) {
    body.caption_id = message.captionId;
  }
  const result = await KurdishPlatform.apiRequestWithRetry('POST', '/api/v1/captions/translations', body);
  if (result.status === 409) {
    return {
      success: false,
      error_code: result.json?.error_code || 'trusted_translation_exists',
      error: publicError(result, 'Trusted translation exists'),
      status: 409,
    };
  }
  if (!result.ok || result.json?.success === false) {
    return {
      success: false,
      error: publicError(result, 'Upload failed'),
      error_code: result.json?.error_code,
      status: result.status,
    };
  }
  return { success: true, ...(result.json || {}) };
}

async function handleAiTranslateText(message) {
  const body = {
    source_language: message.sourceLanguage || 'en',
    target_language: message.targetLanguage || 'ckb',
    text: message.text,
  };
  if (message.provider) body.provider = message.provider;
  if (message.model) body.model = message.model;
  const result = await KurdishPlatform.apiRequestWithRetry('POST', '/api/v1/ai/translate', body);
  if (!result.ok || !result.json?.success) {
    return {
      success: false,
      error: publicError(result, 'Translation unavailable'),
      error_code: result.json?.error_code,
      status: result.status,
      use_fallback: (globalThis.KurdishCaptionFlow || {}).shouldUseClientFallback?.(
        result.json?.error_code,
        result.status,
      ),
    };
  }
  return {
    success: true,
    translation: result.json.translation,
    provider: result.json.provider,
    model: result.json.model,
    request_id: result.json.request_id,
    usage: result.json.usage,
    meta: result.json.meta,
    guide_version: result.json.guide_version,
  };
}

async function handleAiTranslateCaptions(message) {
  const body = {
    source_language: message.sourceLanguage || 'en',
    target_language: message.targetLanguage || 'ckb',
    video_id: message.videoId,
    source: message.source || 'youtube',
    captions: message.captions,
  };
  if (message.provider) body.provider = message.provider;
  if (message.model) body.model = message.model;
  const result = await KurdishPlatform.apiRequestWithRetry('POST', '/api/v1/ai/translate', body);
  if (!result.ok || !result.json?.success || !Array.isArray(result.json.segments)) {
    return {
      success: false,
      error: publicError(result, 'Caption translation unavailable'),
      error_code: result.json?.error_code,
      status: result.status,
      use_fallback: (globalThis.KurdishCaptionFlow || {}).shouldUseClientFallback?.(
        result.json?.error_code,
        result.status,
      ),
    };
  }
  return {
    success: true,
    segments: result.json.segments,
    trusted: result.json.trusted !== false,
    cached: !!result.json.cached,
    provider: result.json.provider,
    model: result.json.model,
    request_id: result.json.request_id,
    usage: result.json.usage,
    meta: result.json.meta,
    guide_version: result.json.guide_version,
    translation_id: result.json.translation_id,
  };
}

async function handleModels() {
  const result = await KurdishPlatform.apiRequestWithRetry('GET', '/api/v1/models');
  if (!result.ok || !result.json?.success) {
    return { success: false, error: publicError(result, 'Models unavailable') };
  }
  return {
    success: true,
    default_provider: result.json.default_provider,
    providers: result.json.providers || [],
    models: result.json.models || [],
  };
}

async function handleChat(message) {
  const payload = {
    messages: message.messages,
  };
  if (message.language) {
    payload.language = message.language;
  }
  if (message.provider && message.provider !== 'auto') {
    payload.provider = message.provider;
  }
  if (message.model && message.model !== 'auto') {
    payload.model = message.model;
  }
  const result = await KurdishPlatform.apiRequestWithRetry('POST', '/api/v1/chat', payload);
  if (!result.ok || !result.json?.success || !result.json.content) {
    return {
      success: false,
      error: publicError(result, 'AI request failed'),
      error_code: result.json?.error_code,
    };
  }
  return {
    success: true,
    content: result.json.content,
    provider: result.json.provider,
    model: result.json.model,
    request_id: result.json.request_id,
    usage: result.json.usage,
  };
}

async function handleSubscriptionPlans() {
  const result = await KurdishPlatform.apiRequestWithRetry('GET', '/api/v1/subscription-plans');
  if (!result.ok || !result.json?.success) {
    return { success: false, error: publicError(result, 'Plans unavailable') };
  }
  return {
    success: true,
    plans: result.json.plans || result.json.data || [],
  };
}

async function handleLicense(_message, sender) {
  const result = await KurdishPlatform.apiRequestWithRetry('GET', '/api/v1/license');
  if (!result.ok) {
    return { success: false, error: publicError(result, 'License unavailable') };
  }
  const json = result.json || {};
  if (json.recovery_code) {
    await persistRecoveryCode(json.recovery_code);
  }
  await KurdishPlatform.storageSet({
    [KurdishPlatform.storageKeys.licenseSnapshot]: {
      licensed: !!json.licensed,
      status: json.status,
      product_code: json.product_code,
      expires_at: json.expires_at,
      features: json.features || [],
      seats: json.seats,
    },
  });
  return { ...json, success: json.success !== false };
}

async function handleLicenseRecover(message) {
  const blocked = requirePremiumEnabled();
  if (blocked) return blocked;
  const result = await KurdishPlatform.apiRequestWithRetry('POST', '/api/v1/license/recover', {
    recovery_code: message.recovery_code,
  });
  if (result.status === 409 && result.json?.error_code === 'seat_limit_reached') {
    return {
      success: false,
      error_code: 'seat_limit_reached',
      error: result.json.error,
      seats: result.json.seats || [],
      limits: result.json.limits || {},
    };
  }
  if (!result.ok || result.json?.success === false) {
    return {
      success: false,
      error: publicError(result, 'Recovery failed'),
      error_code: result.json?.error_code,
    };
  }
  return result.json;
}

async function handleLicenseSeats() {
  const result = await KurdishPlatform.apiRequestWithRetry('GET', '/api/v1/license/seats');
  if (!result.ok) {
    return { success: false, error: publicError(result, 'Seats unavailable') };
  }
  return result.json;
}

async function handleLicenseRevoke(message) {
  const blocked = requirePremiumEnabled();
  if (blocked) return blocked;
  const result = await KurdishPlatform.apiRequestWithRetry(
    'POST',
    '/api/v1/license/seats/' + encodeURIComponent(message.installation_id) + '/revoke',
    { recovery_code: message.recovery_code },
  );
  if (!result.ok) {
    return {
      success: false,
      error: publicError(result, 'Revoke failed'),
      error_code: result.json?.error_code,
    };
  }
  return result.json;
}

async function handleBillingCreate(message) {
  const blocked = requirePremiumEnabled();
  if (blocked) return blocked;
  const productCode = message.product_code || 'premium_monthly';
  const result = await KurdishPlatform.apiRequestWithRetry('POST', '/api/v1/billing/orders', {
    product_code: productCode,
  });
  if (!result.ok || !result.json?.success) {
    return { success: false, error: publicError(result, 'Unable to start payment') };
  }
  await KurdishPlatform.storageSet({
    [KurdishPlatform.storageKeys.pendingOrderId]: result.json.order_id,
  });
  const redirect = result.json.payment?.redirect_uri;
  if (redirect) {
    chrome.tabs.create({ url: redirect });
  }
  return {
    success: true,
    order_id: result.json.order_id,
    redirect_uri: redirect,
    amount: result.json.amount,
    currency: result.json.currency,
  };
}

async function handleBillingVerify(message) {
  const blocked = requirePremiumEnabled();
  if (blocked) return blocked;
  const keys = KurdishPlatform.storageKeys;
  const stored = await KurdishPlatform.storageGet([keys.pendingOrderId]);
  const orderId = message.order_id || stored[keys.pendingOrderId];
  if (!orderId) {
    return { success: false, error: 'No pending order' };
  }
  const result = await KurdishPlatform.apiRequestWithRetry(
    'POST',
    '/api/v1/billing/orders/' + encodeURIComponent(orderId) + '/verify',
  );
  if (!result.ok || result.json?.success === false) {
    return { success: false, error: publicError(result, 'Verify failed') };
  }
  if (result.json.recovery_code) {
    await persistRecoveryCode(result.json.recovery_code);
  }
  if (result.json.status === 'paid') {
    await KurdishPlatform.storageSet({ [keys.pendingOrderId]: '' });
  }
  return result.json;
}

async function handlePlatformStatus(_message, sender) {
  const keys = KurdishPlatform.storageKeys;
  const stored = await KurdishPlatform.storageGet([
    keys.installationId,
    keys.recoveryCode,
    keys.licenseSnapshot,
    keys.clientConfig,
    keys.versionInfo,
    keys.maintenance,
    keys.forceUpdate,
    keys.pendingOrderId,
    keys.apiBase,
    keys.authErrorCode,
    keys.authRevoked,
    keys.serverTranslateEnabled,
    keys.clientFallbackEnabled,
  ]);
  return {
    success: true,
    installation_id: stored[keys.installationId] || '',
    has_recovery_code: !!stored[keys.recoveryCode],
    recovery_code: isPrivilegedSender(sender) ? (stored[keys.recoveryCode] || '') : '',
    auth_error_code: stored[keys.authErrorCode] || '',
    auth_revoked: !!stored[keys.authRevoked],
    license: stored[keys.licenseSnapshot] || { licensed: false },
    config: stored[keys.clientConfig] || {},
    version: stored[keys.versionInfo] || {},
    maintenance_mode: !!stored[keys.maintenance],
    force_update: !!stored[keys.forceUpdate],
    pending_order_id: stored[keys.pendingOrderId] || '',
    api_base: stored[keys.apiBase] || KurdishPlatform.DEFAULT_API_BASE,
    server_translate_enabled: stored[keys.serverTranslateEnabled] !== false,
    client_fallback_enabled: stored[keys.clientFallbackEnabled] !== false,
  };
}

async function handleSaveRecovery(message) {
  if (message.recovery_code) {
    await persistRecoveryCode(message.recovery_code);
  }
  return { success: true };
}

async function persistRecoveryCode(code) {
  if (!code) return;
  await KurdishPlatform.storageSet({
    [KurdishPlatform.storageKeys.recoveryCode]: code,
  });
}

async function handleAiFetch(payload) {
  const { endpoint, options } = payload || {};
  if (!(await isAiFetchAllowed(endpoint))) {
    return { success: false, error: 'Endpoint not allowed' };
  }
  const fetchOptions = {
    method: options?.method || 'GET',
    headers: options?.headers || {},
  };
  if (options?.body && ['POST', 'PUT', 'PATCH'].includes(String(fetchOptions.method).toUpperCase())) {
    fetchOptions.body = options.body;
  }
  try {
    const response = await fetch(endpoint, fetchOptions);
    const text = await response.text();
    return {
      success: true,
      status: response.status,
      statusText: response.statusText,
      text,
      ok: response.ok,
      headers: Array.from(response.headers.entries()).reduce((obj, [key, val]) => {
        obj[key] = val;
        return obj;
      }, {}),
    };
  } catch (error) {
    return {
      success: false,
      error: error.message || 'Network error',
    };
  }
}
