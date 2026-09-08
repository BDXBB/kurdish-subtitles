(function (global) {
  const CaptionFlow = global.KurdishCaptionFlow || {};

  function normalizeLang(lang) {
    return String(lang || '').trim().toLowerCase().split(/[-_]/)[0] || '';
  }

  function normalizeSegments(segments) {
    if (!Array.isArray(segments)) return [];
    return segments
      .map((seg, index) => {
        const start = Number(seg.start);
        const end = Number(seg.end);
        const text = String(seg.text || '');
        const id = seg.id != null && String(seg.id).trim() !== ''
          ? String(seg.id)
          : 's' + index;
        return { id, start, end, text };
      })
      .filter((seg) => Number.isFinite(seg.start) && Number.isFinite(seg.end) && seg.text !== '');
  }

  function pickResolvedTranslation(resolveJson, targetLang) {
    const lang = normalizeLang(targetLang);
    if (!lang || !resolveJson || typeof resolveJson !== 'object') return null;
    const block = resolveJson.translations && resolveJson.translations[lang];
    if (!block || block.available === false) return null;
    const segments = normalizeSegments(block.segments);
    if (!segments.length) return null;
    return {
      segments,
      trusted: !!block.trusted,
      source: block.source || null,
      cached: !!block.cached,
      provider: block.provider || null,
      model: block.model || null,
      guide_version: block.guide_version || null,
      translation_id: block.translation_id || null,
    };
  }

  function reattachTiming(originalSegments, translatedSegments) {
    const originals = normalizeSegments(originalSegments);
    const translated = Array.isArray(translatedSegments) ? translatedSegments : [];
    const byId = new Map();
    for (const seg of translated) {
      if (seg && seg.id != null) {
        byId.set(String(seg.id), String(seg.text || ''));
      }
    }
    return originals.map((orig, index) => {
      let text = byId.has(orig.id) ? byId.get(orig.id) : null;
      if (text == null && translated[index] && translated[index].text != null) {
        text = String(translated[index].text);
      }
      return {
        id: orig.id,
        start: orig.start,
        end: orig.end,
        text: text != null && text !== '' ? text : orig.text,
      };
    });
  }

  function shouldUseClientFallback(errorCode, status) {
    const code = String(errorCode || '');
    if (status === 429 || status === 503 || status === 502) return true;
    return [
      'not_configured',
      'no_providers',
      'provider_unavailable',
      'provider_disabled',
      'ai_translation_disabled',
      'daily_quota_exceeded',
      'rate_limited',
      'timeout',
      'upstream_error',
    ].includes(code);
  }

  CaptionFlow.normalizeLang = normalizeLang;
  CaptionFlow.normalizeSegments = normalizeSegments;
  CaptionFlow.pickResolvedTranslation = pickResolvedTranslation;
  CaptionFlow.reattachTiming = reattachTiming;
  CaptionFlow.shouldUseClientFallback = shouldUseClientFallback;

  global.KurdishCaptionFlow = CaptionFlow;
})(typeof self !== 'undefined' ? self : globalThis);
