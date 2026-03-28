/// taken from youtube transcript library, modified to work in browsers
'use strict';

const WATCH_URL = 'https://www.youtube.com/watch?v={video_id}';
const INNERTUBE_API_URL = 'https://www.youtube.com/youtubei/v1/player?key={api_key}';
const INNERTUBE_CONTEXT = {
  client: { clientName: 'ANDROID', clientVersion: '20.10.38' },
};

const IS_BROWSER = typeof window !== 'undefined' && typeof window.document !== 'undefined';

const FORMATTING_TAGS = [
  'strong',
  'em',
  'b',
  'i',
  'mark',
  'small',
  'del',
  'ins',
  'sub',
  'sup',
];

function formatWatchUrl(videoId) {
  return WATCH_URL.replace('{video_id}', videoId);
}

function decodeHtmlEntities(text) {
  if (text == null) return '';
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
  };
  return String(text).replace(/&(#x?[0-9A-Fa-f]+|[A-Za-z]+);/g, (match, entity) => {
    if (!entity) return match;
    if (entity[0] === '#') {
      const isHex = entity[1] === 'x' || entity[1] === 'X';
      const num = parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (Number.isNaN(num)) return match;
      try {
        return String.fromCodePoint(num);
      } catch (_) {
        return match;
      }
    }
    const namedValue = named[entity];
    return namedValue != null ? namedValue : match;
  });
}

function buildHtmlStripRegex(preserveFormatting) {
  if (!preserveFormatting) {
    return /<[^>]*>/gi;
  }
  const tags = FORMATTING_TAGS.join('|');
  const pattern = '<\\/?(?!\\/?(' + tags + ')\\b)[^>]*>';
  return new RegExp(pattern, 'gi');
}

function normalizeReason(reason) {
  if (!reason) return '';
  return String(reason).replace(/\u2019/g, "'").toLowerCase();
}

function buildCouldNotRetrieveMessage(videoId, causeMessage) {
  const errorMessage = `\nCould not retrieve a transcript for the video ${formatWatchUrl(videoId)}!`;
  if (!causeMessage) return errorMessage;
  const intro = ` This is most likely caused by:\n\n${causeMessage}`;
  const referral =
    '\n\nIf you are sure that the described cause is not responsible for this error and that a transcript should be retrievable, please create an issue at https://github.com/jdepoix/youtube-transcript-api/issues. Please add which version of youtube_transcript_api you are using and provide the information needed to replicate the error. Also make sure that there are no open issues which already describe your problem!';
  return errorMessage + intro + referral;
}

class YouTubeTranscriptApiException extends Error {
  constructor(message) {
    super(message);
    this.name = this.constructor.name;
  }
}

class CookieError extends YouTubeTranscriptApiException {}
class CookiePathInvalid extends CookieError {
  constructor(cookiePath) {
    super(`Can't load the provided cookie file: ${cookiePath}`);
  }
}
class CookieInvalid extends CookieError {
  constructor(cookiePath) {
    super(`The cookies provided are not valid (may have expired): ${cookiePath}`);
  }
}

class CouldNotRetrieveTranscript extends YouTubeTranscriptApiException {
  constructor(videoId, causeMessage) {
    super(buildCouldNotRetrieveMessage(videoId, causeMessage));
    this.videoId = videoId;
    this.causeMessage = causeMessage || '';
  }
}

class YouTubeDataUnparsable extends CouldNotRetrieveTranscript {
  constructor(videoId) {
    super(
      videoId,
      'The data required to fetch the transcript is not parsable. This should not happen, please open an issue (make sure to include the video ID)!'
    );
  }
}

class YouTubeRequestFailed extends CouldNotRetrieveTranscript {
  constructor(videoId, reason) {
    super(videoId, `Request to YouTube failed: ${reason}`);
    this.reason = reason;
  }
}

class VideoUnplayable extends CouldNotRetrieveTranscript {
  constructor(videoId, reason, subReasons) {
    const safeReason = reason ? String(reason) : 'No reason specified!';
    let finalReason = safeReason;
    if (Array.isArray(subReasons) && subReasons.length > 0) {
      const subReasonLines = subReasons.map((item) => ` - ${item}`).join('\n');
      finalReason = `${safeReason}\n\nAdditional Details:\n${subReasonLines}`;
    }
    super(videoId, `The video is unplayable for the following reason: ${finalReason}`);
    this.reason = reason;
    this.subReasons = subReasons || [];
  }
}

