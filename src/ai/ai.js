import { createClient, loadProviders, providerLocalStorage } from './providers.js';

let providerRegistry = {};
let providerList = [];
const clientCache = new Map();

const LANGUAGE_LABELS = {
  ckb: 'Kurdish (Sorani)',
  ku: 'Kurdish (Kurmanji)',
  ar: 'Arabic',
  fa: 'Persian',
  tr: 'Turkish',
  ru: 'Russian',
  en: 'English'
};

const STORAGE_KEYS = [
  'AI_PROVIDER',
  'AI_MODEL',
  'AI_API_KEY',
  'AI_BASE_URL',
  'AI_OUTPUT_LANGUAGE'
];

const state = {
  subtitles: null,
  videoInfo: null,
  lastOutput: '',
  targetTabId: null,
  modelsByProvider: {}
};

const elements = {
  provider: document.getElementById('ai-provider'),
  model: document.getElementById('ai-model'),
  modelList: document.getElementById('ai-model-list'),
  apiKey: document.getElementById('ai-api-key'),
  baseUrl: document.getElementById('ai-base-url'),
  saveSettings: document.getElementById('save-ai-settings'),
  settingsStatus: document.getElementById('ai-settings-status'),
  contextMode: document.getElementById('context-mode'),
  outputLanguage: document.getElementById('output-language'),
  transcriptStatus: document.getElementById('transcript-status'),
  loadTranscript: document.getElementById('load-transcript'),
  question: document.getElementById('question-input'),
  notes: document.getElementById('custom-notes'),
  actionSummary: document.getElementById('action-summary'),
  actionChat: document.getElementById('action-chat'),
  actionImprove: document.getElementById('action-improve'),
  actionWords: document.getElementById('action-words'),
  actionStatus: document.getElementById('action-status'),
  output: document.getElementById('ai-output'),
  showOnVideo: document.getElementById('show-on-video'),
  clearOutput: document.getElementById('clear-output')
};

const requiredElementKeys = [
  'provider',
  'model',
  'apiKey',
  'baseUrl',
  'saveSettings',
  'settingsStatus',
  'contextMode',
  'outputLanguage',
  'transcriptStatus',
  'loadTranscript',
  'question',
  'notes',
  'actionSummary',
  'actionChat',
  'actionImprove',
  'actionWords',
  'actionStatus',
  'output',
  'showOnVideo',
  'clearOutput'
];

function hasRequiredElements() {
  return requiredElementKeys.every((key) => !!elements[key]);
}

function setText(el, text) {
  if (!el) return;
  el.textContent = text;
}

const urlParams = new URLSearchParams(window.location.search);
const initialTabId = parseInt(urlParams.get('tabId') || '', 10);
if (Number.isFinite(initialTabId)) {
  state.targetTabId = initialTabId;
}

function normalizeSubtitleText(text) {
  return (text || '').trim().replace(/\s+/g, ' ');
}

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function setStatus(message, type = 'info') {
  const prefix = type === 'error' ? 'ERROR: ' : type === 'success' ? 'OK: ' : '';
  setText(elements.actionStatus, prefix + message);
}

function setSettingsStatus(message, type = 'info') {
  const prefix = type === 'error' ? 'ERROR: ' : type === 'success' ? 'OK: ' : '';
  setText(elements.settingsStatus, prefix + message);
}

function setTranscriptStatus(message) {
  setText(elements.transcriptStatus, message);
}

function setOutput(text) {
  state.lastOutput = text || '';
  setText(elements.output, state.lastOutput || 'No output yet.');
}

function setBusy(isBusy) {
  const buttons = [
    elements.actionSummary,
    elements.actionChat,
    elements.actionImprove,
    elements.actionWords,
    elements.loadTranscript,
    elements.saveSettings
  ];
  buttons.forEach((btn) => {
    if (!btn) return;
    btn.disabled = isBusy;
    btn.style.opacity = isBusy ? '0.6' : '1';
  });
}

function getCurrentSettings() {
  return {
    provider: elements.provider?.value || 'default',
    model: elements.model?.value?.trim() || '',
    apiKey: elements.apiKey?.value?.trim() || '',
    baseUrl: elements.baseUrl?.value?.trim() || '',
    outputLanguage: elements.outputLanguage?.value || 'auto'
  };
}

