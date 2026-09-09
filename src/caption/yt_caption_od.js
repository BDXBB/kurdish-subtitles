/**
* YouTube Caption
* Monitors API/TimedText requests first
* Only uses the response if it is 200 and not empty
* Falls back on other methods only if they fail
 */

const __kcfsODGlobal = (typeof window !== 'undefined'
    ? (window.__kcfsCaptionODGlobal = window.__kcfsCaptionODGlobal || { patched: false })
    : { patched: false });

class YouTubeCaptionOD {
    constructor() {
        this.cache = new Map();
        this.pendingRequests = new Map();
        this.lastRequestTime = 0;
        this.minInterval = 1000; // 1 second between requests
        this.isMonitoring = false;
        this.captionData = null;
        this.baseUrl = null;
    }


    // Start monitoring API/TimedText requests
    init() {
        if (this.isMonitoring) return;
        this.isMonitoring = true;

        // Prevent stacking monkey-patches across multiple instances
        if (__kcfsODGlobal.patched) {
            return;
        }
        __kcfsODGlobal.patched = true;

        // Monitor api/timedtext requests
        this.monitorTimedTextRequests();

        // Monitor responses 
        this.monitorResponses();

    }


    // check if URL has signature parameters
    hasSignature(url) {
        if (!url || typeof url !== 'string') return false;
        return url.includes('signature=') || url.includes('sig=') || url.includes('lsig=');
    }

    // Monitor api/timedtext requests
    monitorTimedTextRequests() {
        // catch XMLHttpRequest
        const originalOpen = XMLHttpRequest.prototype.open;
        const originalSend = XMLHttpRequest.prototype.send;
        const self = this;

        XMLHttpRequest.prototype.open = function (method, url, ...args) {
            if (typeof url === 'string' && url.includes('api/timedtext')) {
                // save request info
                this._captionRequest = {
                    url: url,
                    method: method,
                    timestamp: Date.now()
                };

                // enstract baseUrl only if URL is signed
                if (!self.baseUrl && url.includes('api/timedtext')) {
                    try {
                        // check for signature parameters before storing baseUrl
                        if (self.hasSignature(url)) {
                            self.baseUrl = url; // Store the full URL with signature parameters
                        }
                    } catch (e) { }
                }

            }
            return originalOpen.apply(this, [method, url, ...args]);
        };

        XMLHttpRequest.prototype.send = function (body, ...args) {
            if (this._captionRequest) {
                // Add response listener
                const originalOnLoad = this.onload;
                const originalOnError = this.onerror;
                const originalOnReadyStateChange = this.onreadystatechange;

                this.onreadystatechange = function () {
                    if (this.readyState === 4) {
                        self.handleResponse(this, this._captionRequest);
                    }
                    if (originalOnReadyStateChange) {
                        originalOnReadyStateChange.apply(this, arguments);
                    }
                };
            }
            return originalSend.apply(this, [body, ...args]);
        };

        // Also monitor fetch API
        const originalFetch = window.fetch;
        window.fetch = async function (url, options = {}) {
            const urlStr = url.toString ? url.toString() : url;

            if (urlStr.includes('api/timedtext')) {

                try {
                    const response = await originalFetch.apply(this, arguments);

                    const clonedResponse = response.clone();
                    clonedResponse.text().then(text => {
                        if (response.status === 200 && text && text.length > 0) {
                            self.captionData = {
                                text: text,
                                url: urlStr,
                                timestamp: Date.now()
                            };
                        }
                    }).catch(() => { });

                    return response;
                } catch (error) {
                    throw error;
                }
            }

            return originalFetch.apply(this, arguments);
        };
    }


    monitorResponses() {
    }