class VideoUnavailable extends CouldNotRetrieveTranscript {
  constructor(videoId) {
    super(videoId, 'The video is no longer available');
  }
}

class InvalidVideoId extends CouldNotRetrieveTranscript {
  constructor(videoId) {
    super(
      videoId,
      'You provided an invalid video id. Make sure you are using the video id and NOT the url!\n\nDo NOT run: `YouTubeTranscriptApi().fetch("https://www.youtube.com/watch?v=1234")`\nInstead run: `YouTubeTranscriptApi().fetch("1234")`'
    );
  }
}

class RequestBlocked extends CouldNotRetrieveTranscript {
  static BASE_CAUSE_MESSAGE =
    'YouTube is blocking requests from your IP. This usually is due to one of the following reasons:\n- You have done too many requests and your IP has been blocked by YouTube\n- You are doing requests from an IP belonging to a cloud provider (like AWS, Google Cloud Platform, Azure, etc.). Unfortunately, most IPs from cloud providers are blocked by YouTube.\n\n';
  static CAUSE_MESSAGE =
    RequestBlocked.BASE_CAUSE_MESSAGE +
    'There are two things you can do to work around this:\n1. Use proxies to hide your IP address, as explained in the "Working around IP bans" section of the README (https://github.com/jdepoix/youtube-transcript-api?tab=readme-ov-file#working-around-ip-bans-requestblocked-or-ipblocked-exception).\n2. (NOT RECOMMENDED) If you authenticate your requests using cookies, you will be able to continue doing requests for a while. However, YouTube will eventually permanently ban the account that you have used to authenticate with! So only do this if you do not mind your account being banned!';
  static WITH_GENERIC_PROXY_CAUSE_MESSAGE =
    'YouTube is blocking your requests, despite you using proxies. Keep in mind that a proxy is just a way to hide your real IP behind the IP of that proxy, but there is no guarantee that the IP of that proxy will not be blocked as well.\n\nThe only truly reliable way to prevent IP blocks is rotating through a large pool of residential IPs, by using a provider like Webshare (https://www.webshare.io/?referral_code=w0xno53eb50g), which provides you with a pool of >30M residential IPs (make sure to purchase "Residential" proxies, NOT "Proxy Server" or "Static Residential"!).\n\nYou will find more information on how to easily integrate Webshare here: https://github.com/jdepoix/youtube-transcript-api?tab=readme-ov-file#using-webshare';
  static WITH_WEBSHARE_PROXY_CAUSE_MESSAGE =
    'YouTube is blocking your requests, despite you using Webshare proxies. Please make sure that you have purchased "Residential" proxies and NOT "Proxy Server" or "Static Residential", as those will not work as reliably! The free tier also uses "Proxy Server" and will NOT work!\n\nThe only reliable option is using "Residential" proxies (not "Static Residential"), as this allows you to rotate through a pool of over 30M IPs, which means you will always find an IP that has not been blocked by YouTube yet!\n\nYou can support the development of this open source project by making your Webshare purchases through this affiliate link: https://www.webshare.io/?referral_code=w0xno53eb50g \n\nThank you for your support! <3';

  constructor(videoId) {
    super(videoId, RequestBlocked.CAUSE_MESSAGE);
    this._proxyConfig = null;
  }

  withProxyConfig(proxyConfig) {
    this._proxyConfig = proxyConfig || null;
    this.message = buildCouldNotRetrieveMessage(this.videoId, this._selectCauseMessage());
    return this;
  }

  _selectCauseMessage() {
    if (this._proxyConfig instanceof WebshareProxyConfig) {
      return RequestBlocked.WITH_WEBSHARE_PROXY_CAUSE_MESSAGE;
    }
    if (this._proxyConfig instanceof GenericProxyConfig) {
      return RequestBlocked.WITH_GENERIC_PROXY_CAUSE_MESSAGE;
    }
    return this.constructor.CAUSE_MESSAGE || RequestBlocked.CAUSE_MESSAGE;
  }
}

class IpBlocked extends RequestBlocked {
  static CAUSE_MESSAGE =
    RequestBlocked.BASE_CAUSE_MESSAGE +
    'Ways to work around this are explained in the "Working around IP bans" section of the README (https://github.com/jdepoix/youtube-transcript-api?tab=readme-ov-file#working-around-ip-bans-requestblocked-or-ipblocked-exception).\n';
}

