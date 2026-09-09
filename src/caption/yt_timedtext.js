'use strict';

(() => {
  if (window.__kcfsTimedtextHooked) {
    return;
  }
  window.__kcfsTimedtextHooked = true;

  const DEBUG_TIMEDTEXT = false;
  const TIMEDTEXT_MARKER = 'api/timedtext';
  const SET_TLANG_EVENT = 'KCFS_TIMEDTEXT_SET_TLANG';
  const SET_DEBUG_EVENT = 'KCFS_TIMEDTEXT_DEBUG';
  let lastUrl = '';
  let forcedTlang = '';
  let debugEnabled = Boolean(window.__kcfsTimedtextDebug) || location.href.includes('debug=kurdish');
  
  // Cache for captured timedtext responses
  const responseCache = new Map();
  const CACHE_MAX_SIZE = 5;
  const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes only
  const pendingRequests = new Map(); // Prevent concurrent duplicate requests
  
  // Exponential backoff for rate limiting
  const backoffTimes = [30000, 60000, 120000, 300000]; // 30s, 1m, 2m, 5m
  let backoffIndex = 0;
  let blockedUntil = 0;

  if (!forcedTlang && typeof window.__kcfsTimedtextForcedLang === 'string') {
    forcedTlang = window.__kcfsTimedtextForcedLang;
  }

  // Improve videoId extraction to support multiple patterns
  function extractVideoId(url) {
    try {
      const parsed = new URL(url, window.location.href);
      // Search in multiple parameters
      return parsed.searchParams.get('v') || 
             parsed.searchParams.get('video_id') ||
             parsed.pathname.match(/\/embed\/([^/?]+)/)?.[1] ||
             parsed.searchParams.get('id') ||
             '';
    } catch {
      return '';
    }
  }

  function log(message, value) {
    if (!debugEnabled) return;
    if (value !== undefined) {
    } else {
    }
  }

  function getCacheKey(url) {
    try {
      const parsed = new URL(url, window.location.href);
      const v = parsed.searchParams.get('v') || '';
      const lang = parsed.searchParams.get('lang') || '';
      const tlang = parsed.searchParams.get('tlang') || '';
      return `${v}|${lang}|${tlang}`;
    } catch {
      return url;
    }
  }

  function isValidCaptionResponse(text) {
    if (!text || text.length === 0) return false;
    // Verify that the response contains actual captions and not an error
    if (text.includes('"error"') || text.includes('<error>')) return false;
    if (text.trim().startsWith('{')) {
      try {
        const data = JSON.parse(text);
        // JSON3 format with events
        if (data.events && data.events.length > 0) return true;
        // Legacy format with segments
        if (data.segments && data.segments.length > 0) return true;
        return false;
      } catch (e) {
        return false;
      }
    }
    // VTT format
    if (text.includes('WEBVTT') || text.includes(' --> ')) {
      return text.length > 50; // At least some captions
    }
    return true;
  }

  function cacheResponse(url, text) {
    // Only cache if the response is valid
    if (!isValidCaptionResponse(text)) {
      log('Not caching invalid/empty response for:', url);
      return;
    }
    
    const key = getCacheKey(url);
    // Evict old entries if cache is full
    if (responseCache.size >= CACHE_MAX_SIZE) {
      const now = Date.now();
      for (const [k, v] of responseCache) {
        if (now - v.ts > CACHE_TTL_MS) {
          responseCache.delete(k);
        }
      }
      // If still full, remove oldest
      if (responseCache.size >= CACHE_MAX_SIZE) {
        const oldest = responseCache.keys().next().value;
        responseCache.delete(oldest);
      }
    }
    // Cache with normalized key (v|lang|tlang) for better matching
    responseCache.set(key, { text, ts: Date.now(), url });
    log('Cached timedtext response for:', key);
  }

  function getCachedResponse(url) {
    const key = getCacheKey(url);
    // Try normalized key match
    let cached = responseCache.get(key);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      log('Cache hit:', key);
      return cached.text;
    }
    return null;
  }

  function isBetterRawUrl(candidate, existing) {
    if (!candidate) return false;
    if (!existing) return true;
    // Preference is always for the signed URL
    const candSig = hasSignature(candidate);
    const existSig = hasSignature(existing);
    if (candSig && !existSig) return true;
    if (!candSig && existSig) return false;
    // Avoid fmt=json3
    const candFmt = candidate.includes('fmt=json3');
    const existFmt = existing.includes('fmt=json3');
    if (!candFmt && existFmt) return true; // Prefer without fmt
    if (candFmt && !existFmt) return false;
    const candPot = candidate.includes('pot=');
    const existPot = existing.includes('pot=');
    if (candPot && !existPot) return true;
    return false;
  }

  function hasSignature(url) {
    return url && (url.includes('signature=') || url.includes('sig=') || url.includes('lsig='));
  }

  function hasPotToken(url) {
    return url && url.includes('pot=');
  }

  function updateTimedtextUrl(url, rawUrl, validatedText) {
    if (!url || typeof url !== 'string') return;
    if (!url.includes(TIMEDTEXT_MARKER)) return;
    // Do not store URLs without a signature because they won't work
    if (!hasSignature(url)) {
      log('Skipping URL without signature:', url.substring(0, 100));
      return;
    }
    // We prefer URLs that contain a POT token
    if (!hasPotToken(url) && !validatedText) {
      log('Skipping URL without POT token (waiting for valid one):', url.substring(0, 100));
      return;
    }
    if (url === lastUrl && !isBetterRawUrl(rawUrl, window.__kcfsTimedtextRawUrl)) return;
    lastUrl = url;
    window.__kcfsTimedtextUrl = url;
    window.__kcfsTimedtextRawUrl = rawUrl || url;
    window.__kcfsTimedtextTs = Date.now();
    window.postMessage(
      {
        type: 'KCFS_TIMEDTEXT_URL',
        url,
        rawUrl: rawUrl || url,
        videoId: extractVideoId(url),
        hasSignature: true,
        cachedText: validatedText || null,
        hasCachedText: !!validatedText,
        cachedTextLength: validatedText ? validatedText.length : 0
      },
      '*'
    );
    log('Timedtext URL sent (has POT:', hasPotToken(url), ', has text:', !!validatedText + '):', url.substring(0, 150));
  }

  function applyTlang(url) {
    if (!url || typeof url !== 'string') return { url, rawUrl: url };
    if (!forcedTlang || !url.includes(TIMEDTEXT_MARKER)) {
      return { url, rawUrl: url };
    }
    // Machine-translation rewrite must be explicitly allowed; default is source captions only.
    if (window.__kcfsAllowYoutubeMt !== true) {
      return { url, rawUrl: url };
    }
    try {
      const parsed = new URL(url, window.location.href);
      const current = parsed.searchParams.get('tlang');
      if (current === forcedTlang) return { url, rawUrl: url };
      parsed.searchParams.set('tlang', forcedTlang);
      return { url: parsed.toString(), rawUrl: url };
    } catch {
      return { url, rawUrl: url };
    }
  }

  // Rate limiting helpers
  function isBlocked() {
    return Date.now() < blockedUntil;
  }

  function markBlocked() {
    const ms = backoffTimes[Math.min(backoffIndex, backoffTimes.length - 1)];
    blockedUntil = Date.now() + ms;
    backoffIndex++;
    log('Requests blocked. Backing off for:', ms + 'ms');
    
    // Reset backoff after some time
    setTimeout(() => {
      if (backoffIndex > 0) backoffIndex--;
    }, ms * 2);
  }

  function clearBlock() {
    blockedUntil = 0;
    backoffIndex = 0;
  }

  // Search for previous timedtext requests in Performance API
  function pollForExistingTimedtext() {
    try {
      // We only search for URL from Performance API as a fallback
      // We do not send the URL here - we wait for the validity of the response
      if (!window.__kcfsTimedtextUrl && window.performance?.getEntriesByType) {
        const entries = window.performance.getEntriesByType('resource');
        for (const entry of entries) {
          if (entry.name?.includes(TIMEDTEXT_MARKER) && hasSignature(entry.name)) {
            log('Found signed timedtext in performance entries (storing for later)');
            // We just store it, we don't send it
            window.__kcfsTimedtextUrl = entry.name;
            window.__kcfsTimedtextRawUrl = entry.name;
            window.__kcfsTimedtextTs = Date.now();
            break;
          }
        }
      }
    } catch (e) {
      log('Error polling for existing timedtext:', e);
    }
  }

  const originalFetch = window.fetch;
  const followInFlight = new Set();
  function followTimedtextUrl(followUrl) {
    if (!followUrl || typeof followUrl !== 'string') return;
    let absoluteUrl = followUrl;
    try {
      absoluteUrl = new URL(followUrl, window.location.href).toString();
    } catch {}
    if (followInFlight.has(absoluteUrl)) return;
    followInFlight.add(absoluteUrl);
    originalFetch(absoluteUrl, { credentials: 'include', redirect: 'follow' })
      .then(async (res) => {
        if (res.status === 429) {
          markBlocked();
          return;
        }
        if (!res.ok) return;
        const text = await res.text();
        if (!isValidCaptionResponse(text)) return;
        const finalUrl = res.url || absoluteUrl;
        const finalRawUrl = res.url || absoluteUrl;
        cacheResponse(finalUrl, text);
        updateTimedtextUrl(finalUrl, finalRawUrl, text);
      })
      .catch(() => {})
      .finally(() => followInFlight.delete(absoluteUrl));
  }
  if (typeof originalFetch === 'function') {
    window.fetch = function (...args) {
      const request = args[0];
      const url = typeof request === 'string' ? request : request && request.url;
      const applied = applyTlang(url);
      if (applied.url && applied.url !== url) {
        if (request instanceof Request) {
          args[0] = new Request(applied.url, request);
        } else {
          args[0] = applied.url;
        }
      }
      // Don't send URL immediately - wait for validation
      const result = originalFetch.apply(this, args);
      // Capture response for timedtext requests
      if (applied.url && applied.url.includes(TIMEDTEXT_MARKER)) {
        result.then((response) => {
          if (response.status === 429) {
            markBlocked();
          } else if (response.ok) {
            // Reset backoff on success
            if (backoffIndex > 0) backoffIndex = Math.max(0, backoffIndex - 1);
            response.clone().text().then((text) => {
              // Only cache and send URL if response contains actual caption data
              if (isValidCaptionResponse(text)) {
                const finalUrl = response.url || applied.url;
                const finalRawUrl = response.url || applied.rawUrl;
                cacheResponse(finalUrl, text);
                // Send URL with validated text
                updateTimedtextUrl(finalUrl, finalRawUrl, text);
              } else {
                const fallbackUrl = response.url || applied.url;
                followTimedtextUrl(fallbackUrl);
              }
            }).catch(() => {});
          } else if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers?.get?.('location') || response.headers?.get?.('Location');
            const followUrl = location || response.url || applied.url;
            followTimedtextUrl(followUrl);
          }
        }).catch(() => {});
      }
      return result;
    };
  }

  const originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    const applied = applyTlang(url);
    this.__kcfsUrl = applied.url;
    this.__kcfsRawUrl = applied.rawUrl;
    return originalOpen.apply(this, [method, applied.url, ...Array.prototype.slice.call(arguments, 2)]);
  };

  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    const url = this.__kcfsUrl;
    const rawUrl = this.__kcfsRawUrl;
    if (typeof url === 'string' && url.includes(TIMEDTEXT_MARKER)) {
      this.addEventListener('load', () => {
        // Capture response data only on success
        try {
          if (this.status === 429) {
            markBlocked();
          } else if (this.status >= 200 && this.status < 300) {
            const text = this.responseText || '';
            const finalUrl = this.responseURL || url;
            const finalRawUrl = this.responseURL || rawUrl || url;
            // Only send URL if response contains actual caption data
            if (isValidCaptionResponse(text)) {
              cacheResponse(finalUrl, text);
              updateTimedtextUrl(finalUrl, finalRawUrl, text);
            } else {
              followTimedtextUrl(finalUrl);
            }
          } else if ([301, 302, 303, 307, 308].includes(this.status)) {
            const location = this.getResponseHeader('location') || this.getResponseHeader('Location');
            const followUrl = location || this.responseURL || url;
            followTimedtextUrl(followUrl);
          }
        } catch {}
      });
    }
    return originalSend.apply(this, arguments);
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (!event.data) return;
    if (event.data.type === SET_TLANG_EVENT) {
      const allowMt = event.data.allowYoutubeMt === true;
      window.__kcfsAllowYoutubeMt = allowMt;
      forcedTlang = allowMt ? (event.data.lang || '') : '';
      window.__kcfsTimedtextForcedLang = forcedTlang;
      return;
    }
    if (event.data.type === SET_DEBUG_EVENT) {
      debugEnabled = !!event.data.enabled;
      window.__kcfsTimedtextDebug = debugEnabled;
      return;
    }
    if (event.data.type === 'KCFS_TIMEDTEXT_GET') {
      const url = window.__kcfsTimedtextUrl;
      const rawUrl = window.__kcfsTimedtextRawUrl || url;
      
      // Include cached response if available
      let cached = null;
      if (url) {
        cached = getCachedResponse(url);
      }
      
      // If no validated URL, try to get any URL from performance API as fallback
      let fallbackUrl = null;
      let fallbackRawUrl = null;
      if (!url && window.performance?.getEntriesByType) {
        const entries = window.performance.getEntriesByType('resource');
        for (const entry of entries) {
          if (entry.name?.includes(TIMEDTEXT_MARKER) && hasSignature(entry.name)) {
            fallbackUrl = entry.name;
            fallbackRawUrl = entry.name;
            break;
          }
        }
      }
      
      const finalUrl = url || fallbackUrl;
      const finalRawUrl = rawUrl || fallbackRawUrl;
      
      if (!finalUrl) return;
      
      window.postMessage(
        {
          type: 'KCFS_TIMEDTEXT_URL',
          url: finalUrl,
          rawUrl: finalRawUrl,
          videoId: extractVideoId(finalUrl),
          ts: window.__kcfsTimedtextTs || Date.now(),
          cachedText: cached || null,
          hasCachedText: !!cached,
          cachedTextLength: cached ? cached.length : 0,
          blocked: isBlocked(),
          blockedUntil: blockedUntil,
          validated: !!url // true if from validated source, false if from performance API fallback
        },
        '*'
      );
      return;
    }
    if (event.data.type === 'KCFS_TIMEDTEXT_FETCH') {
      const requestId = event.data.requestId;
      const url = event.data.url;
      if (!url || typeof url !== 'string') return;
      
      // Check if blocked
      if (isBlocked()) {
        window.postMessage(
          {
            type: 'KCFS_TIMEDTEXT_FETCH_RESPONSE',
            requestId,
            ok: false,
            status: 429,
            error: 'Rate limited - backing off',
            blocked: true,
            blockedUntil: blockedUntil
          },
          '*'
        );
        return;
      }
      
      const respond = (payload) => {
        window.postMessage(
          {
            type: 'KCFS_TIMEDTEXT_FETCH_RESPONSE',
            requestId,
            ...payload
          },
          '*'
        );
      };
      // Check cache first to avoid redundant requests
      const cached = getCachedResponse(url);
      if (cached) {
        log('Responding with cached timedtext for:', url);
        respond({ ok: true, status: 200, text: cached, fromCache: true });
        return;
      }
      
      // Prevent concurrent duplicate requests
      if (pendingRequests.has(url)) {
        log('Reusing pending request for:', url);
        pendingRequests.get(url).push(respond);
        return;
      }
      
      // Register the request as pending
      pendingRequests.set(url, [respond]);
      
      // Only fetch if not cached and not pending
      originalFetch(url, { credentials: 'include', redirect: 'follow' })
        .then(async (res) => {
          if (res.status === 429) {
            markBlocked();
          } else if (res.ok) {
            // Reset backoff on success
            if (backoffIndex > 0) backoffIndex = Math.max(0, backoffIndex - 1);
          }
          const text = await res.text();
          if (res.ok && text) {
            cacheResponse(url, text);
          }
          // Reply to all listeners
          const callbacks = pendingRequests.get(url) || [];
          pendingRequests.delete(url);
          callbacks.forEach(cb => cb({ ok: res.ok, status: res.status, text, blocked: res.status === 429 }));
        })
        .catch((error) => {
          const callbacks = pendingRequests.get(url) || [];
          pendingRequests.delete(url);
          callbacks.forEach(cb => cb({ ok: false, status: 0, error: String(error || '') }));
        });
    }
  });

  // Run the search for previous requests immediately and periodically
  pollForExistingTimedtext();
  setTimeout(pollForExistingTimedtext, 500);
  setTimeout(pollForExistingTimedtext, 1500);
  
  // Send a notification that the listener is ready
  window.postMessage({ type: 'KCFS_TIMEDTEXT_LISTENER_READY' }, '*');
  log('Timedtext listener initialized');
})();