function normalizeProviderId(providerId) {
  if (!providerId || providerId === 'auto') return 'default';
  return providerId;
}

function getProviderMeta(providerId) {
  return providerRegistry[providerId] || null;
}

function getProviderLabel(providerId) {
  const meta = getProviderMeta(providerId);
  return meta?.label || meta?.name || providerId;
}

function isCustomProvider(providerId) {
  return providerId === 'custom' || providerId?.startsWith('custom:');
}

async function ensureProvidersLoaded() {
  if (providerList.length > 0) return providerList;
  try {
    providerRegistry = await loadProviders();
  } catch {
    providerRegistry = {};
  }
  providerList = Object.keys(providerRegistry || {}).filter(Boolean);
  if (!providerList.includes('default')) {
    providerList.unshift('default');
  }
  return providerList;
}

function buildClientCacheKey(providerId, settings) {
  return [
    providerId,
    settings.apiKey || '',
    settings.baseUrl || '',
    settings.model || ''
  ].join('|');
}

async function getClient(providerId, settings) {
  const normalized = normalizeProviderId(providerId);
  const cacheKey = buildClientCacheKey(normalized, settings);
  if (clientCache.has(cacheKey)) return clientCache.get(cacheKey);
  const options = {};
  if (settings.apiKey) options.apiKey = settings.apiKey;
  if (settings.baseUrl) options.baseUrl = settings.baseUrl;
  if (settings.model) options.defaultModel = settings.model;
  const client = await createClient(normalized, options);
  clientCache.set(cacheKey, client);
  return client;
}

function dedupeList(list) {
  const seen = new Set();
  const output = [];
  (list || []).forEach((item) => {
    if (!item || seen.has(item)) return;
    seen.add(item);
    output.push(item);
  });
  return output;
}

async function fetchModelsForProvider(providerId, settings) {
  try {
    const client = await getClient(providerId, settings);
    const models = await client.models.list();
    if (!Array.isArray(models)) return [];
    return dedupeList(models
      .filter((model) => !model.type || model.type === 'chat')
      .map((model) => model.label || model.id || model.name)
      .filter(Boolean));
  } catch {
    return [];
  }
}

function updateModelSuggestions(models, selectedModel) {
  if (!elements.modelList) return;
  const unique = dedupeList(models || []);
  elements.modelList.innerHTML = '';
  unique.forEach((model) => {
    const option = document.createElement('option');
    option.value = model;
    elements.modelList.appendChild(option);
  });
  if (selectedModel && !unique.includes(selectedModel)) {
    const option = document.createElement('option');
    option.value = selectedModel;
    elements.modelList.appendChild(option);
  }
}

async function refreshModelsForProvider(providerId, settings, selectedModel) {
  setSettingsStatus('Loading models...');
  const models = await fetchModelsForProvider(providerId, settings);
  state.modelsByProvider[providerId] = models;
  updateModelSuggestions(models, selectedModel || settings.model);
  if (models.length > 0) {
    setSettingsStatus(`Models loaded (${models.length}).`, 'success');
  } else {
    setSettingsStatus('Using default model.', 'info');
  }
}

function isEligibleTab(tab) {
  const url = tab?.url || '';
  if (!url) return false;
  if (url.startsWith('chrome-extension://') || url.startsWith('moz-extension://')) return false;
  if (url.startsWith('chrome://') || url.startsWith('edge://') || url.startsWith('about:')) return false;
  return /^https?:/i.test(url);
}

async function getStoredTargetTabId() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['AI_TARGET_TAB_ID'], (result) => {
      resolve(result?.AI_TARGET_TAB_ID || null);
    });
  });
}

async function resolveTargetTabId() {
  if (state.targetTabId) return state.targetTabId;
  const storedId = await getStoredTargetTabId();
  if (storedId) {
    state.targetTabId = storedId;
    return storedId;
  }
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const candidate = tabs.find(isEligibleTab);
  if (candidate?.id) {
    state.targetTabId = candidate.id;
    return candidate.id;
  }
  return null;
}