    // handle API/TimedText responses
    handleResponse(xhr, requestInfo) {
        const status = xhr.status;
        const responseText = xhr.responseText;


        // check for 200 status and non-empty response
        if (status === 200 && responseText && responseText.length > 0) {
            // Check if response is valid JSON with expected fields, or if it looks like VTT/SRT
            try {
                const jsonData = JSON.parse(responseText);
                if (jsonData.events || jsonData.segments || (Array.isArray(jsonData) && jsonData.length > 0)) {
                    this.captionData = {
                        text: responseText,
                        url: requestInfo.url,
                        timestamp: Date.now(),
                        format: this.detectFormat(responseText)
                    };
                }
            } catch (e) {
                // may not be JSON, could be VTT or SRT
                if (responseText.includes('WEBVTT') || responseText.includes(' --> ')) {
                    this.captionData = {
                        text: responseText,
                        url: requestInfo.url,
                        timestamp: Date.now(),
                        format: 'vtt'
                    };
                }
            }
        } else {
        }
    }


    // select data format (json, vtt, xml, unknown)
    detectFormat(text) {
        try {
            JSON.parse(text);
            return 'json';
        } catch (e) {
            if (text.includes('WEBVTT')) return 'vtt';
            if (text.includes('<transcript')) return 'xml';
            return 'unknown';
        }
    }

    /**
     * Wait for available data while monitoring window.__kcfsTimedtextUrl
     */
    async waitForCaptionData(timeout = 3000) {
        const startTime = Date.now();

        // Try to get from global variable first
        if (window.__kcfsTimedtextUrl && window.__kcfsTimedtextRawUrl) {
            try {
                // Check the cache on the main page
                const videoId = this.getVideoId();
                if (videoId && window.__kcfsTimedtextUrl.includes(videoId)) {
                    // Send a message to get the cached response
                    const cached = await this.requestCachedTimedtext();
                    if (cached) {
                        return cached;
                    }
                }
            } catch (e) { }
        }

        while (Date.now() - startTime < timeout) {
            if (this.captionData && (Date.now() - this.captionData.timestamp < 5000)) {
                return this.captionData;
            }
            await new Promise(r => setTimeout(r, 100));
        }

        return null;
    }

    /**
     * Request the cached response from yt_timedtext
     */
    requestCachedTimedtext() {
        return new Promise((resolve) => {
            const timeout = setTimeout(() => resolve(null), 3000); // Increase timeout to 3 seconds

            const handler = (event) => {
                if (event.data?.type === 'KCFS_TIMEDTEXT_URL' && event.data.cachedText) {
                    clearTimeout(timeout);
                    window.removeEventListener('message', handler);
                    resolve({
                        text: event.data.cachedText,
                        url: event.data.url,
                        timestamp: Date.now()
                    });
                }
            };

            window.addEventListener('message', handler);
            window.postMessage({ type: 'KCFS_TIMEDTEXT_GET' }, '*');
        });
    }

    /**
     * varint encoding for protobuf
     */
    encodeVarint(value) {
        const bytes = [];
        while (value > 0x7f) {
            bytes.push((value & 0x7f) | 0x80);
            value >>>= 7;
        }
        bytes.push(value);
        return bytes;
    }

    /**
     * Build protobuf-encoded params for InnerTube API
     */
    buildInnerTubeParams(videoId, lang = 'en') {
        const encoder = new TextEncoder();

        // Inner protobuf: language params
        const innerParts = [
            0x0a, 0x03, ...encoder.encode('asr'),           // Field 1, "asr"
            0x12, lang.length, ...encoder.encode(lang),      // Field 2, language code
            0x1a, 0x00                                       // Field 3, empty
        ];
        const innerBuf = new Uint8Array(innerParts);
        const innerB64 = btoa(String.fromCharCode(...innerBuf));
        const innerEncoded = encodeURIComponent(innerB64);

        // Outer protobuf
        const panelName = 'engagement-panel-searchable-transcript-search-panel';
        const outerParts = [
            0x0a, videoId.length, ...encoder.encode(videoId),           // Field 1, video ID
            0x12, innerEncoded.length, ...encoder.encode(innerEncoded), // Field 2, language params
            0x18, 0x01,                                                  // Field 3, value 1
            0x2a, panelName.length, ...encoder.encode(panelName),       // Field 5, panel name
            0x30, 0x01,                                                  // Field 6, value 1
            0x38, 0x01,                                                  // Field 7, value 1
            0x40, 0x01                                                   // Field 8, value 1
        ];

        return btoa(String.fromCharCode(...outerParts));
    }

