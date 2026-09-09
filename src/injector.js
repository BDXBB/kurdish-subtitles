/**
 * injector.js - Injected script for accessing YouTube's window variables
 * =========================================================================
 * This file is injected into the YouTube page to access internal variables
 */

(function () {
    'use strict';

    const LEGACY_MESSAGE_TYPE = 'FROM_PAGE_SCRIPT';
    const hostname = window.location.hostname;
    const isYouTube = hostname.includes('youtube.com');
    const isFrontendMasters = hostname.includes('frontendmasters.com');

    function postLegacyMessage(payload) {
        if (!payload) return;
        window.postMessage(
            {
                type: LEGACY_MESSAGE_TYPE,
                payload
            },
            '*'
        );
    }

    // ectract data from ytInitialPlayerResponse
    function extractPlayerResponse() {
        try {
            let response = window.ytInitialPlayerResponse;
            try {
                const player = document.querySelector('#movie_player');
                if (player?.getPlayerResponse) {
                    const live = player.getPlayerResponse();
                    if (live?.videoDetails?.videoId) {
                        response = live;
                    }
                }
            } catch (e) { }

            if (response) {
                // extract caption info
                const captionTracks = response.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
                const translationLanguages = response.captions?.playerCaptionsTracklistRenderer?.translationLanguages || [];

                // ectract POT token if available
                let potToken = null;
                try {
                    const player = document.querySelector('#movie_player');
                    if (player?.getPlayerResponse) {
                        const playerResp = player.getPlayerResponse();
                        const trackingUrl = playerResp?.playbackTracking?.videostatsWatchTimeUrl?.baseUrl;
                        if (trackingUrl) {
                            const url = new URL(trackingUrl);
                            potToken = url.searchParams.get('pot');
                        }
                    }
                } catch (e) { }

                return {
                    success: true,
                    videoId: response.videoDetails?.videoId,
                    title: response.videoDetails?.title,
                    captionTracks: captionTracks.map(track => ({
                        baseUrl: (function (url) {
                            try {
                                const parsed = new URL(url, 'https://www.youtube.com');
                                parsed.searchParams.delete('tlang');
                                return parsed.toString();
                            } catch (e) {
                                return String(url || '').replace(/([?&])tlang=[^&]*/g, '$1').replace(/[?&]$/, '');
                            }
                        })(track.baseUrl),
                        languageCode: track.languageCode,
                        name: track.name?.simpleText || track.name?.runs?.[0]?.text,
                        kind: track.kind,
                        isTranslatable: track.isTranslatable,
                        vssId: track.vssId
                    })),
                    translationLanguages: translationLanguages.map(lang => ({
                        languageCode: lang.languageCode,
                        languageName: lang.languageName?.simpleText
                    })),
                    potToken: potToken,
                    timestamp: Date.now()
                };
            }
        } catch (error) {
        }
        return { success: false };
    }

    // ecteqract data from ytplayer.config
    function extractYtPlayerConfig() {
        try {
            if (window.ytplayer?.config?.args?.raw_player_response) {
                const response = window.ytplayer.config.args.raw_player_response;
                return {
                    success: true,
                    source: 'ytplayer.config',
                    captionTracks: response.captions?.playerCaptionsTracklistRenderer?.captionTracks || [],
                    videoId: response.videoDetails?.videoId
                };
            }
        } catch (e) { }
        return { success: false };
    }

    // Watch for changes in ytInitialPlayerResponse
    function watchForPlayerResponse() {
        if (!isYouTube) return;
        let lastData = null;

        const check = () => {
            try {
                const current = JSON.stringify(window.ytInitialPlayerResponse);
                if (current !== lastData) {
                    lastData = current;
                    const data = extractPlayerResponse();
                    if (data.success) {
                        window.postMessage({
                            type: 'KURDISH_SUBTITLES_PLAYER_DATA',
                            data: data
                        }, '*');
                        postLegacyMessage({
                            videoID: data.videoId,
                            captionTracks: data.captionTracks,
                            pathname: window.location.pathname
                        });
                    } else {
                        const fallback = extractYtPlayerConfig();
                        if (fallback.success) {
                            postLegacyMessage({
                                videoID: fallback.videoId,
                                captionTracks: fallback.captionTracks,
                                pathname: window.location.pathname
                            });
                        }
                    }
                }
            } catch (e) { }
        };

        // Initial
        check();

        // Periodic check
        setInterval(check, 500);

        // url changes
        let lastUrl = location.href;
        setInterval(() => {
            if (location.href !== lastUrl) {
                lastUrl = location.href;
                setTimeout(check, 1000);
            }
        }, 500);
    }

    function watchForFrontendMasters() {
        if (!isFrontendMasters) return;
        let lastSlug = null;
        let lastPath = null;
        const check = () => {
            try {
                const slug = window._bs && window._bs.courseSlug;
                const path = window.location.pathname;
                if (slug && (slug !== lastSlug || path !== lastPath)) {
                    lastSlug = slug;
                    lastPath = path;
                    postLegacyMessage({
                        courseSlug: slug,
                        pathname: path
                    });
                }
            } catch (e) { }
        };
        check();
        setInterval(check, 500);
    }

    // extract data on demand
    function handleMessage(event) {
        if (event.source !== window) return;

        const message = event.data;
        if (!message || message.type !== 'KURDISH_SUBTITLES_REQUEST') return;


        let data = extractPlayerResponse();

        if (!data.success) {
            data = extractYtPlayerConfig();
        }

        window.postMessage({
            type: 'KURDISH_SUBTITLES_RESPONSE',
            requestId: message.requestId,
            data: data
        }, '*');
    }

    // Listen for requests
    window.addEventListener('message', handleMessage);

    // Start watching for player response changes
    watchForPlayerResponse();
    watchForFrontendMasters();

    // Notify that the injector is ready
    window.postMessage({
        type: 'KURDISH_SUBTITLES_INJECTOR_READY'
    }, '*');

})();