class TranscriptsDisabled extends CouldNotRetrieveTranscript {
  constructor(videoId) {
    super(videoId, 'Subtitles are disabled for this video');
  }
}

class AgeRestricted extends CouldNotRetrieveTranscript {
  constructor(videoId) {
    super(
      videoId,
      "This video is age-restricted. Therefore, you are unable to retrieve transcripts for it without authenticating yourself.\n\nUnfortunately, Cookie Authentication is temporarily unsupported in youtube-transcript-api, as recent changes in YouTube's API broke the previous implementation. I will do my best to re-implement it as soon as possible."
    );
  }
}

class NotTranslatable extends CouldNotRetrieveTranscript {
  constructor(videoId) {
    super(videoId, 'The requested language is not translatable');
  }
}

class TranslationLanguageNotAvailable extends CouldNotRetrieveTranscript {
  constructor(videoId) {
    super(videoId, 'The requested translation language is not available');
  }
}

class FailedToCreateConsentCookie extends CouldNotRetrieveTranscript {
  constructor(videoId) {
    super(videoId, 'Failed to automatically give consent to saving cookies');
  }
}

class NoTranscriptFound extends CouldNotRetrieveTranscript {
  constructor(videoId, requestedLanguageCodes, transcriptData) {
    const codes = Array.isArray(requestedLanguageCodes)
      ? JSON.stringify(requestedLanguageCodes)
      : String(requestedLanguageCodes);
    const transcriptInfo = transcriptData ? String(transcriptData) : 'None';
    super(
      videoId,
      `No transcripts were found for any of the requested language codes: ${codes}\n\n${transcriptInfo}`
    );
    this.requestedLanguageCodes = requestedLanguageCodes;
    this.transcriptData = transcriptData;
  }
}

class PoTokenRequired extends CouldNotRetrieveTranscript {
  constructor(videoId) {
    super(
      videoId,
      'The requested video cannot be retrieved without a PO Token. If this happens, please open a GitHub issue!'
    );
  }
}

class InvalidProxyConfig extends Error {
  constructor(message) {
    super(message);
    this.name = this.constructor.name;
  }
}

class ProxyConfig {
  toProxyUrl() {
    throw new Error('ProxyConfig subclasses must implement toProxyUrl().');
  }

  get preventKeepingConnectionsAlive() {
    return false;
  }

  get retriesWhenBlocked() {
    return 0;
  }
}

class GenericProxyConfig extends ProxyConfig {
  constructor(httpUrl, httpsUrl) {
    super();
    if (!httpUrl && !httpsUrl) {
      throw new InvalidProxyConfig(
        'GenericProxyConfig requires you to define at least one of the two: http or https'
      );
    }
    this.httpUrl = httpUrl || null;
    this.httpsUrl = httpsUrl || null;
  }

  toProxyUrl() {
    return this.httpsUrl || this.httpUrl;
  }
}

class WebshareProxyConfig extends GenericProxyConfig {
  static DEFAULT_DOMAIN_NAME = 'p.webshare.io';
  static DEFAULT_PORT = 80;

  constructor({
    proxyUsername,
    proxyPassword,
    filterIpLocations,
    retriesWhenBlocked,
    domainName,
    proxyPort,
  }) {
    const finalDomain = domainName || WebshareProxyConfig.DEFAULT_DOMAIN_NAME;
    const finalPort = proxyPort || WebshareProxyConfig.DEFAULT_PORT;
    const locations = Array.isArray(filterIpLocations) ? filterIpLocations : [];
    const locationCodes = locations.map((code) => `-${String(code).toUpperCase()}`).join('');
    const url = `http://${proxyUsername}${locationCodes}-rotate:${proxyPassword}@${finalDomain}:${finalPort}/`;
    super(url, url);
    this.proxyUsername = proxyUsername;
    this.proxyPassword = proxyPassword;
    this.domainName = finalDomain;
    this.proxyPort = finalPort;
    this._filterIpLocations = locations;
    this._retriesWhenBlocked = typeof retriesWhenBlocked === 'number' ? retriesWhenBlocked : 10;
  }

  get preventKeepingConnectionsAlive() {
    return true;
  }

  get retriesWhenBlocked() {
    return this._retriesWhenBlocked;
  }
}

