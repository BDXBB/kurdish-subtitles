/**
 * YouTube Caption Fetcher
 * JavaScript class to fetch and parse YouTube video captions, supporting multiple languages and formats.
 */

class YouTubeCaptionFetcher {
    constructor() {
        this.captionCache = new Map();
    }

    // Extract video ID from URL
    extractVideoId(url) {
        const patterns = [
            /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
            /^([a-zA-Z0-9_-]{11})$/
        ];
        
        for (const pattern of patterns) {
            const match = url.match(pattern);
            if (match) return match[1];
        }
        return null;
    }

    // Get video data (ytInitialPlayerResponse) either from the current page or by fetching the video URL
    async fetchVideoData(videoId) {
        try {
            // try to get from current page first
            const ytData = this.getYtDataFromPage();
            if (ytData && ytData.videoDetails?.videoId === videoId) {
                return ytData;
            }

            // if the data is not available, fetch it from the URL
            const url = `https://www.youtube.com/watch?v=${videoId}`;
            const response = await fetch(url, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    'Accept-Language': 'en-US,en;q=0.9'
                }
            });
            
            const html = await response.text();
            const playerResponseMatch = html.match(/ytInitialPlayerResponse\s*=\s*({.+?});/);
            
            if (!playerResponseMatch) {
                throw new Error('could not find data ytInitialPlayerResponse in the page');
            }
            