    getYoutubeHelpers() {
        return (typeof globalThis !== 'undefined' && globalThis.KurdishYoutubeCaptions)
            ? globalThis.KurdishYoutubeCaptions
            : null;
    }

    getInnertubeApiKey() {
        try {
            if (typeof ytcfg !== 'undefined' && ytcfg.get) {
                const key = ytcfg.get('INNERTUBE_API_KEY');
                if (key) return key;
            }
        } catch (e) { }
        return 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
    }

    getInnertubeWebContext() {
        try {
            if (typeof ytcfg !== 'undefined' && ytcfg.get) {
                const ctx = ytcfg.get('INNERTUBE_CONTEXT');
                if (ctx && ctx.client) {
                    return {
                        client: {
                            ...ctx.client,
                            hl: 'en',
                            gl: ctx.client.gl || 'US',
                        },
                        user: ctx.user || { enableSafetyMode: false },
                        request: ctx.request || { useSsl: true },
                    };
                }
            }
        } catch (e) { }
        return {
            client: {
                clientName: 'WEB',
                clientVersion: '2.20250222.10.00',
                hl: 'en',
                gl: 'US',
            },
            user: { enableSafetyMode: false },
            request: { useSsl: true },
        };
    }

    sourceTrackPreferredCodes(options = {}) {
        const codes = [];
        if (options.languageCode) codes.push(options.languageCode);
        codes.push('en');
        return codes;
    }

    /**
     * Legacy InnerTube get_transcript entry point.
     * Isolated-world POSTs return HTTP 400; acquisition uses page tracks instead.
     */
    async tryInnerTubeAPI(videoId, options = {}) {
        return {
            success: false,
            error: 'get_transcript disabled (isolated-world HTTP 400)',
            status: 400,
            videoId,
        };
    }

    /**
     * Legacy youtubei/v1/player entry point.
     * Isolated-world POSTs return HTTP 400; acquisition uses page tracks instead.
     */
    async tryPlayerAPI(videoId, options = {}) {
        return {
            success: false,
            error: 'player API disabled (isolated-world HTTP 400)',
            status: 400,
            videoId,
        };
    }

    /**
     * Google Translate API
     * translate each caption text individually to preserve timing
     */
    async translateCaptions(captions, targetLang, videoId) {
        try {
            // combine all texts for translation
            const texts = captions.map(c => c.text);
            const translatedTexts = await this.batchTranslate(texts, 'auto', targetLang);

            if (!translatedTexts || translatedTexts.length !== captions.length) {
                return { success: false, error: 'Translation failed' };
            }

            const translatedCaptions = captions.map((cap, i) => ({
                ...cap,
                text: translatedTexts[i] || cap.text
            }));

            return {
                success: true,
                source: 'translated',
                captions: translatedCaptions,
                videoId: videoId
            };

        } catch (error) {
            return { success: false, error: 'Translation error: ' + error.message };
        }
    }

