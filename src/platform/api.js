(function (global) {
  const Platform = global.KurdishPlatform || {};
  const keys = Platform.storageKeys;

  function storageGet(names) {
    return new Promise((resolve) => {
      chrome.storage.local.get(names, (result) => resolve(result || {}));
    });
  }

  function storageSet(values) {
    return new Promise((resolve) => {
      chrome.storage.local.set(values, resolve);
    });
  }

  function normalizeApiBase(value) {
    const trimmed = String(value || Platform.DEFAULT_API_BASE).replace(/\/+$/, '');
    return trimmed || Platform.DEFAULT_API_BASE;
  }

  function isLocalDevApiBase(base) {
    return /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(base);
  }

  function assertSecureApiBase(base) {
    if (/^https:\/\//i.test(base)) {
      return base;
    }
    if (isLocalDevApiBase(base)) {
      return base;
    }
    throw new Error('API base must use HTTPS outside local development.');
  }

  async function getApiBase() {
    const stored = await storageGet([keys.apiBase]);
    return assertSecureApiBase(normalizeApiBase(stored[keys.apiBase]));
  }

  async function getInstallation() {
    const stored = await storageGet([keys.installationId, keys.installationSecret]);
    return {
      installationId: stored[keys.installationId] || '',
      secret: stored[keys.installationSecret] || '',
    };
  }

  async function clearInstallation() {
    await storageSet({
      [keys.installationId]: '',
      [keys.installationSecret]: '',
    });
  }

  async function setAuthFailure(errorCode) {
    const updates = {
      [keys.authErrorCode]: errorCode || '',
      [keys.authRevoked]: errorCode === 'revoked',
    };
    await storageSet(updates);
    return updates;
  }

  async function clearAuthFailure() {
    await storageSet({
      [keys.authErrorCode]: '',
      [keys.authRevoked]: false,
    });
  }

  async function registerInstallation() {
    const base = await getApiBase();
    const manifest = chrome.runtime.getManifest();
    const body = JSON.stringify({
      client: Platform.CLIENT,
      app_version: manifest.version,
      os_name: 'chromium',
    });
    const response = await fetch(base + '/api/v1/installations', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body,
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok || !json.installation_id || !json.secret) {
      throw new Error(json.error || 'Installation registration failed.');
    }
    await storageSet({
      [keys.installationId]: json.installation_id,
      [keys.installationSecret]: json.secret,
    });
    await clearAuthFailure();
    return { installationId: json.installation_id, secret: json.secret };
  }

  async function ensureInstallation() {
    const current = await getInstallation();
    if (current.installationId && current.secret) {
      return current;
    }
    return registerInstallation();
  }

  async function apiRequest(method, path, data) {
    const rawPath = String(path || '');
    const qIndex = rawPath.indexOf('?');
    const pathOnly = qIndex >= 0 ? rawPath.slice(0, qIndex) : rawPath;
    const query = qIndex >= 0 ? rawPath.slice(qIndex) : '';
    const normalizedPath = '/' + pathOnly.replace(/^\/+/, '');
    const body = data === undefined || data === null ? '' : JSON.stringify(data);
    const install = await ensureInstallation();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = Platform.randomNonce();
    const signature = await Platform.signRequest({
      secret: install.secret,
      timestamp,
      nonce,
      method,
      path: normalizedPath,
      body,
    });
    const base = await getApiBase();
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Client': Platform.CLIENT,
      'X-Installation-Id': install.installationId,
      'X-Timestamp': timestamp,
      'X-Nonce': nonce,
      'X-Signature': signature,
    };
    const response = await fetch(base + normalizedPath + query, {
      method: method.toUpperCase(),
      headers,
      body: body === '' ? undefined : body,
    });
    const json = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, json };
  }

  async function apiRequestWithRetry(method, path, data) {
    let result = await apiRequest(method, path, data);

    if (result.status === 401) {
      const errorCode = result.json?.error_code || '';
      await setAuthFailure(errorCode);

      if (Platform.authRecoverableCodes.has(errorCode)) {
        await clearInstallation();
        await registerInstallation();
        result = await apiRequest(method, path, data);
        if (result.ok) {
          await clearAuthFailure();
        }
      }

      return result;
    }

    if (result.ok) {
      await clearAuthFailure();
    }

    return result;
  }

  Platform.getApiBase = getApiBase;
  Platform.getInstallation = getInstallation;
  Platform.clearInstallation = clearInstallation;
  Platform.setAuthFailure = setAuthFailure;
  Platform.clearAuthFailure = clearAuthFailure;
  Platform.registerInstallation = registerInstallation;
  Platform.ensureInstallation = ensureInstallation;
  Platform.apiRequest = apiRequest;
  Platform.apiRequestWithRetry = apiRequestWithRetry;
  Platform.storageGet = storageGet;
  Platform.storageSet = storageSet;
  Platform.isLocalDevApiBase = isLocalDevApiBase;
  Platform.assertSecureApiBase = assertSecureApiBase;

  global.KurdishPlatform = Platform;
})(typeof self !== 'undefined' ? self : globalThis);