class FetchedTranscriptSnippet {
  constructor(text, start, duration) {
    this.text = text;
    this.start = start;
    this.duration = duration;
  }
}

class FetchedTranscript {
  constructor({ snippets, videoId, language, languageCode, isGenerated }) {
    this.snippets = snippets || [];
    this.videoId = videoId;
    this.language = language;
    this.languageCode = languageCode;
    this.isGenerated = Boolean(isGenerated);
  }

  [Symbol.iterator]() {
    return this.snippets[Symbol.iterator]();
  }

  at(index) {
    return this.snippets[index];
  }

  get length() {
    return this.snippets.length;
  }

  toRawData() {
    return this.snippets.map((snippet) => ({
      text: snippet.text,
      start: snippet.start,
      duration: snippet.duration,
    }));
  }
}

class Transcript {
  constructor({ httpClient, videoId, url, language, languageCode, isGenerated, translationLanguages }) {
    this._httpClient = httpClient;
    this.videoId = videoId;
    this._url = url;
    this.language = language;
    this.languageCode = languageCode;
    this.isGenerated = Boolean(isGenerated);
    this.translationLanguages = translationLanguages || [];
    this._translationLanguagesMap = {};
    this.translationLanguages.forEach((entry) => {
      this._translationLanguagesMap[entry.languageCode] = entry.language;
    });
  }

  get isTranslatable() {
    return this.translationLanguages.length > 0;
  }

  async fetch({ preserveFormatting = false } = {}) {
    if (this._url.includes('&exp=xpe')) {
      throw new PoTokenRequired(this.videoId);
    }
    const response = await this._httpClient.get(this._url);
    const responseText = await raiseHttpErrors(response, this.videoId).text();
    const parser = new TranscriptParser({ preserveFormatting });
    const snippets = parser.parse(responseText);
    return new FetchedTranscript({
      snippets,
      videoId: this.videoId,
      language: this.language,
      languageCode: this.languageCode,
      isGenerated: this.isGenerated,
    });
  }

  translate(languageCode) {
    if (!this.isTranslatable) {
      throw new NotTranslatable(this.videoId);
    }
    if (!this._translationLanguagesMap[languageCode]) {
      throw new TranslationLanguageNotAvailable(this.videoId);
    }
    return new Transcript({
      httpClient: this._httpClient,
      videoId: this.videoId,
      url: `${this._url}&tlang=${languageCode}`,
      language: this._translationLanguagesMap[languageCode],
      languageCode,
      isGenerated: true,
      translationLanguages: [],
    });
  }

  toString() {
    const translationDescription = this.isTranslatable ? '[TRANSLATABLE]' : '';
    return `${this.languageCode} ("${this.language}")${translationDescription}`;
  }
}

class TranscriptList {
  constructor({ videoId, manuallyCreatedTranscripts, generatedTranscripts, translationLanguages }) {
    this.videoId = videoId;
    this._manuallyCreatedTranscripts = manuallyCreatedTranscripts || {};
    this._generatedTranscripts = generatedTranscripts || {};
    this._translationLanguages = translationLanguages || [];
  }

  static build({ httpClient, videoId, captionsJson }) {
    const translationLanguages = (captionsJson.translationLanguages || []).map((item) => ({
      language: item.languageName && item.languageName.runs && item.languageName.runs[0]
        ? item.languageName.runs[0].text
        : '',
      languageCode: item.languageCode,
    }));

    const manuallyCreatedTranscripts = {};
    const generatedTranscripts = {};

    (captionsJson.captionTracks || []).forEach((caption) => {
      const isGenerated = caption.kind === 'asr';
      const targetDict = isGenerated ? generatedTranscripts : manuallyCreatedTranscripts;
      targetDict[caption.languageCode] = new Transcript({
        httpClient,
        videoId,
        url: String(caption.baseUrl || '').replace('&fmt=srv3', ''),
        language: caption.name && caption.name.runs && caption.name.runs[0]
          ? caption.name.runs[0].text
          : caption.languageCode,
        languageCode: caption.languageCode,
        isGenerated,
        translationLanguages: caption.isTranslatable ? translationLanguages : [],
      });
    });

    return new TranscriptList({
      videoId,
      manuallyCreatedTranscripts,
      generatedTranscripts,
      translationLanguages,
    });
  }

  [Symbol.iterator]() {
    const all = [
      ...Object.values(this._manuallyCreatedTranscripts),
      ...Object.values(this._generatedTranscripts),
    ];
    return all[Symbol.iterator]();
  }

