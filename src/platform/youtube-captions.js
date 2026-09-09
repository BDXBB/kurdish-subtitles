(function (global) {
  const YoutubeCaptions = global.KurdishYoutubeCaptions || {};

  function normalizeLang(lang) {
    return String(lang || '').trim().toLowerCase().split(/[-_]/)[0] || '';
  }

  function stripTlang(url) {
    if (!url || typeof url !== 'string') return url;
    try {
      const parsed = new URL(url, 'https://www.youtube.com');
      parsed.searchParams.delete('tlang');
      return parsed.toString();
    } catch (error) {
      return String(url)
        .replace(/([?&])tlang=[^&]*/g, '$1')
        .replace(/[?&]$/, '')
        .replace(/\?&/, '?')
        .replace(/&&+/g, '&');
    }
  }

  function shouldRequestYoutubeMachineTranslation() {
    return false;
  }

  function pickSourceCaptionTrack(tracks, preferredCodes) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;
    const preferred = (preferredCodes || ['en']).map(normalizeLang).filter(Boolean);
    for (const code of preferred) {
      const match = tracks.find((track) => {
        const lang = normalizeLang(track.languageCode || track.lang || '');
        const vss = String(track.vssId || '');
        return lang === code || vss.includes('.' + code) || vss.includes('a.' + code);
      });
      if (match?.baseUrl) {
        return { ...match, baseUrl: stripTlang(match.baseUrl) };
      }
    }
    const any = tracks.find((track) => track?.baseUrl) || null;
    if (!any) return null;
    return { ...any, baseUrl: stripTlang(any.baseUrl) };
  }

  function scoreSourceTimedtextUrl(url) {
    if (!url) return -1;
    let score = 0;
    if (/[?&]tlang=/.test(url)) score -= 20;
    if (url.includes('signature=')) score += 10;
    if (url.includes('sig=')) score += 9;
    if (url.includes('lsig=')) score += 8;
    if (url.includes('pot=')) score += 4;
    if (url.includes('fmt=json3')) score -= 2;
    if (url.includes('c=WEB')) score += 1;
    return score;
  }

  function selectBestSourceTimedtextUrl(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return '';
    let bestUrl = '';
    let bestScore = -1;
    for (const track of tracks) {
      const raw = track?.baseUrl;
      if (!raw) continue;
      const url = stripTlang(raw);
      if (!url.includes('signature=') && !url.includes('sig=') && !url.includes('lsig=')) {
        continue;
      }
      const score = scoreSourceTimedtextUrl(url);
      if (score > bestScore) {
        bestScore = score;
        bestUrl = url;
      }
    }
    return bestUrl;
  }

  function isHardClientError(status) {
    return status === 400 || status === 401 || status === 403;
  }

  function isRateLimited(status) {
    return status === 429;
  }

  YoutubeCaptions.normalizeLang = normalizeLang;
  YoutubeCaptions.stripTlang = stripTlang;
  YoutubeCaptions.shouldRequestYoutubeMachineTranslation = shouldRequestYoutubeMachineTranslation;
  YoutubeCaptions.pickSourceCaptionTrack = pickSourceCaptionTrack;
  YoutubeCaptions.scoreSourceTimedtextUrl = scoreSourceTimedtextUrl;
  YoutubeCaptions.selectBestSourceTimedtextUrl = selectBestSourceTimedtextUrl;
  YoutubeCaptions.isHardClientError = isHardClientError;
  YoutubeCaptions.isRateLimited = isRateLimited;

  global.KurdishYoutubeCaptions = YoutubeCaptions;
})(typeof self !== 'undefined' ? self : globalThis);