function trySendMessage(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

async function sendMessageToTargetTab(message) {
  const preferredId = await resolveTargetTabId();
  let lastError = null;

  if (preferredId) {
    try {
      return await trySendMessage(preferredId, message);
    } catch (error) {
      lastError = error;
    }
  }

  const tabs = await chrome.tabs.query({});
  const candidates = tabs.filter(isEligibleTab).filter(tab => tab.id !== preferredId);
  const prioritized = candidates.sort((a, b) => {
    const aScore = /youtube\.com|frontendmasters\.com|udemy\.com/i.test(a.url || '') ? 1 : 0;
    const bScore = /youtube\.com|frontendmasters\.com|udemy\.com/i.test(b.url || '') ? 1 : 0;
    return bScore - aScore;
  });

  for (const tab of prioritized) {
    try {
      const response = await trySendMessage(tab.id, message);
      state.targetTabId = tab.id;
      chrome.storage.local.set({ AI_TARGET_TAB_ID: tab.id });
      return response;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error('No compatible tab found. Open a video page first.');
}

async function loadTranscript() {
  try {
    setStatus('Loading transcript...');
    const response = await sendMessageToTargetTab({ type: 'AI_GET_SUBTITLES' });
    const subtitles = response?.subtitles || null;
    if (!subtitles || subtitles.length === 0) {
      setStatus('No subtitles found on this page.', 'error');
      setTranscriptStatus('No transcript available');
      return null;
    }
    state.subtitles = subtitles;
    state.videoInfo = {
      title: response?.title || '',
      url: response?.url || '',
      language: response?.language || 'en'
    };
    setTranscriptStatus(`Loaded ${subtitles.length} lines`);
    setStatus('Transcript loaded.', 'success');
    return subtitles;
  } catch (error) {
    setStatus(`Failed to load transcript: ${error.message}`, 'error');
    setTranscriptStatus('No transcript loaded');
    return null;
  }
}

async function getCurrentSubtitleContext() {
  try {
    const response = await sendMessageToTargetTab({ type: 'AI_GET_CURRENT_SUBTITLE' });
    if (response) {
      state.videoInfo = {
        title: response.title || state.videoInfo?.title || '',
        url: response.url || state.videoInfo?.url || '',
        language: response.language || state.videoInfo?.language || 'en'
      };
    }
    return response?.context || null;
  } catch (error) {
    setStatus(`Failed to read current subtitle: ${error.message}`, 'error');
    return null;
  }
}

function buildTranscriptText(subtitles, options = {}) {
  const dedupe = options.dedupe !== false;
  const maxChars = options.maxChars || 0;
  const seen = new Set();
  let output = '';
  for (const item of subtitles) {
    const text = normalizeSubtitleText(item?.text);
    if (!text) continue;
    if (dedupe && seen.has(text)) continue;
    if (dedupe) seen.add(text);
    const line = text;
    if (maxChars && output.length + line.length + 1 > maxChars) break;
    output += output ? `\n${line}` : line;
  }
  return output;
}

function selectRelevantLines(subtitles, question, maxChars = 8000) {
  const normalizedQuestion = normalizeSubtitleText(question).toLowerCase();
  const tokens = normalizedQuestion
    .split(/[^a-z0-9\u0600-\u06FF]+/i)
    .filter((token) => token.length > 2);

  if (tokens.length === 0) {
    return buildTranscriptText(subtitles, { maxChars });
  }

  const hits = new Set();
  subtitles.forEach((item, index) => {
    const text = normalizeSubtitleText(item?.text).toLowerCase();
    if (!text) return;
    if (tokens.some((token) => text.includes(token))) {
      hits.add(index);
    }
  });

  if (hits.size === 0) {
    return buildTranscriptText(subtitles, { maxChars });
  }

  const expanded = new Set();
  hits.forEach((index) => {
    for (let i = index - 1; i <= index + 1; i++) {
      if (i >= 0 && i < subtitles.length) expanded.add(i);
    }
  });

  const sorted = Array.from(expanded).sort((a, b) => a - b);
  let output = '';
  for (const index of sorted) {
    const item = subtitles[index];
    const lineText = normalizeSubtitleText(item?.text);
    if (!lineText) continue;
    const line = `[${formatTime(item.start)}] ${lineText}`;
    if (maxChars && output.length + line.length + 1 > maxChars) break;
    output += output ? `\n${line}` : line;
  }
  return output;
}

function buildContextFromCurrent(context) {
  if (!context?.current?.text) return '';
  const parts = [];
  if (context.previous?.text) {
    parts.push(`Previous: ${normalizeSubtitleText(context.previous.text)}`);
  }
  parts.push(`Current: ${normalizeSubtitleText(context.current.text)}`);
  if (context.next?.text) {
    parts.push(`Next: ${normalizeSubtitleText(context.next.text)}`);
  }
  return parts.join('\n');
}

function chunkTranscript(text, chunkSize = 6000) {
  const lines = text.split('\n');
  const chunks = [];
  let buffer = '';
  for (const line of lines) {
    if (!line) continue;
    if (buffer.length + line.length + 1 > chunkSize) {
      if (buffer) chunks.push(buffer);
      buffer = line;
    } else {
      buffer += buffer ? `\n${line}` : line;
    }
  }
  if (buffer) chunks.push(buffer);
  return chunks;
}

function resolveOutputLanguage(settings, videoLanguage) {
  const selected = settings.outputLanguage;
  if (selected && selected !== 'auto') return selected;
  return videoLanguage || 'en';
}

async function callProvider(providerId, payload, settings) {
  const normalized = normalizeProviderId(providerId);
  if (isCustomProvider(normalized) && !settings.baseUrl && !normalized.startsWith('custom:')) {
    throw new Error('Custom provider requires a base URL.');
  }
  const client = await getClient(normalized, settings);
  const body = {
    temperature: 0.2,
    ...payload
  };
  if (settings.model) {
    body.model = settings.model;
  }
  const result = await client.chat.completions.create(body);
  const content =
    result?.choices?.[0]?.message?.content ||
    result?.choices?.[0]?.text ||
    '';
  if (!content) {
    throw new Error('No content returned from provider.');
  }
  return String(content).trim();
}

async function callWithFallback(payload, settings) {
  const providerId = settings.provider || 'default';
  return callProvider(providerId, payload, settings);
}

async function summarizeTranscript(text, languageName, title, notes, settings) {
  const chunks = chunkTranscript(text, 6000);
  if (chunks.length === 0) {
    throw new Error('Transcript is empty.');
  }

  if (chunks.length === 1) {
    return callWithFallback({
      messages: [
        {
          role: 'system',
          content: `Summarize the video transcript clearly. Respond in ${languageName}.`
        },
        {
          role: 'user',
          content: `Title: ${title || 'Unknown'}\n\nTranscript:\n${chunks[0]}\n\nExtra notes: ${notes || 'None'}`
        }
      ]
    }, settings);
  }

  const partialSummaries = [];
  for (const chunk of chunks) {
    const partial = await callWithFallback({
      messages: [
        {
          role: 'system',
          content: `Summarize this transcript section in ${languageName}.`
        },
        {
          role: 'user',
          content: chunk
        }
      ]
    }, settings);
    partialSummaries.push(partial);
  }

  return callWithFallback({
    messages: [
      {
        role: 'system',
        content: `Combine these section summaries into one clear summary in ${languageName}.`
      },
      {
        role: 'user',
        content: partialSummaries.join('\n')
      }
    ]
  }, settings);
}

async function handleSummary() {
  setBusy(true);
  try {
    const settings = getCurrentSettings();
    const subtitles = state.subtitles || await loadTranscript();
    if (!subtitles) return;
    const transcript = buildTranscriptText(subtitles, { dedupe: true });
    const langCode = resolveOutputLanguage(settings, state.videoInfo?.language);
    const languageName = LANGUAGE_LABELS[langCode] || langCode;
    const result = await summarizeTranscript(
      transcript,
      languageName,
      state.videoInfo?.title,
      elements.notes.value.trim(),
      settings
    );
    setOutput(result);
    setStatus('Summary ready.', 'success');
  } catch (error) {
    setStatus(`Summary failed: ${error.message}`, 'error');
  } finally {
    setBusy(false);
  }
}

async function handleChat() {
  setBusy(true);
  try {
    const question = elements.question.value.trim();
    if (!question) {
      setStatus('Please enter a question.', 'error');
      return;
    }
    const settings = getCurrentSettings();
    let contextText = '';
    if (elements.contextMode.value === 'current') {
      const currentContext = await getCurrentSubtitleContext();
      contextText = buildContextFromCurrent(currentContext);
      if (!contextText) {
        setStatus('No current subtitle found. Play the video first.', 'error');
        return;
      }
    } else {
      const subtitles = state.subtitles || await loadTranscript();
      if (!subtitles) return;
      contextText = selectRelevantLines(subtitles, question, 8000);
    }
    const langCode = resolveOutputLanguage(settings, state.videoInfo?.language);
    const languageName = LANGUAGE_LABELS[langCode] || langCode;
    const notes = elements.notes.value.trim();
    const response = await callWithFallback({
      messages: [
        {
          role: 'system',
          content: `Answer using only the transcript context. If the answer is missing, say you don't know. Respond in ${languageName}.`
        },
        {
          role: 'user',
          content: `Transcript context:\n${contextText}\n\nQuestion: ${question}\nExtra notes: ${notes || 'None'}`
        }
      ]
    }, settings);
    setOutput(response);
    setStatus('Answer ready.', 'success');
  } catch (error) {
    setStatus(`Chat failed: ${error.message}`, 'error');
  } finally {
    setBusy(false);
  }
}

async function handleImproveTranslation() {
  setBusy(true);
  try {
    const settings = getCurrentSettings();
    const context = await getCurrentSubtitleContext();
    if (!context?.current?.text) {
      setStatus('No current subtitle found. Play the video first.', 'error');
      return;
    }
    const langCode = resolveOutputLanguage(settings, state.videoInfo?.language);
    const languageName = LANGUAGE_LABELS[langCode] || langCode;
    const notes = elements.notes.value.trim();
    const previous = normalizeSubtitleText(context.previous?.text);
    const current = normalizeSubtitleText(context.current?.text);
    const next = normalizeSubtitleText(context.next?.text);
    const response = await callWithFallback({
      messages: [
        {
          role: 'system',
          content: `Improve the translation. Output only the improved translation in ${languageName}. Keep it concise.`
        },
        {
          role: 'user',
          content: `Previous line: ${previous || 'N/A'}\nCurrent line: ${current}\nNext line: ${next || 'N/A'}\nExtra notes: ${notes || 'None'}`
        }
      ]
    }, settings);
    setOutput(response);
    setStatus('Translation improved.', 'success');
  } catch (error) {
    setStatus(`Improve failed: ${error.message}`, 'error');
  } finally {
    setBusy(false);
  }
}

async function handleSuggestWords() {
  setBusy(true);
  try {
    const settings = getCurrentSettings();
    const subtitles = state.subtitles || await loadTranscript();
    if (!subtitles) return;
    const transcript = buildTranscriptText(subtitles, { dedupe: true, maxChars: 9000 });
    const langCode = resolveOutputLanguage(settings, state.videoInfo?.language);
    const languageName = LANGUAGE_LABELS[langCode] || langCode;
    const notes = elements.notes.value.trim();
    const response = await callWithFallback({
      messages: [
        {
          role: 'system',
          content: `Extract useful vocabulary with translations. Respond in ${languageName}.`
        },
        {
          role: 'user',
          content: `Transcript:\n${transcript}\n\nGive 8-12 useful words or phrases with meanings and a short example. Extra notes: ${notes || 'None'}`
        }
      ]
    }, settings);
    setOutput(response);
    setStatus('Suggestions ready.', 'success');
  } catch (error) {
    setStatus(`Suggest words failed: ${error.message}`, 'error');
  } finally {
    setBusy(false);
  }
}

async function populateProviders(selectedId) {
  await ensureProvidersLoaded();
  const normalizedSelected = normalizeProviderId(selectedId);
  const list = providerList.slice();
  if (!list.includes('custom')) list.push('custom');
  elements.provider.innerHTML = '';
  list.forEach((providerId) => {
    const option = document.createElement('option');
    option.value = providerId;
    if (providerId === 'default') {
      option.textContent = 'Auto (default)';
    } else if (providerId === 'custom') {
      option.textContent = 'Custom (base URL)';
    } else {
      option.textContent = getProviderLabel(providerId);
    }
    if (providerId === normalizedSelected) option.selected = true;
    elements.provider.appendChild(option);
  });
}

function updateProviderFields() {
  if (!hasRequiredElements()) return;
  const providerId = normalizeProviderId(elements.provider.value);
  const isCustom = isCustomProvider(providerId);
  elements.baseUrl.disabled = !isCustom;
  elements.apiKey.disabled = false;

  const meta = getProviderMeta(providerId);
  if (!elements.model.value) {
    elements.model.placeholder = meta?.defaultModel || meta?.model || 'auto';
  }

  const keyHint = providerLocalStorage?.[providerId];
  if (keyHint && !elements.apiKey.value) {
    elements.apiKey.placeholder = `Optional (localStorage: ${keyHint})`;
  }
}

let modelRefreshTimer = null;
function scheduleModelRefresh() {
  if (modelRefreshTimer) {
    clearTimeout(modelRefreshTimer);
  }
  modelRefreshTimer = setTimeout(() => {
    const settings = getCurrentSettings();
    refreshModelsForProvider(settings.provider, settings, settings.model);
  }, 500);
}

async function loadSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get(STORAGE_KEYS, (result) => {
      const storedProvider = result.AI_PROVIDER || 'default';
      const provider = storedProvider === 'auto' ? 'default' : storedProvider;
      resolve({
        provider,
        model: result.AI_MODEL || '',
        apiKey: result.AI_API_KEY || '',
        baseUrl: result.AI_BASE_URL || '',
        outputLanguage: result.AI_OUTPUT_LANGUAGE || 'auto'
      });
    });
  });
}