            return JSON.parse(playerResponseMatch[1]);
        } catch (error) {
            throw error;
        }
    }

    // Get ytInitialPlayerResponse from the current page if available
    getYtDataFromPage() {
        if (typeof window !== 'undefined' && window.ytInitialPlayerResponse) {
            return window.ytInitialPlayerResponse;
        }
        
        // enstract ytInitialPlayerResponse from DOM
        const scripts = document.querySelectorAll('script');
        for (const script of scripts) {
            const text = script.textContent;
            if (text.includes('ytInitialPlayerResponse')) {
                const match = text.match(/ytInitialPlayerResponse\s*=\s*({.+?});/);
                if (match) {
                    try {
                        return JSON.parse(match[1]);
                    } catch (e) {
                        continue;
                    }
                }
            }
        }
        return null;
    }

    // Get available caption tracks from player response
    getCaptionTracks(playerResponse) {
        const captions = playerResponse?.captions?.playerCaptionsTracklistRenderer;
        if (!captions) return [];
        return captions.captionTracks || [];
    }

    // Get available translation languages from player response
    getTranslationLanguages(playerResponse) {
        const captions = playerResponse?.captions?.playerCaptionsTracklistRenderer;
        if (!captions) return [];
        return captions.translationLanguages || [];
    }

    
    // Get caption from URL
    async fetchCaption(captionTrack, options = {}) {
        try {
            let url = captionTrack.baseUrl;
            const params = new URLSearchParams();
            
            if (options.format) {
                params.append('fmt', options.format);
            }
            
            const helpers = (typeof globalThis !== 'undefined' && globalThis.KurdishYoutubeCaptions)
                ? globalThis.KurdishYoutubeCaptions
                : null;
            if (
                options.translationLanguage &&
                helpers?.shouldRequestYoutubeMachineTranslation?.() === true
            ) {
                params.append('tlang', options.translationLanguage);
            }
            
            if (params.toString()) {
                url += (url.includes('?') ? '&' : '?') + params.toString();
            }
            
            const response = await fetch(url, {
                credentials: 'include',
                redirect: 'follow'
            });
            
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            
            return await response.text();
        } catch (error) {
            throw error;
        }
    }

    ///////////////////////////////////////////////////////////

    // Parse JSON3 caption format
    parseJson3Caption(jsonData) {
        try {
            const data = JSON.parse(jsonData);
            const events = data.events || [];
            const captions = [];
            
            for (const event of events) {
                if (!event.segs) continue;
                
                const startTime = event.tStartMs / 1000;
                const duration = event.dDurationMs / 1000;
                const endTime = startTime + duration;
                
                const text = event.segs
                    .map(seg => seg.utf8 || '')
                    .join('')
                    .replace(/\n/g, ' ')
                    .trim();
                
                if (text) {
                    captions.push({
                        startTime,
                        endTime,
                        duration,
                        text,
                        startTimeFormatted: this.formatTime(startTime),
                        endTimeFormatted: this.formatTime(endTime)
                    });
                }
            }
            
            return captions;
        } catch (error) {
            throw error;
        }
    }

    // Format time in seconds
    formatTime(seconds) {
        const hours = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        const secs = Math.floor(seconds % 60);
        const ms = Math.floor((seconds % 1) * 1000);
        
        if (hours > 0) {
            return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
        }
        return `${mins}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
    }


    // Convert captions to SRT format to download if needed
    convertToSRT(captions) {
        return captions.map((caption, index) => {
            return `${index + 1}\n${this.formatTimeSRT(caption.startTime)} --> ${this.formatTimeSRT(caption.endTime)}\n${caption.text}\n`;
        }).join('\n');
    }

    formatTimeSRT(seconds) {
        const hours = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        const secs = Math.floor(seconds % 60);
        const ms = Math.floor((seconds % 1) * 1000);
        
        return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')},${ms.toString().padStart(3, '0')}`;
    }


    // Convert captions to VTT format
    convertToVTT(captions) {
        const header = 'WEBVTT\n\n';
        const body = captions.map(caption => {
            return `${this.formatTimeVTT(caption.startTime)} --> ${this.formatTimeVTT(caption.endTime)}\n${caption.text}\n`;
        }).join('\n');
        return header + body;
    }

    formatTimeVTT(seconds) {
        const hours = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        const secs = Math.floor(seconds % 60);
        const ms = Math.floor((seconds % 1) * 1000);
        
        return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
    }

 
    // Get all captions for a video with options for language and format, and caching results
    async fetchAllCaptions(videoIdOrUrl, options = {}) {
        try {
            const videoId = this.extractVideoId(videoIdOrUrl);
            if (!videoId) {
                throw new Error('invalidVideoIdOrUrl');
            }

            // check cache 
            const cacheKey = `${videoId}_${options.translationLanguage || 'original'}`;
            if (this.captionCache.has(cacheKey) && !options.forceRefresh) {
                return this.captionCache.get(cacheKey);
            }

            // Fetch video data
            const playerResponse = await this.fetchVideoData(videoId);
            
            // Get caption tracks
            const captionTracks = this.getCaptionTracks(playerResponse);
            
            if (captionTracks.length === 0) {
                return {
                    success: false,
                    error: 'noCaptions',
                    videoId,
                    availableTracks: [],
                    captions: null
                };
            }

            // Select the first track 
            let selectedTrack = captionTracks[0];
            
            if (options.languageCode) {
                const preferredTrack = captionTracks.find(
                    track => track.languageCode === options.languageCode
                );
                if (preferredTrack) {
                    selectedTrack = preferredTrack;
                }
            }

            // Fetch caption data
            const captionData = await this.fetchCaption(selectedTrack, {
                format: 'json3',
                translationLanguage: options.translationLanguage
            });

            // Parse caption
            const parsedCaptions = this.parseJson3Caption(captionData);

            const result = {
                success: true,
                videoId,
                videoTitle: playerResponse.videoDetails?.title || '',
                videoAuthor: playerResponse.videoDetails?.author || '',
                selectedTrack: {
                    languageCode: selectedTrack.languageCode,
                    languageName: selectedTrack.name?.simpleText || selectedTrack.languageCode,
                    kind: selectedTrack.kind || 'asr'
                },
                availableTracks: captionTracks.map(track => ({
                    languageCode: track.languageCode,
                    languageName: track.name?.simpleText || track.languageCode,
                    kind: track.kind || 'asr'
                })),
                translationLanguages: this.getTranslationLanguages(playerResponse),
                captions: parsedCaptions,
                formats: {
                    srt: this.convertToSRT(parsedCaptions),
                    vtt: this.convertToVTT(parsedCaptions),
                    json: JSON.stringify(parsedCaptions, null, 2),
                    text: parsedCaptions.map(c => c.text).join('\n')
                }
            };

            // Store in cache
            this.captionCache.set(cacheKey, result);

            return result;
        } catch (error) {
            return {
                success: false,
                error: error.message,
                videoId: null,
                availableTracks: [],
                captions: null
            };
        }
    }


    // Download caption as a file
    downloadCaption(content, filename, mimeType = 'text/plain') {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }
}

// Export for browser usage
if (typeof window !== 'undefined') {
    window.YouTubeCaptionFetcher = YouTubeCaptionFetcher;
}