  findTranscript(languageCodes) {
    return this._findTranscript(languageCodes, [
      this._manuallyCreatedTranscripts,
      this._generatedTranscripts,
    ]);
  }

  findGeneratedTranscript(languageCodes) {
    return this._findTranscript(languageCodes, [this._generatedTranscripts]);
  }

  findManuallyCreatedTranscript(languageCodes) {
    return this._findTranscript(languageCodes, [this._manuallyCreatedTranscripts]);
  }

  _findTranscript(languageCodes, transcriptDicts) {
    for (const languageCode of languageCodes) {
      for (const transcriptDict of transcriptDicts) {
        if (languageCode in transcriptDict) {
          return transcriptDict[languageCode];
        }
      }
    }
    throw new NoTranscriptFound(this.videoId, languageCodes, this);
  }

  _getLanguageDescription(transcriptStrings) {
    const description = transcriptStrings
      .map((entry) => ` - ${entry}`)
      .join('\n');
    return description || 'None';
  }

  toString() {
    return (
      `For this video (${this.videoId}) transcripts are available in the following languages:\n\n` +
      `(MANUALLY CREATED)\n` +
      `${this._getLanguageDescription(Object.values(this._manuallyCreatedTranscripts).map(String))}\n\n` +
      `(GENERATED)\n` +
      `${this._getLanguageDescription(Object.values(this._generatedTranscripts).map(String))}\n\n` +
      `(TRANSLATION LANGUAGES)\n` +
      `${this._getLanguageDescription(this._translationLanguages.map((language) => `${language.languageCode} ("${language.language}")`))}`
    );
  }
}

class TranscriptListFetcher {
  constructor({ httpClient, proxyConfig }) {
    this._httpClient = httpClient;
    this._proxyConfig = proxyConfig || null;
  }

  async fetch(videoId) {
    const captionsJson = await this._fetchCaptionsJson(videoId);
    return TranscriptList.build({ httpClient: this._httpClient, videoId, captionsJson });
  }

  async _fetchCaptionsJson(videoId, tryNumber = 0) {
    try {
      const html = await this._fetchVideoHtml(videoId);
      const apiKey = this._extractInnertubeApiKey(html, videoId);
      const innertubeData = await this._fetchInnertubeData(videoId, apiKey);
      return this._extractCaptionsJson(innertubeData, videoId);
    } catch (error) {
      if (error instanceof RequestBlocked) {
        const retries = this._proxyConfig ? this._proxyConfig.retriesWhenBlocked : 0;
        if (tryNumber + 1 < retries) {
          return this._fetchCaptionsJson(videoId, tryNumber + 1);
        }
        throw error.withProxyConfig(this._proxyConfig);
      }
      throw error;
    }
  }

  _extractInnertubeApiKey(html, videoId) {
    const pattern = /"INNERTUBE_API_KEY"\s*:\s*"([a-zA-Z0-9_-]+)"/;
    const match = pattern.exec(html);
    if (match && match[1]) return match[1];
    if (html.includes('class="g-recaptcha"')) {
      throw new IpBlocked(videoId);
    }
    throw new YouTubeDataUnparsable(videoId);
  }

  _extractCaptionsJson(innertubeData, videoId) {
    this._assertPlayability(innertubeData.playabilityStatus || {}, videoId);
    const captionsJson =
      innertubeData.captions && innertubeData.captions.playerCaptionsTracklistRenderer
        ? innertubeData.captions.playerCaptionsTracklistRenderer
        : null;
    if (!captionsJson || !captionsJson.captionTracks) {
      throw new TranscriptsDisabled(videoId);
    }
    return captionsJson;
  }

  _assertPlayability(playabilityStatusData, videoId) {
    const status = playabilityStatusData.status;
    if (status && status !== 'OK') {
      const reason = playabilityStatusData.reason;
      const normalizedReason = normalizeReason(reason);
      if (status === 'LOGIN_REQUIRED') {
        if (normalizedReason.includes('not a bot')) {
          throw new RequestBlocked(videoId);
        }
        if (normalizedReason.includes('may be inappropriate for some users')) {
          throw new AgeRestricted(videoId);
        }
      }
      if (status === 'ERROR' && normalizedReason.includes('video is unavailable')) {
        if (videoId.startsWith('http://') || videoId.startsWith('https://')) {
          throw new InvalidVideoId(videoId);
        }
        throw new VideoUnavailable(videoId);
      }
      const subReasons =
        (playabilityStatusData.errorScreen || {})
          .playerErrorMessageRenderer?.subreason?.runs || [];
      const subReasonTexts = subReasons.map((run) => run.text || '').filter(Boolean);
      throw new VideoUnplayable(videoId, reason, subReasonTexts);
    }
  }

