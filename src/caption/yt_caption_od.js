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

    /**
     * Use InnerTube API (youtubei/v1/get_transcript)
     * Uses ANDROID client to bypass poToken issue
     */
    async tryInnerTubeAPI(videoId, options = {}) {
        try {

            // Get visitorData from the page
            let visitorData = '';
            try {
                const match = document.documentElement.innerHTML.match(/"visitorData":"([^"]+)"/);
                visitorData = match?.[1] || '';
            } catch (e) { }

            if (!visitorData) {
                return { success: false, error: 'No visitorData' };
            }

            const lang = options.translationLanguage || 'en';
            const params = this.buildInnerTubeParams(videoId, lang);

            const payload = JSON.stringify({
                context: {
                    client: {
                        hl: lang,
                        gl: 'US',
                        clientName: 'IOS',
                        clientVersion: '19.29.1',
                        visitorData: visitorData
                    }
                },
                params: params
            });

            const response = await fetch('https://www.youtube.com/youtubei/v1/get_transcript?prettyPrint=false', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'User-Agent': 'com.google.android.youtube/19.29.37 (Linux; U; Android 11) gzip',
                    'Origin': 'https://www.youtube.com'
                },
                body: payload
            });

            if (!response.ok) {
                return { success: false, error: `HTTP ${response.status}` };
            }

            const data = await response.json();

            // Check for API-level errors
            if (data.error) {
                return { success: false, error: data.error.message || 'API error' };
            }

            // Extract transcript segments - handle both WEB and ANDROID response formats
            const webSegments = data?.actions?.[0]?.updateEngagementPanelAction?.content
                ?.transcriptRenderer?.content?.transcriptSearchPanelRenderer?.body
                ?.transcriptSegmentListRenderer?.initialSegments;

            const androidSegments = data?.actions?.[0]?.elementsCommand?.transformEntityCommand
                ?.arguments?.transformTranscriptSegmentListArguments?.overwrite?.initialSegments;

            const segments = webSegments || androidSegments || [];

            if (segments.length === 0) {
                return { success: false, error: 'No transcript available' };
            }

            // Convert to caption format
            const captions = segments
                .filter(seg => seg?.transcriptSegmentRenderer)
                .map(seg => {
                    const renderer = seg.transcriptSegmentRenderer;

                    // Handle both WEB format (snippet.runs) and ANDROID format (snippet.elementsAttributedString)
                    const webText = renderer?.snippet?.runs?.map(r => r.text || '').join('');
                    const androidText = renderer?.snippet?.elementsAttributedString?.content;
                    const text = webText || androidText || '';

                    const startMs = parseInt(renderer?.startMs || '0', 10);
                    const endMs = parseInt(renderer?.endMs || '0', 10);

                    return {
                        text: text,
                        start: startMs / 1000,
                        dur: (endMs - startMs) / 1000
                    };
                })
                .filter(line => line.text.length > 0);

            if (captions.length === 0) {
                return { success: false, error: 'No valid captions extracted' };
            }

            return {
                success: true,
                source: 'innertube_api',
                captions: captions,
                videoId: videoId
            };

        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    /**
        * Uses the player API to retrieve video data
        * Attempts to fetch subtitles directly using &tlang=, or translates manually
    */
    async tryPlayerAPI(videoId, options = {}) {
        try {

            // ectract visitorData from the page
            let visitorData = '';
            try {
                const html = document.documentElement.innerHTML;
                const vdMatch = html.match(/"visitorData":"([^"]+)"/);
                visitorData = vdMatch?.[1] || '';
            } catch (e) { }

            const payload = JSON.stringify({
                videoId: videoId,
                context: {
                    client: {
                        clientName: 'IOS',
                        clientVersion: '19.29.1',
                        hl: options.translationLanguage || 'en',
                        gl: 'US',
                        visitorData: visitorData
                    }
                }
            });

            const apiKey = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
            const primaryUrl = `https://www.youtube.com/youtubei/v1/player?key=${apiKey}&prettyPrint=false`;
            const fallbackUrl = `https://youtubei.googleapis.com/youtubei/v1/player?key=${apiKey}&prettyPrint=false`;

            let response = await fetch(primaryUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Origin': 'https://www.youtube.com'
                },
                body: payload
            });

            // If the first request fails, try the fallback URL with the same payload
            if (!response.ok) {
                response = await fetch(fallbackUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Origin': 'https://www.youtube.com'
                    },
                    body: payload
                });
            }

            // If it still fails, try the Android payload
            if (!response.ok) {

                const fallbackPayload = JSON.stringify({
                    videoId: videoId,
                    context: {
                        client: {
                            clientName: 'ANDROID',
                            clientVersion: '19.29.37',
                            androidSdkVersion: 30,
                            hl: options.translationLanguage || 'en',
                            gl: 'US',
                            visitorData: visitorData
                        }
                    }
                });

                response = await fetch(primaryUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'User-Agent': 'com.google.android.youtube/19.29.37 (Linux; U; Android 11) gzip',
                        'Origin': 'https://www.youtube.com'
                    },
                    body: fallbackPayload
                });

                if (!response.ok) {
                    response = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'User-Agent': 'com.google.android.youtube/19.29.37 (Linux; U; Android 11) gzip',
                            'Origin': 'https://www.youtube.com'
                        },
                        body: fallbackPayload
                    });
                }
            }

            if (!response.ok) {
                return { success: false, error: `HTTP ${response.status}` };
            }

            const data = await response.json();

            if (data.error) {
                return { success: false, error: data.error.message || 'API error' };
            }

            // extract caption tracks from possible paths
            let captionTracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;

            // if not found, try alternative path
            if (!captionTracks || captionTracks.length === 0) {
                captionTracks = data?.captions?.captionTracks;
            }

            if (!captionTracks || captionTracks.length === 0) {
                return { success: false, error: 'No caption tracks in player response' };
            }

            // first track (usually English)
            const baseUrl = captionTracks[0]?.baseUrl;
            if (!baseUrl) {
                return { success: false, error: 'No baseUrl in caption track' };
            }

            const preferredLang = options.translationLanguage || 'en';

            // use the baseUrl from the first track and add &tlang= if preferred language is not English
            if (preferredLang && preferredLang !== 'en') {
                const translatedUrl = baseUrl + '&tlang=' + preferredLang;

                const translatedResult = await this.fetchCaptionFromBaseUrl(translatedUrl, videoId, true);
                if (translatedResult.success && translatedResult.captions.length > 0) {
                    return translatedResult;
                }
            }

            // Bring the original text and translate it manually
            const sourceResult = await this.fetchCaptionFromBaseUrl(baseUrl, videoId);

            if (!sourceResult.success || sourceResult.captions.length === 0) {
                return { success: false, error: 'Failed to fetch source captions' };
            }

            // If the required language is English, we will return directly
            if (preferredLang === 'en') {
                return sourceResult;
            }

            // Manual translation
            return await this.translateCaptions(sourceResult.captions, preferredLang, videoId);

        } catch (error) {
            return { success: false, error: error.message };
        }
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
            // Add tlang for translation if it exists
            let url = baseUrl;

            const response = await fetch(url, {
                credentials: 'include',
                redirect: 'follow'
            });

            if (!response.ok) {
                return { success: false, error: `HTTP ${response.status}` };
            }

            const text = await response.text();

            if (!text || text.length < 10) {
                return { success: false, error: 'Empty response' };
            }

            // Set the format
            const format = text.trim().startsWith('{') ? 'json' :
                text.includes('<?xml') ? 'xml' : 'vtt';

            const parsed = this.parseCaptionData(text, format);

            if (parsed && parsed.length > 0) {
                return {
                    success: true,
                    source: isTranslated ? 'caption_baseurl_translated' : 'caption_baseurl',
                    isTranslated: isTranslated,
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

        const targetLang = options.translationLanguage || 'en';
        const cacheKey = `${videoId}_${targetLang}`;
        const timeoutMs = Number.isFinite(options.timeout) ? options.timeout : 5000;

        if (this.cache.has(cacheKey) && !options.force) {
            return this.cache.get(cacheKey);
        }

        const methods = [];

        // 1. ytInitialPlayerResponse (fast path)
        const fallbackResult = await this.tryFallbackMethods(videoId, options);
        if (fallbackResult.success) {
            this.cache.set(cacheKey, fallbackResult);
            return fallbackResult;
        }
        methods.push('ytInitialPlayerResponse: ' + fallbackResult.error);

        // 2. Player API
        const playerResult = await this.tryPlayerAPI(videoId, options);
        if (playerResult.success) {
            this.cache.set(cacheKey, playerResult);
            return playerResult;
        }
        methods.push('Player API: ' + playerResult.error);

        // 3. InnerTube API (get_transcript)
        const innerTubeResult = await this.tryInnerTubeAPI(videoId, options);
        if (innerTubeResult.success) {
            this.cache.set(cacheKey, innerTubeResult);
            return innerTubeResult;
        }
        methods.push('InnerTube API: ' + innerTubeResult.error);

        // 4. Waiting for captured api/timedtext
        const timedTextData = await this.waitForCaptionData(timeoutMs);
        if (timedTextData) {
            const parsed = this.parseCaptionData(timedTextData.text, timedTextData.format);
            if (parsed && parsed.length > 0) {
                const result = {
                    success: true,
                    source: 'api_timedtext_captured',
                    captions: parsed,
                    videoId: videoId
                };
                this.cache.set(cacheKey, result);
                return result;
            }
        }
        methods.push('Captured timedtext: no data');

        // 5. Direct attempt from api/timedtext
        const directResult = await this.tryDirectTimedText(videoId, options);
        if (directResult.success) {
            this.cache.set(cacheKey, directResult);
            return directResult;
        }
        methods.push('Direct timedtext: ' + directResult.error);

        // 6. injector.js
        const injectorResult = await this.tryInjectorFallback(videoId, options);
        if (injectorResult.success) {
            this.cache.set(cacheKey, injectorResult);
            return injectorResult;
        }
        methods.push('injector.js: ' + injectorResult.error);

        return {
            success: false,
            error: 'All methods failed',
            details: methods,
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
                    // Build URL with tlang if necessary
                    let url = selectedTrack.baseUrl;
                    if (options.translationLanguage && !url.includes('tlang=')) {
                        url += (url.includes('?') ? '&' : '?') + `tlang=${options.translationLanguage}`;
                    }
                    // Do not add fmt=json3 - use URL as is

                    const response = await fetch(url, { credentials: 'include', redirect: 'follow' });
                    if (response.status === 200) {
                        const text = await response.text();
                        const parsed = this.parseCaptionData(text, this.detectFormat(text));
                        if (parsed && parsed.length > 0) {
                            return {
                                success: true,
                                source: 'ytInitialPlayerResponse',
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
        let track = data.captionTracks[0];
        if (options.languageCode) {
            const preferred = data.captionTracks.find(t =>
                t.languageCode === options.languageCode ||
                t.languageCode?.startsWith(options.languageCode + '-')
            );
            if (preferred) track = preferred;
        }

        if (!track?.baseUrl) {
            return { success: false, error: 'No track URL' };
        }

        // Build URL with translation if needed
        let url = track.baseUrl;
        if (options.translationLanguage && !url.includes('tlang=')) {
            url += (url.includes('?') ? '&' : '?') + `tlang=${options.translationLanguage}`;
        }
        if (!url.includes('fmt=')) {
            url += (url.includes('?') ? '&' : '?') + 'fmt=json3';
        }

        const response = await fetch(url, { credentials: 'include', redirect: 'follow' });
        if (response.status !== 200) {
            return { success: false, error: `HTTP ${response.status}` };
        }

        const text = await response.text();
            const parsed = this.parseCaptionData(text, this.detectFormat(text));

        if (parsed && parsed.length > 0) {
            return {
                success: true,
                source: 'injector_ytInitialPlayerResponse',
                captions: parsed,
                videoId: videoId
            };
        }

        return { success: false, error: 'No captions from injector' };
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
