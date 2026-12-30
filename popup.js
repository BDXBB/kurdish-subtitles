
//
const translations = {
  en: {
    "ai-tools": "AI tools",
    "quality": "Improve quality and usability",
    "label-translate": "Enable Translation",
    "label-language": "Translate To",
    "change-language": "Language",
    "label-font-size": "Font Size",
    "settings": "Settings",
    "api-key-descrip": "In Case Your IP Got Banned You Can Use Your Own Api Key For Google translation",
    "delete-btn": "Delete",
    "save-btn": "Save",
    "premium-title": "Premium",
    "consent-text": "To translate subtitles, the video ID and caption text are sent to our server and to translation services. Please read and accept the Privacy Policy and Terms.",
    "consent-accept": "I agree",
    "terms-link": "Terms of Use",
    "privacy-link": "Privacy Policy"
  },
  ckb: {
    "ai-tools": "ئامرازەکانی زیرەکیی دەستکرد",
    "quality": "باشترکردنی کوالێتی و بەکارهێنان",
    "label-translate": "چالاککردنی وەرگێڕان",
    "label-language": "وەرگێڕان بۆ",
    "change-language": "زمان",
    "label-font-size": "گەورەیی فۆنت ",
    "settings": "ڕێکخستنەکان",
    "api-key-descrip": "ئەگەر IP ـەکەت بلۆک کرا دەتوانی کلیلەکەی خۆت بەکاربەیت بۆ وەرگێڕانی لە گووگڵ",
    "delete-btn": "سڕینەوە",
    "save-btn": "پاشەکەوتکردن",
    "premium-title": "پرێمیۆم",
    "consent-text": "بۆ وەرگێڕانی ژێرنووس، ناسنامەی ڤیدیۆ و دەقی ژێرنووسەکە دەنێردرێن بۆ ڕاژەکارەکەمان و خزمەتگوزارییەکانی وەرگێڕان. تکایە سیاسەتی تایبەتمەندی و مەرجەکان بخوێنەوە و پەسەندیان بکە.",
    "consent-accept": "ڕازیم",
    "terms-link": "مەرجەکانی بەکارهێنان",
    "privacy-link": "سیاسەتی تایبەتمەندی"
  },
  ar: {
    "ai-tools": "أدوات الذكاء الاصطناعي",
    "quality": "تحسين جودة و استخدام",
    "label-translate": "تفعيل الترجمة",
    "label-language": "ترجمة الى",
    "change-language": "اللغة",
    "label-font-size": "حجم خط الترجمة",
    "settings": "الإعدادات",
    "api-key-descrip": "في حال تم حظر عنوان IP الخاص بك يمكنك استخدام مفتاح API الخاص بك لترجمة Google",
    "delete-btn": "حذف",
    "save-btn": "حفظ",
    "premium-title": "بريميوم",
    "consent-text": "لترجمة الفيديو يُرسل معرّفه ونص ترجمته إلى خادمنا وإلى خدمات الترجمة. يرجى قراءة سياسة الخصوصية والشروط والموافقة عليها.",
    "consent-accept": "أوافق",
    "terms-link": "شروط الاستخدام",
    "privacy-link": "سياسة الخصوصية"
  }
};

function updateUILabels(lang) {
  const dict = translations[lang];
  if (!dict) return;

  document.querySelectorAll("[data-i18n]").forEach((elment) => {
    const key = elment.getAttribute("data-i18n");
    if (dict[key]) {
      elment.textContent = dict[key];
    }
  });

  const rtlLans = ["ar", "ckb"];
  const dir = rtlLans.includes(lang) ? "rtl" : "ltr";
  document.body.setAttribute("dir", dir);
}



// Control HTML & Send Data or changes to Content.js