  _createConsentCookie(html, videoId) {
    const match = /name="v" value="(.*?)"/.exec(html);
    if (!match) {
      throw new FailedToCreateConsentCookie(videoId);
    }
    const success = this._httpClient.setCookie('CONSENT', `YES+${match[1]}`);
    if (success === false) {
      throw new FailedToCreateConsentCookie(videoId);
    }
  }

  async _fetchVideoHtml(videoId) {
    let html = await this._fetchHtml(videoId);
    if (html.includes('action="https://consent.youtube.com/s"')) {
      this._createConsentCookie(html, videoId);
      html = await this._fetchHtml(videoId);
      if (html.includes('action="https://consent.youtube.com/s"')) {
        throw new FailedToCreateConsentCookie(videoId);
      }
    }
    return html;
  }

  async _fetchHtml(videoId) {
    const response = await this._httpClient.get(formatWatchUrl(videoId));
    const text = await raiseHttpErrors(response, videoId).text();
    return decodeHtmlEntities(text);
  }

  async _fetchInnertubeData(videoId, apiKey) {
    const response = await this._httpClient.post(
      INNERTUBE_API_URL.replace('{api_key}', apiKey),
      {
        context: INNERTUBE_CONTEXT,
        videoId,
      }
    );
    return raiseHttpErrors(response, videoId).json();
  }
}

class TranscriptParser {
  constructor({ preserveFormatting }) {
    this._htmlRegex = buildHtmlStripRegex(Boolean(preserveFormatting));
  }

  parse(rawData) {
    const snippets = [];
    const regex = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
    let match;
    while ((match = regex.exec(rawData)) !== null) {
      const attrs = match[1] || '';
      const text = match[2];
      if (text == null) continue;
      const start = parseFloat(extractAttribute(attrs, 'start') || '0');
      const duration = parseFloat(extractAttribute(attrs, 'dur') || '0');
      const decoded = decodeHtmlEntities(text);
      const cleaned = decoded.replace(this._htmlRegex, '');
      snippets.push(new FetchedTranscriptSnippet(cleaned, start, duration));
    }
    return snippets;
  }
}

function extractAttribute(attrs, name) {
  const pattern = new RegExp(`${name}="([^"]*)"`, 'i');
  const match = pattern.exec(attrs);
  return match ? match[1] : null;
}

function normalizeResponse(response) {
  if (response && typeof response.text === 'function' && typeof response.json === 'function') {
    return response;
  }
  const base = response && typeof response === 'object' ? response : {};
  const body = base.body != null ? base.body : response;
  return {
    ...base,
    ok: typeof base.ok === 'boolean' ? base.ok : true,
    status: typeof base.status === 'number' ? base.status : 200,
    statusText: base.statusText || 'OK',
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => {
      if (typeof body === 'object') return body;
      try {
        return JSON.parse(body);
      } catch (_) {
        return { value: body };
      }
    },
  };
}

function raiseHttpErrors(response, videoId) {
  const normalized = normalizeResponse(response);
  if (normalized.status === 429) {
    throw new IpBlocked(videoId);
  }
  if (!normalized.ok) {
    throw new YouTubeRequestFailed(videoId, `${normalized.status} ${normalized.statusText}`);
  }
  return normalized;
}

class HttpClient {
  constructor({ proxyConfig } = {}) {
    this._proxyConfig = proxyConfig || null;
    this._cookieJar = {};
    this._defaultHeaders = {
      'Accept-Language': 'en-US',
    };
    if (this._proxyConfig && this._proxyConfig.preventKeepingConnectionsAlive) {
      this._defaultHeaders.Connection = 'close';
    }
    this._dispatcher = null;
    if (this._proxyConfig && !IS_BROWSER) {
      this._dispatcher = createProxyDispatcher(this._proxyConfig);
    }
  }