    /**
     * Translation of a batch of texts
     */
    async batchTranslate(texts, sourceLang, targetLang) {
        try {
            // Translator of 10 texts in one request to avoid rate limiting
            const batchSize = 10;
            const results = [];

            for (let i = 0; i < texts.length; i += batchSize) {
                const batch = texts.slice(i, i + batchSize);
                const batchText = batch.join('\n__SEP__\n');

                const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sourceLang}&tl=${targetLang}&dt=t&q=${encodeURIComponent(batchText)}`;

                const response = await fetch(url);
                if (!response.ok) {
                    return null;
                }

                const data = await response.json();

                if (data && data[0]) {
                    const translated = data[0].map(item => item[0]).join('');
                    const parts = translated.split('__SEP__').map(s => s.trim());
                    results.push(...parts);
                } else {
                    return null;
                }

                // Slight delay between payments
                if (i + batchSize < texts.length) {
                    await new Promise(r => setTimeout(r, 100));
                }
            }

            return results;

        } catch (error) {
            return null;
        }
    }

    /**
     * get caption form baseUrl
     */
    async fetchCaptionFromBaseUrl(baseUrl, videoId, isTranslated = false) {
        try {
            const helpers = this.getYoutubeHelpers();
            let url = helpers?.stripTlang ? helpers.stripTlang(baseUrl) : baseUrl;
            if (!url) {
                return { success: false, error: 'Empty caption URL' };
            }

            const response = await fetch(url, { credentials: 'include', redirect: 'follow' });
            if (response.status === 429) {
                return { success: false, error: 'HTTP 429', status: 429 };
            }
            if (!response.ok) {
                return { success: false, error: `HTTP ${response.status}`, status: response.status };
            }

            const text = await response.text();
            const format = this.detectFormat(text);
            const parsed = this.parseCaptionData(text, format);

            if (parsed && parsed.length > 0) {
                return {
                    success: true,
                    source: isTranslated ? 'caption_baseurl_translated' : 'caption_baseurl',
                    isTranslated: false,
                    captions: parsed,
                    videoId: videoId
                };
            }

            return { success: false, error: 'No captions parsed' };

        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    /**
        * Get the caption (main method)
        * Try the methods one by one until you succeed
     */
    async getCaptions(options = {}) {
        const videoId = this.getVideoId();
        if (!videoId) {
            return { success: false, error: 'No video ID' };
        }

        const helpers = this.getYoutubeHelpers();
        const acquisitionOptions = {
            ...options,
            translationLanguage: undefined,
        };
        const cacheKey = `${videoId}_source`;
        const timeoutMs = Number.isFinite(options.timeout) ? options.timeout : 5000;

        if (this.cache.has(cacheKey) && !options.force) {
            return this.cache.get(cacheKey);
        }

        const methods = [];

        // Prefer page-sourced tracks (MAIN-world injector) over InnerTube POSTs from the
        // isolated world, which often get HTTP 400 with stale/mismatched client context.
        const injectorResult = await this.tryInjectorFallback(videoId, acquisitionOptions);
        if (injectorResult.success) {
            this.cache.set(cacheKey, injectorResult);
            return injectorResult;
        }
        methods.push('injector.js: ' + injectorResult.error);
        if (helpers?.isRateLimited?.(injectorResult.status)) {
            return {
                success: false,
                error: 'Rate limited acquiring source captions',
                details: methods,
                status: 429,
                videoId,
            };
        }

        const fallbackResult = await this.tryFallbackMethods(videoId, acquisitionOptions);
        if (fallbackResult.success) {
            this.cache.set(cacheKey, fallbackResult);
            return fallbackResult;
        }
        methods.push('ytInitialPlayerResponse: ' + fallbackResult.error);
        if (helpers?.isRateLimited?.(fallbackResult.status)) {
            return {
                success: false,
                error: 'Rate limited acquiring source captions',
                details: methods,
                status: 429,
                videoId,
            };
        }

        const timedTextData = await this.waitForCaptionData(Math.min(timeoutMs, 2000));
        if (timedTextData) {
            const parsed = this.parseCaptionData(timedTextData.text, timedTextData.format);
            if (parsed && parsed.length > 0) {
                const result = {
                    success: true,
                    source: 'api_timedtext_captured',
                    isTranslated: false,
                    captions: parsed,
                    videoId: videoId
                };
                this.cache.set(cacheKey, result);
                return result;
            }
        }
        methods.push('Captured timedtext: no data');

        const directResult = await this.tryDirectTimedText(videoId, acquisitionOptions);
        if (directResult.success) {
            this.cache.set(cacheKey, directResult);
            return directResult;
        }
        methods.push('Direct timedtext: ' + directResult.error);

        // Do NOT POST youtubei/v1/player or get_transcript from the isolated world.
        // ytcfg / live WEB context lives in the MAIN world; hardcoded client versions get HTTP 400,
        // and cascading to the googleapis youtubei player host (legacy) compounded the failure.
        // Page-sourced tracks + timedtext capture are the supported acquisition path.
        methods.push('Player API: skipped (unstable without live MAIN-world ytcfg)');
        methods.push('InnerTube API: skipped (unstable without live MAIN-world ytcfg)');

        return {
            success: false,
            error: 'All methods failed',
            details: methods,
            status: injectorResult.status || fallbackResult.status || directResult.status,
            videoId: videoId
        };
    }

    /**
     * Try direct fetch from api/timedtext using yt_timedtext cache
     */
    async tryDirectTimedText(videoId, options) {
        try {
            // Rely only on cachedText from yt_timedtext
            const listenerResult = await this.tryTimedtextListener(videoId, options);
            if (listenerResult.success) {
                return listenerResult;
            }

            // Do not try to fetch directly from URL - DNR handles this
            // If cachedText is not available, fail and wait for other attempts
            return { success: false, error: 'No cached text available' };

        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    /**
     * Try using yt_timedtext
     */
    tryTimedtextListener(videoId, options) {
        return new Promise((resolve) => {
            const startTime = Date.now();
            const TIMEOUT = Math.max(2000, Number.isFinite(options.timeout) ? options.timeout : 8000);
            let timeoutId = null;

            const cleanup = () => {
                window.removeEventListener('message', handler);
                if (timeoutId) clearTimeout(timeoutId);
            };

            const handler = (event) => {
                if (event.data?.type === 'KCFS_TIMEDTEXT_URL') {

                    // Use cachedText directly - this is the original response from YouTube
                    if (event.data.cachedText) {
                        cleanup();
                        // Check if the text is valid
                        const text = event.data.cachedText.trim();
                        if (text.length < 10) {
                            resolve({ success: false, error: 'Cached text too short' });
                            return;
                        }

                        const parsed = this.parseCaptionData(text, this.detectFormat(text));
                        if (parsed && parsed.length > 0) {
                            resolve({
                                success: true,
                                source: 'api_timedtext_listener_cache',
                                captions: parsed,
                                videoId: videoId
                            });
                            return;
                        }
                    }

                    // If the URL is not verified (without POT), wait a little
                    if (event.data.validated === false) {
                        // Do not resolve the Promise yet - wait for another message
                        return;
                    }

                    // Do not try to fetch from URL because DNR handles that
                    cleanup();
                    resolve({ success: false, error: 'No cached text available' });
                }
            };

            window.addEventListener('message', handler);

            timeoutId = setTimeout(() => {
                cleanup();
                resolve({ success: false, error: 'Timeout' });
            }, TIMEOUT);

            // Use KCFS_TIMEDTEXT_GET to get cachedText
            window.postMessage({ type: 'KCFS_TIMEDTEXT_GET' }, '*');
        });
    }

    /**
     * Fetch caption directly from URL
     */
    async fetchFromUrl(url, options = {}) {
        try {
            const response = await fetch(url, { credentials: 'include', redirect: 'follow' });
            if (!response.ok) {
                return { success: false, error: `HTTP ${response.status}` };
            }
            const text = await response.text();
            const parsed = this.parseCaptionData(text, 'json');
            if (parsed && parsed.length > 0) {
                return {
                    success: true,
                    source: 'api_timedtext_direct',
                    captions: parsed,
                    videoId: this.getVideoId()
                };
            }
            return { success: false, error: 'No captions in response' };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    /**
     * Try alternative methods
     */
    async tryFallbackMethods(videoId, options) {
        // Try from ytInitialPlayerResponse
        try {
            const ytData = window.ytInitialPlayerResponse;
            if (ytData?.captions?.playerCaptionsTracklistRenderer?.captionTracks) {
                const tracks = ytData.captions.playerCaptionsTracklistRenderer.captionTracks;

                // Choose the best track
                let selectedTrack = tracks[0];
                if (options.languageCode) {
                    const preferred = tracks.find(t =>
                        t.languageCode === options.languageCode ||
                        t.languageCode?.startsWith(options.languageCode + '-')
                    );
                    if (preferred) selectedTrack = preferred;
                }

                if (selectedTrack?.baseUrl) {
                    const helpers = this.getYoutubeHelpers();
                    let url = helpers?.stripTlang
                        ? helpers.stripTlang(selectedTrack.baseUrl)
                        : selectedTrack.baseUrl;

                    const response = await fetch(url, { credentials: 'include', redirect: 'follow' });
                    if (response.status === 429) {
                        return { success: false, error: 'HTTP 429', status: 429 };
                    }
                    if (response.status === 200) {
                        const text = await response.text();
                        const parsed = this.parseCaptionData(text, this.detectFormat(text));
                        if (parsed && parsed.length > 0) {
                            return {
                                success: true,
                                source: 'ytInitialPlayerResponse',
                                isTranslated: false,
                                captions: parsed,
                                videoId: videoId
                            };
                        }
                    }
                }
            }
        } catch (e) {
        }

        return { success: false, error: 'Fallback failed' };
    }

    /**
     * Parse caption data
     */
    parseCaptionData(text, format) {
        try {
            // Check that the text is valid and not empty
            if (!text || text.length < 10) {
                return [];
            }

            // Remove any invisible characters at the beginning
            text = text.trim();

            if (format === 'json' || text.startsWith('{')) {
                // Check that JSON is complete (closing braces)
                if (!text.endsWith('}')) {
                    return [];
                }

                const data = JSON.parse(text);
                const events = data.events || [];

                return events.map(event => {
                    if (!event.segs) return null;

                    const startTime = event.tStartMs / 1000;
                    const duration = event.dDurationMs / 1000;
                    const text = event.segs
                        .map(seg => seg.utf8 || '')
                        .join('')
                        .replace(/\s+/g, ' ')
                        .trim();

                    return {
                        start: startTime,
                        end: startTime + duration,
                        text: text
                    };
                }).filter(Boolean);

            } else if (format === 'vtt' || text.includes('WEBVTT')) {
                return this.parseVTT(text);
            } else if (format === 'xml' || text.startsWith('<?xml') || text.includes('<timedtext')) {
                return this.parseXMLSrv3(text);
            }
        } catch (e) {
        }
        return [];
    }

    /**
     * Parse XML srv3 (YouTube format)
     */
    parseXMLSrv3(text) {
        try {
            const captions = [];

            // Use regex to extract paragraphs <p>...</p>
            // YouTube srv3 format: <p t="start_ms" d="duration_ms">text</p>
            const pRegex = /<p[^>]*t="(\d+)"[^>]*(?:d="(\d+)")?[^>]*>([\s\S]*?)<\/p>/g;
            let match;
            let lastEndTime = 0;

            while ((match = pRegex.exec(text)) !== null) {
                const startMs = parseInt(match[1], 10);
                let durationMs = parseInt(match[2] || '0', 10);
                const content = match[3];

                // If there is no duration, try estimating it from the next caption
                if (durationMs === 0) {
                    // Search for the next start time in the text
                    const nextMatch = text.substring(match.index + match[0].length).match(/<p[^>]*t="(\d+)"/);
                    if (nextMatch) {
                        durationMs = parseInt(nextMatch[1], 10) - startMs;
                    } else {
                        // If there is no next, give a default duration of 5 seconds
                        durationMs = 5000;
                    }
                }

                // Make sure end is not less than start
                if (durationMs < 100) {
                    durationMs = 3000; // minimum 3 seconds
                }

                // Debug first few captions
                if (captions.length < 3) {
                }

                // Extract text from <s>...</s> or direct content
                let captionText = '';
                const sRegex = /<s[^>]*>([^<]*)<\/s>/g;
                let sMatch;

                while ((sMatch = sRegex.exec(content)) !== null) {
                    captionText += sMatch[1];
                }

                // If there is no <s>, take the content directly
                if (!captionText) {
                    captionText = content.replace(/<[^>]+>/g, '').trim();
                }

                if (captionText) {
                    captions.push({
                        start: startMs / 1000,
                        end: (startMs + durationMs) / 1000,
                        text: captionText.trim()
                    });
                }
            }

            return captions;
        } catch (e) {
            return [];
        }
    }

    /**
     * Parse VTT
     */
    parseVTT(text) {
        const captions = [];
        const lines = text.split('\n');
        let currentCaption = null;

        for (const line of lines) {
            if (line.includes(' --> ')) {
                const [start, end] = line.split(' --> ').map(t => this.parseTime(t));
                currentCaption = { start, end, text: '' };
            } else if (currentCaption && line.trim()) {
                currentCaption.text += (currentCaption.text ? ' ' : '') + line.trim();
            } else if (currentCaption && !line.trim() && currentCaption.text) {
                captions.push(currentCaption);
                currentCaption = null;
            }
        }

        if (currentCaption && currentCaption.text) {
            captions.push(currentCaption);
        }

        return captions;
    }

    /**
     * Convert VTT time to seconds
     */
    parseTime(timeStr) {
        const parts = timeStr.split(':');
        const seconds = parseFloat(parts.pop());
        const minutes = parseInt(parts.pop()) || 0;
        const hours = parseInt(parts.pop()) || 0;
        return hours * 3600 + minutes * 60 + seconds;
    }

    /**
     * Extract video ID
     */
    getVideoId() {
        const urlParams = new URLSearchParams(window.location.search);
        return urlParams.get('v');
    }

    /**
     * Inject injector.js to access window.ytInitialPlayerResponse
     */
    async injectAndExtract() {
        return new Promise((resolve) => {
            // Check if the script is already injected
            if (document.querySelector('script[data-kurdish-subtitles-injector]')) {
                // Request data directly
                this.requestPlayerData(resolve);
                return;
            }

            const script = document.createElement('script');
            script.src = chrome.runtime.getURL('src/injector.js');
            script.setAttribute('data-kurdish-subtitles-injector', 'true');

            script.onload = () => {
                script.remove();
                this.requestPlayerData(resolve);
            };

            script.onerror = () => {
                script.remove();
                resolve({ success: false, error: 'Failed to inject script' });
            };

            (document.head || document.documentElement).appendChild(script);
        });
    }

    /**
     * Request player data from injector
     */
    requestPlayerData(resolve) {
        const timeout = setTimeout(() => {
            window.removeEventListener('message', handler);
            resolve({ success: false, error: 'Injector timeout' });
        }, 3000);

        const handler = (event) => {
            if (event.data?.type === 'KURDISH_SUBTITLES_RESPONSE') {
                clearTimeout(timeout);
                window.removeEventListener('message', handler);
                resolve(event.data.data || { success: false });
            }
        };

        window.addEventListener('message', handler);

        window.postMessage({
            type: 'KURDISH_SUBTITLES_REQUEST',
            requestId: Date.now()
        }, '*');
    }

    /**
     * Use injector.js as last attempt
     */
    async tryInjectorFallback(videoId, options) {

        const data = await this.injectAndExtract();

        if (!data.success || !data.captionTracks?.length) {
            return { success: false, error: 'No caption data from injector' };
        }

        // Choose the best track
        const helpers = this.getYoutubeHelpers();
        let track = helpers?.pickSourceCaptionTrack
            ? helpers.pickSourceCaptionTrack(data.captionTracks, this.sourceTrackPreferredCodes(options))
            : data.captionTracks[0];
        if (!track && options.languageCode) {
            const preferred = data.captionTracks.find(t =>
                t.languageCode === options.languageCode ||
                t.languageCode?.startsWith(options.languageCode + '-')
            );
            if (preferred) track = preferred;
        }
        if (!track) track = data.captionTracks[0];

        if (!track?.baseUrl) {
            return { success: false, error: 'No track URL' };
        }

        // Build source caption URL only (never YouTube tlang machine translation)
        let url = helpers?.stripTlang ? helpers.stripTlang(track.baseUrl) : track.baseUrl;
        if (!url.includes('fmt=')) {
            url += (url.includes('?') ? '&' : '?') + 'fmt=json3';
        }

        const pageFetch = await this.fetchTimedtextFromMainWorld(url);
        if (pageFetch.status === 429) {
            return { success: false, error: 'HTTP 429', status: 429 };
        }
        if (pageFetch.ok && pageFetch.text) {
            const parsed = this.parseCaptionData(pageFetch.text, this.detectFormat(pageFetch.text));
            if (parsed && parsed.length > 0) {
                return {
                    success: true,
                    source: 'injector_ytInitialPlayerResponse',
                    isTranslated: false,
                    captions: parsed,
                    videoId: videoId
                };
            }
        }

        const response = await fetch(url, { credentials: 'include', redirect: 'follow' });
        if (response.status === 429) {
            return { success: false, error: 'HTTP 429', status: 429 };
        }
        if (response.status !== 200) {
            return { success: false, error: `HTTP ${response.status}`, status: response.status };
        }

        const text = await response.text();
            const parsed = this.parseCaptionData(text, this.detectFormat(text));

        if (parsed && parsed.length > 0) {
            return {
                success: true,
                source: 'injector_ytInitialPlayerResponse',
                isTranslated: false,
                captions: parsed,
                videoId: videoId
            };
        }

        return { success: false, error: 'No captions from injector' };
    }

    fetchTimedtextFromMainWorld(url, timeoutMs = 4000) {
        return new Promise((resolve) => {
            const requestId = `od_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const timer = setTimeout(() => {
                window.removeEventListener('message', handler);
                resolve({ ok: false, status: 0, text: '' });
            }, timeoutMs);
            const handler = (event) => {
                if (event.source !== window) return;
                if (event.data?.type !== 'KCFS_TIMEDTEXT_FETCH_RESPONSE') return;
                if (event.data.requestId !== requestId) return;
                clearTimeout(timer);
                window.removeEventListener('message', handler);
                resolve({
                    ok: !!event.data.ok,
                    status: event.data.status || 0,
                    text: event.data.text || '',
                    blocked: !!event.data.blocked,
                });
            };
            window.addEventListener('message', handler);
            window.postMessage({ type: 'KCFS_TIMEDTEXT_FETCH', requestId, url }, '*');
        });
    }

    /**
     * Convert to SRT
     */
    toSRT(captions) {
        return captions.map((cap, i) => {
            const start = this.formatTimeSRT(cap.start);
            const end = this.formatTimeSRT(cap.end);
            return `${i + 1}\n${start} --> ${end}\n${cap.text}\n`;
        }).join('\n');
    }

    formatTimeSRT(seconds) {
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        const s = Math.floor(seconds % 60);
        const ms = Math.floor((seconds % 1) * 1000);
        return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')},${ms.toString().padStart(3, '0')}`;
    }
}

// Export
if (typeof window !== 'undefined') {
    window.YouTubeCaptionOD = YouTubeCaptionOD;

    // Automatic initialization
    const captionFetcher = new YouTubeCaptionOD();
    captionFetcher.init();
    window.__kcfsCaptionODInstance = captionFetcher;
}