document.addEventListener('DOMContentLoaded', () => {
  const Switch = document.getElementById('toggles-tr');
  const aiToggle = document.getElementById('toggle-ai');
  const qualityToggle = document.getElementById('toggle-quality');
  const qualityKeys = ['SERVER_TRANSLATE_ENABLED', 'CLIENT_FALLBACK_ENABLED', 'SHARE_CLIENT_TRANSLATIONS'];
  const Fromlanguage = document.getElementById('language-select');
  const header = document.getElementById('settings-header');
  const accordion = document.getElementById('settings');
  const Changelanguage = document.getElementById("change-language");

  if (header && accordion) {
    header.addEventListener('click', () => {
      accordion.classList.toggle('open');
    });
  }

  const apiKeyInput = document.getElementById('api-key-input');
  const saveButton = document.getElementById('save-api-key');
  const deleteButton = document.getElementById('delete-api-key');
  const statusSpan = document.getElementById('api-key-status');
  const fontSize = document.getElementById('font-size');

  // Default Settings & Saved Settings Based On Storage 
  chrome.storage.local.get([
    'translationEnabled',
    'Tolanguagevalue',
    'MNLANGUAGE',
    ...qualityKeys,
  ], (result) => {
    const translationEnabled = result?.translationEnabled ?? true; // Default
    if (Switch) {
      Switch.checked = translationEnabled;
    }
    if (result?.Tolanguagevalue && Fromlanguage) {
      Fromlanguage.value = result.Tolanguagevalue;
    }
    if (result?.MNLANGUAGE) {
      updateUILabels(result.MNLANGUAGE);
      if (Changelanguage) {
        Changelanguage.value = result.MNLANGUAGE;
      }
    }
    // Keep individual preferences from older versions until the user changes this switch.
    const enabledCount = qualityKeys.filter(key => result?.[key] !== false).length;
    qualityToggle.checked = enabledCount === qualityKeys.length;
    qualityToggle.indeterminate = enabledCount > 0 && enabledCount < qualityKeys.length;
    qualityToggle.disabled = false;
  });
  chrome.storage.local.get(['AI_ENABLED'], (result) => {
    const aiEnabled = result?.AI_ENABLED === true;
    if (aiToggle) {
      aiToggle.checked = aiEnabled;
    }
  });

  function MsgToContent(message) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0] && tabs[0].id) {
        chrome.tabs.sendMessage(tabs[0].id, message);
      }
    });
  }

  // Function to reload translation on the page
  function reloadSubtitlesInPage() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0] && tabs[0].id) {
        chrome.tabs.sendMessage(tabs[0].id, { type: 'RELOAD_SUBTITLES' });
      }
    });
  }

  // TOGGLE_IS ON ? OFF 
  if (Switch) {
    Switch.addEventListener('change', () => {
      const isEnabled = Switch.checked;
      chrome.storage.local.set({ translationEnabled: isEnabled });
      MsgToContent({ type: 'TOGGLE_IS', enabled: isEnabled });
      // Reload subtitles to force YouTube to request them
      if (isEnabled) {
        reloadSubtitlesInPage();
      }
    });
  }
  if (aiToggle) {
    aiToggle.addEventListener('change', () => {
      const isEnabled = aiToggle.checked;
      chrome.storage.local.set({ AI_ENABLED: isEnabled });
      MsgToContent({ type: 'AI_TOGGLE', enabled: isEnabled });
    });
  }
  qualityToggle.addEventListener('change', () => {
    const enabled = qualityToggle.checked;
    const updates = Object.fromEntries(qualityKeys.map(key => [key, enabled]));
    chrome.storage.local.set(updates, reloadSubtitlesInPage);
  });

  // Change LANGUAGE
  if (Fromlanguage) {
    Fromlanguage.addEventListener('change', () => {
      const lang = Fromlanguage.value;
      chrome.storage.local.set({ Tolanguagevalue: lang });
      MsgToContent({ type: 'LANGUAGE_IS', language: lang });
      // Reload subtitles to apply the new language
      reloadSubtitlesInPage();
    });
  }

  chrome.storage.local.get("PAG_API_KEY", (result) => {
    if (result?.PAG_API_KEY && apiKeyInput) {
      apiKeyInput.value = result.PAG_API_KEY;
    }
  });

  // Save Api key
  if (saveButton) {
    saveButton.addEventListener('click', () => {
      const key = apiKeyInput?.value?.trim() || '';
      if (key) {
        chrome.storage.local.set({ PAG_API_KEY: key });
        if (statusSpan) statusSpan.textContent = 'Key saved ✅';
        MsgToContent({ type: 'PAG_API_KEY', enabled: true, PAG_API_KEY: key });
      } else {
        if (statusSpan) statusSpan.textContent = 'Please Enter a Valid Key';
      }
    });
  }

  // Delete Api key
  if (deleteButton) {
    deleteButton.addEventListener('click', () => {
      chrome.storage.local.remove("PAG_API_KEY", () => {
        if (apiKeyInput) apiKeyInput.value = '';
        MsgToContent({ type: 'PAG_API_KEY', enabled: false });
        if (statusSpan) statusSpan.textContent = 'Key deleted ❌';
      });
    });
  }

  if (fontSize) {
    fontSize.addEventListener('input', (fonts) => {
      const Value = fonts.target.value;
      chrome.storage.local.set({ FONT_SIZE: Value });
      MsgToContent({ type: 'FONT_SIZE', Value: Value });
    });
  }

  chrome.storage.local.get("FONT_SIZE", (result) => {
    if (result?.FONT_SIZE && fontSize) {
      fontSize.value = result.FONT_SIZE;
    }
  });

  if (Changelanguage) {
    Changelanguage.addEventListener("change", () => {
      const lang = Changelanguage.value;
      updateUILabels(lang);
      chrome.storage.local.set({ MNLANGUAGE: lang });
    });
  }

  // The settings stay hidden until the privacy policy is accepted.
  const consentBox = document.getElementById('consent');
  const appBox = document.getElementById('app');
  const showSettings = (accepted) => {
    consentBox.hidden = accepted;
    appBox.hidden = !accepted;
  };
  chrome.storage.local.get(['privacyConsent', 'MNLANGUAGE'], (result) => {
    updateUILabels(result?.MNLANGUAGE || 'ckb');
    showSettings(!!result?.privacyConsent);
  });
  document.getElementById('consent-accept').addEventListener('click', () => {
    chrome.storage.local.set({ privacyConsent: 1 }, () => showSettings(true));
  });

  initPremiumUi();
  refreshPlatformBanner();
});