  setCookie(name, value) {
    if (IS_BROWSER) {
      try {
        if (typeof document === 'undefined' || typeof location === 'undefined') {
          return false;
        }
        if (!String(location.hostname || '').endsWith('youtube.com')) {
          return false;
        }
        document.cookie = `${name}=${value}; domain=.youtube.com; path=/`;
        return true;
      } catch (error) {
        return false;
      }
    }
    this._cookieJar[name] = value;
    return true;
  }

  async get(url) {
    return this._fetch(url, { method: 'GET' });
  }

  async post(url, body) {
    return this._fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  async _fetch(url, options, attempt = 0) {
    const headers = { ...this._defaultHeaders, ...(options.headers || {}) };
    if (!IS_BROWSER) {
      const cookieHeader = this._buildCookieHeader();
      if (cookieHeader) {
        headers.Cookie = cookieHeader;
      }
    }
    const fetchOptions = {
      method: options.method,
      headers,
      body: options.body,
      redirect: 'follow',
    };
    if (!IS_BROWSER && this._dispatcher) {
      fetchOptions.dispatcher = this._dispatcher;
    }
    if (IS_BROWSER) {
      fetchOptions.credentials = 'include';
    }

    const fetchImpl = getFetch();
    const response = await fetchImpl(url, fetchOptions);

    if (
      response.status === 429 &&
      this._proxyConfig &&
      attempt < this._proxyConfig.retriesWhenBlocked
    ) {
      return this._fetch(url, options, attempt + 1);
    }

    return response;
  }

  _buildCookieHeader() {
    const entries = Object.entries(this._cookieJar);
    if (entries.length === 0) return '';
    return entries.map(([key, value]) => `${key}=${value}`).join('; ');
  }
}

function getFetch() {
  if (typeof fetch === 'function') {
    return fetch;
  }
  throw new YouTubeTranscriptApiException(
    'Global fetch is not available. Use Node.js 18+ or provide a fetch polyfill.'
  );
}

function createProxyDispatcher(proxyConfig) {
  if (IS_BROWSER) {
    throw new InvalidProxyConfig('Proxy configuration is not supported in browsers.');
  }
  let ProxyAgent;
  try {
    ({ ProxyAgent } = require('undici'));
  } catch (error) {
    throw new InvalidProxyConfig(
      'Proxy support requires Node.js 18+ with undici available. Unable to load undici.'
    );
  }
  const proxyUrl = proxyConfig.toProxyUrl();
  if (!proxyUrl) {
    throw new InvalidProxyConfig('ProxyConfig did not provide a proxy URL.');
  }
  return new ProxyAgent(proxyUrl);
}

class Formatter {
  formatTranscript() {
    throw new Error('A subclass of Formatter must implement formatTranscript().');
  }

  formatTranscripts() {
    throw new Error('A subclass of Formatter must implement formatTranscripts().');
  }
}

class PrettyPrintFormatter extends Formatter {
  formatTranscript(transcript, options) {
    return JSON.stringify(transcript.toRawData(), null, (options && options.indent) || 2);
  }

  formatTranscripts(transcripts, options) {
    return JSON.stringify(
      transcripts.map((transcript) => transcript.toRawData()),
      null,
      (options && options.indent) || 2
    );
  }
}

class JSONFormatter extends Formatter {
  formatTranscript(transcript, options) {
    return JSON.stringify(transcript.toRawData(), null, options && options.indent);
  }

  formatTranscripts(transcripts, options) {
    return JSON.stringify(
      transcripts.map((transcript) => transcript.toRawData()),
      null,
      options && options.indent
    );
  }
}

class TextFormatter extends Formatter {
  formatTranscript(transcript) {
    return transcript.snippets.map((line) => line.text).join('\n');
  }

  formatTranscripts(transcripts) {
    return transcripts.map((transcript) => this.formatTranscript(transcript)).join('\n\n\n');
  }
}

class TextBasedFormatter extends TextFormatter {
  _formatTimestamp() {
    throw new Error('A subclass of TextBasedFormatter must implement _formatTimestamp().');
  }

  _formatTranscriptHeader() {
    throw new Error('A subclass of TextBasedFormatter must implement _formatTranscriptHeader().');
  }

  _formatTranscriptHelper() {
    throw new Error('A subclass of TextBasedFormatter must implement _formatTranscriptHelper().');
  }