function saveSettings() {
  const settings = getCurrentSettings();
  chrome.storage.local.set({
    AI_PROVIDER: normalizeProviderId(settings.provider),
    AI_MODEL: settings.model,
    AI_API_KEY: settings.apiKey,
    AI_BASE_URL: settings.baseUrl,
    AI_OUTPUT_LANGUAGE: settings.outputLanguage
  }, () => {
    setSettingsStatus('Settings saved.', 'success');
    refreshModelsForProvider(settings.provider, settings, settings.model);
  });
}

function attachEvents() {
  if (!hasRequiredElements()) return;
  elements.provider.addEventListener('change', () => {
    updateProviderFields();
    const settings = getCurrentSettings();
    refreshModelsForProvider(settings.provider, settings, settings.model);
  });
  elements.saveSettings.addEventListener('click', saveSettings);
  elements.apiKey.addEventListener('input', scheduleModelRefresh);
  elements.baseUrl.addEventListener('input', scheduleModelRefresh);
  elements.loadTranscript.addEventListener('click', loadTranscript);
  elements.actionSummary.addEventListener('click', handleSummary);
  elements.actionChat.addEventListener('click', handleChat);
  elements.actionImprove.addEventListener('click', handleImproveTranslation);
  elements.actionWords.addEventListener('click', handleSuggestWords);
  elements.showOnVideo.addEventListener('click', async () => {
    if (!state.lastOutput) return;
    try {
      await sendMessageToTargetTab({ type: 'AI_SHOW_SUBTITLE', text: state.lastOutput });
      setStatus('Showing output on video.', 'success');
    } catch (error) {
      setStatus(`Failed to show on video: ${error.message}`, 'error');
    }
  });
  elements.clearOutput.addEventListener('click', () => {
    setOutput('');
    setStatus('Output cleared.');
  });
}

async function init() {
  if (!hasRequiredElements()) {
    return;
  }
  const settings = await loadSettings();
  await populateProviders(settings.provider);
  elements.model.value = settings.model;
  elements.apiKey.value = settings.apiKey;
  elements.baseUrl.value = settings.baseUrl;
  elements.outputLanguage.value = settings.outputLanguage;
  updateProviderFields();
  attachEvents();
  refreshModelsForProvider(settings.provider, settings, settings.model);
}

init();