function isPremiumEnabled() {
  return !!(globalThis.KurdishPlatform && KurdishPlatform.PREMIUM_ENABLED);
}

function sendBackground(type, extra) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, ...(extra || {}) }, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ success: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { success: false, error: 'No response' });
    });
  });
}

async function refreshPlatformBanner() {
  const bannerEl = document.getElementById('platform-banner');
  if (!bannerEl) return;
  const status = await sendBackground('API_PLATFORM_STATUS');
  if (status.maintenance_mode) {
    bannerEl.hidden = false;
    bannerEl.textContent = 'The service is in maintenance mode.';
  } else if (status.force_update) {
    bannerEl.hidden = false;
    bannerEl.textContent = 'A required update is available. Please update the extension.';
  } else {
    bannerEl.hidden = true;
    bannerEl.textContent = '';
  }
}

function initPremiumUi() {
  const premiumBox = document.getElementById('premium-box');
  if (!isPremiumEnabled()) {
    if (premiumBox) {
      premiumBox.hidden = true;
      premiumBox.setAttribute('aria-hidden', 'true');
    }
    return;
  }
  if (premiumBox) {
    premiumBox.hidden = false;
    premiumBox.removeAttribute('aria-hidden');
  }

  const statusEl = document.getElementById('license-status');
  const bannerEl = document.getElementById('platform-banner');
  const errorEl = document.getElementById('premium-error');
  const recoveryWrap = document.getElementById('recovery-wrap');
  const recoveryEl = document.getElementById('recovery-code');
  const seatsWrap = document.getElementById('seats-wrap');
  const seatsList = document.getElementById('seats-list');
  const restoreInput = document.getElementById('restore-code');
  const subscribeBtn = document.getElementById('premium-subscribe');
  const verifyBtn = document.getElementById('premium-verify');
  const restoreBtn = document.getElementById('premium-restore');
  if (!statusEl || !subscribeBtn) return;

  function setError(message) {
    if (errorEl) errorEl.textContent = message || '';
  }

  function showRecovery(code) {
    if (!code) return;
    if (recoveryWrap) recoveryWrap.hidden = false;
    if (recoveryEl) recoveryEl.textContent = code;
    if (restoreInput && !restoreInput.value) restoreInput.value = code;
  }

  function renderSeats(seats, recoveryCode) {
    if (!seatsWrap || !seatsList) return;
    const list = Array.isArray(seats) ? seats : [];
    seatsWrap.hidden = list.length === 0;
    seatsList.innerHTML = '';
    list.forEach((seat) => {
      const row = document.createElement('div');
      row.className = 'seat-row';
      const label = document.createElement('span');
      const shortId = String(seat.installation_id || '').slice(0, 8);
      label.textContent = `${seat.client || 'device'} ${shortId}${seat.current ? ' (this device)' : ''}`;
      row.appendChild(label);
      if (!seat.current) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Revoke';
        btn.addEventListener('click', async () => {
          setError('');
          const result = await sendBackground('API_LICENSE_REVOKE', {
            installation_id: seat.installation_id,
            recovery_code: recoveryCode || restoreInput?.value?.trim(),
          });
          if (!result.success) {
            setError(result.error || 'Revoke failed');
            return;
          }
          await restoreLicense();
        });
        row.appendChild(btn);
      }
      seatsList.appendChild(row);
    });
  }

  async function refreshStatus() {
    setError('');
    const [status, license] = await Promise.all([
      sendBackground('API_PLATFORM_STATUS'),
      sendBackground('API_LICENSE'),
    ]);
    const licensed = !!(license.licensed || status.license?.licensed);
    const licenseStatus = license.status || status.license?.status || 'none';
    if (status.auth_revoked) {
      statusEl.textContent = 'This installation was revoked. Restore your license with your recovery code.';
    } else if (status.auth_error_code) {
      statusEl.textContent = `Authentication failed (${status.auth_error_code}). Captions and AI may use local fallback.`;
    } else {
      statusEl.textContent = licensed
        ? `Premium: ${licenseStatus}`
        : 'Free plan. Captions and AI stay available.';
    }
    showRecovery(status.recovery_code || license.recovery_code);
    if (bannerEl) {
      if (status.maintenance_mode) {
        bannerEl.hidden = false;
        bannerEl.textContent = 'The service is in maintenance mode.';
      } else if (status.force_update) {
        bannerEl.hidden = false;
        bannerEl.textContent = 'A required update is available. Please update the extension.';
      } else {
        bannerEl.hidden = true;
        bannerEl.textContent = '';
      }
    }
    if (status.pending_order_id && verifyBtn) {
      verifyBtn.textContent = 'Verify payment';
    }
  }

  async function restoreLicense() {
    const code = restoreInput?.value?.trim();
    if (!code) {
      setError('Enter a recovery code.');
      return;
    }
    setError('');
    const result = await sendBackground('API_LICENSE_RECOVER', { recovery_code: code });
    if (result.error_code === 'seat_limit_reached') {
      setError(result.error || 'Device limit reached. Revoke another device to continue.');
      renderSeats(result.seats || [], code);
      return;
    }
    if (!result.success) {
      setError(result.error || 'Restore failed');
      return;
    }
    if (seatsWrap) seatsWrap.hidden = true;
    await sendBackground('API_SAVE_RECOVERY', { recovery_code: code });
    await refreshStatus();
  }

  subscribeBtn.addEventListener('click', async () => {
    setError('');
    const result = await sendBackground('API_BILLING_CREATE');
    if (!result.success) {
      setError(result.error || 'Unable to start payment');
      return;
    }
    statusEl.textContent = 'Payment opened. After paying, click Verify payment.';
  });

  if (verifyBtn) {
    verifyBtn.addEventListener('click', async () => {
      setError('');
      const result = await sendBackground('API_BILLING_VERIFY');
      if (!result.success) {
        setError(result.error || 'Verify failed');
        return;
      }
      if (result.recovery_code) {
        showRecovery(result.recovery_code);
      }
      await refreshStatus();
    });
  }

  if (restoreBtn) {
    restoreBtn.addEventListener('click', () => {
      restoreLicense();
    });
  }

  refreshStatus();
}