  _secondsToTimestamp(time) {
    const totalSeconds = Math.max(0, Number(time) || 0);
    let hours = Math.floor(totalSeconds / 3600);
    let remainder = totalSeconds % 3600;
    let mins = Math.floor(remainder / 60);
    let secs = Math.floor(remainder % 60);
    let ms = Math.round((totalSeconds - Math.floor(totalSeconds)) * 1000);
    if (ms === 1000) {
      ms = 0;
      secs += 1;
      if (secs === 60) {
        secs = 0;
        mins += 1;
        if (mins === 60) {
          mins = 0;
          hours += 1;
        }
      }
    }
    return this._formatTimestamp(hours, mins, secs, ms);
  }

  formatTranscript(transcript) {
    const lines = [];
    for (let i = 0; i < transcript.length; i += 1) {
      const line = transcript.at(i);
      const end = line.start + line.duration;
      const nextStart =
        i < transcript.length - 1 && transcript.at(i + 1).start < end
          ? transcript.at(i + 1).start
          : end;
      const timeText = `${this._secondsToTimestamp(line.start)} --> ${this._secondsToTimestamp(nextStart)}`;
      lines.push(this._formatTranscriptHelper(i, timeText, line));
    }
    return this._formatTranscriptHeader(lines);
  }
}

class SRTFormatter extends TextBasedFormatter {
  _formatTimestamp(hours, mins, secs, ms) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
  }

  _formatTranscriptHeader(lines) {
    return `${lines.join('\n\n')}\n`;
  }

  _formatTranscriptHelper(index, timeText, snippet) {
    return `${index + 1}\n${timeText}\n${snippet.text}`;
  }
}

class WebVTTFormatter extends TextBasedFormatter {
  _formatTimestamp(hours, mins, secs, ms) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
  }

  _formatTranscriptHeader(lines) {
    return `WEBVTT\n\n${lines.join('\n\n')}\n`;
  }

  _formatTranscriptHelper(index, timeText, snippet) {
    return `${timeText}\n${snippet.text}`;
  }
}

class FormatterLoader {
  static TYPES = {
    json: JSONFormatter,
    pretty: PrettyPrintFormatter,
    text: TextFormatter,
    webvtt: WebVTTFormatter,
    srt: SRTFormatter,
  };

  load(formatterType = 'pretty') {
    const FormatterType = FormatterLoader.TYPES[formatterType];
    if (!FormatterType) {
      throw new Error(
        `The format '${formatterType}' is not supported. Choose one of the following formats: ${Object.keys(FormatterLoader.TYPES).join(', ')}`
      );
    }
    return new FormatterType();
  }
}

class YouTubeTranscriptApi {
  constructor({ proxyConfig, httpClient } = {}) {
    const client = httpClient || new HttpClient({ proxyConfig: proxyConfig || null });
    this._fetcher = new TranscriptListFetcher({ httpClient: client, proxyConfig: proxyConfig || null });
  }

  async fetch(videoId, { languages, preserveFormatting } = {}) {
    const languageList = Array.isArray(languages) && languages.length > 0 ? languages : ['en'];
    const transcriptList = await this.list(videoId);
    return transcriptList
      .findTranscript(languageList)
      .fetch({ preserveFormatting: Boolean(preserveFormatting) });
  }

  async list(videoId) {
    return this._fetcher.fetch(videoId);
  }
}

const exportsObject = {
  YouTubeTranscriptApi,
  TranscriptList,
  Transcript,
  FetchedTranscript,
  FetchedTranscriptSnippet,
  Formatter,
  PrettyPrintFormatter,
  JSONFormatter,
  TextFormatter,
  WebVTTFormatter,
  SRTFormatter,
  FormatterLoader,
  ProxyConfig,
  GenericProxyConfig,
  WebshareProxyConfig,
  InvalidProxyConfig,
  YouTubeTranscriptApiException,
  CookieError,
  CookiePathInvalid,
  CookieInvalid,
  TranscriptsDisabled,
  NoTranscriptFound,
  CouldNotRetrieveTranscript,
  VideoUnavailable,
  VideoUnplayable,
  IpBlocked,
  RequestBlocked,
  NotTranslatable,
  TranslationLanguageNotAvailable,
  FailedToCreateConsentCookie,
  YouTubeRequestFailed,
  InvalidVideoId,
  AgeRestricted,
  YouTubeDataUnparsable,
  PoTokenRequired,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = exportsObject;
} else if (typeof globalThis !== 'undefined') {
  globalThis.YouTubeTranscriptApiJS = exportsObject;
}
