// We Need Something Make Our Extension Working When We Load & Reload The Pages

// We Don't needed any more myabee 

// function MsgToContent(message) {
//     chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
//         if (tabs[0] && tabs[0].id) {
//         chrome.tabs.sendMessage(tabs[0].id, message);
//         }
//     });
//     }

// chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
//     // console.log("Rs") Debagging I know But It Working < ` _ ` > 
//   if (changeInfo.status === "complete") {
//     // console.log("Rss")
//     chrome.storage.local.get(['translationEnabled', 'Tolanguagevalue'], (result) => {
//       const isEnabled = result.translationEnabled === true;
//       const lang = result.Tolanguagevalue || 'ckb';

//       if (isEnabled) {
//         //   console.log("Rssssas")
//          MsgToContent({ type: 'LANGUAGE_IS', language: lang });
//          MsgToContent({ type: 'TOGGLE_IS', enabled: isEnabled });
//       }
//     });
//   }
// });


/// Just Default settings & notifications 

function ensureDefaults() {
  const defaults = {
    translationEnabled: true,
    Tolanguagevalue: 'ckb',
    MNLANGUAGE: 'ckb',
    FONT_SIZE: 20,
    AI_ENABLED: false // It's not finished and it doesn't work well
  };
  return new Promise((resolve) => {
    chrome.storage.local.get(Object.keys(defaults), (current) => {
      const updates = {};
      for (const [key, value] of Object.entries(defaults)) {
        if (current[key] === undefined) {
          updates[key] = value;
        }
      }
      if (Object.keys(updates).length === 0) {
        resolve();
        return;
      }
      chrome.storage.local.set(updates, resolve);
    });
  });
}

chrome.runtime.onInstalled.addListener((details) => {
  const reason = details.reason;
  if (reason === 'install' || reason === 'update') {
    // Keep existing settings/cache; only fill missing defaults.
    ensureDefaults();
  }

  if (reason === "install") {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('src/icons/128.png'),
      title: 'Kurdish Subtitles Installed',
      message: 'Thanks for installing Kurdish Subtitles'
    });
  } else if (reason === "update") {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('src/icons/128.png'),
      title: 'Kurdish Subtitles Updated',
      message: `The extension has been updated to version ${chrome.runtime.getManifest().version}`
    });
  }
});

const DNR_RULE_ID = 1;
const DEFAULT_DESTINATION_LANGUAGE = 'ckb';
const ENABLE_TIMEDTEXT_DNR = false;

function getStoredTranslationSettings(callback) {
  chrome.storage.local.get(
    { translationEnabled: true, Tolanguagevalue: DEFAULT_DESTINATION_LANGUAGE },
    (result) => {
      callback(result || {});
    }
  );
}

async function updateDnrRules(translationEnabled, language) {
  if (!chrome.declarativeNetRequest) return;
  const destinationLanguage = language || DEFAULT_DESTINATION_LANGUAGE;
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [DNR_RULE_ID]
    });
  } catch (error) {
  }

  if (!ENABLE_TIMEDTEXT_DNR) return;
  if (translationEnabled && destinationLanguage) {
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({
        addRules: [
          {
            id: DNR_RULE_ID,
            priority: 1,
            action: {
              type: 'redirect',
              redirect: {
                transform: {
                  queryTransform: {
                    addOrReplaceParams: [{ key: 'tlang', value: destinationLanguage }]
                  }
                }
              }
            },
            condition: {
              urlFilter: 'api/timedtext',
              domains: ['youtube.com'],
              resourceTypes: ['xmlhttprequest']
            }
          }
        ]
      });
    } catch (error) {
    }
  }
}

function refreshDnrFromStorage() {
  getStoredTranslationSettings((settings) => {
    const enabled = settings.translationEnabled !== false;
    const language = settings.Tolanguagevalue || DEFAULT_DESTINATION_LANGUAGE;
    updateDnrRules(enabled, language);
  });
}

chrome.runtime.onStartup?.addListener(() => {
  refreshDnrFromStorage();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes.translationEnabled || changes.Tolanguagevalue) {
    refreshDnrFromStorage();
  }
});

refreshDnrFromStorage();

// ==================== AI Proxy Handler ====================
// Handle AI requests from content script to bypass CORS


chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  // Handle ping to wake up service worker
  if (message.type === 'PING') {
    sendResponse({ pong: true });
    return false;
  }

  if (message.type === 'AI_FETCH') {
    handleAiFetch(message.payload, sender).then(sendResponse).catch((error) => {
      sendResponse({ success: false, error: error.message || 'AI request failed' });
    });
    return true; // Keep channel open for async
  }
  return false;
});

async function handleAiFetch(payload, sender) {
  const { endpoint, options } = payload;


  // Ensure method is set
  const fetchOptions = {
    method: options?.method || 'GET',
    headers: options?.headers || {}
  };

  // Only add body for methods that support it
  if (options?.body && ['POST', 'PUT', 'PATCH'].includes(fetchOptions.method)) {
    fetchOptions.body = options.body;
  }

  try {
    const response = await fetch(endpoint, fetchOptions);
    const text = await response.text();


    // Always return success: true for successful network requests
    // Let content script handle HTTP status codes
    return {
      success: true,
      status: response.status,
      statusText: response.statusText,
      text: text,
      ok: response.ok,
      headers: Array.from(response.headers.entries()).reduce((obj, [key, val]) => {
        obj[key] = val;
        return obj;
      }, {})
    };
  } catch (error) {
    return {
      success: false,
      error: error.message || 'Network error'
    };
  }
}
