
//
const translations = {
  en: {
    "label-translate": "Enable Translation",
    "label-language": "Translate To",
    "change-language": "Language",
    "label-font-size": "Font Size",
    "settings": "Settings",
    "api-key-descrip": "In Case Your IP Got Banned You Can Use Your Own Api Key For Google translation",
    "delete-btn": "Delete",
    "save-btn": "Save"
  },
  ckb: {
    "label-translate": "چالاککردنی وەرگێڕان",
    "label-language": "وەرگێڕان بۆ",
    "change-language": "زمان",
    "label-font-size": "گەورەیی فۆنت ",
    "settings": "ڕێکخستنەکان",
    "api-key-descrip": "ئەگەر IP ـەکەت بلۆک کرا دەتوانی کلیلەکەی خۆت بەکاربەیت بۆ وەرگێڕانی لە گووگڵ",
    "delete-btn": "سڕینەوە",
    "save-btn": "پاشەکەوتکردن"
  },
  ar: {
    "label-translate": "تفعيل الترجمة",
    "label-language": "ترجمة الى",
    "change-language": "اللغة",
    "label-font-size": "حجم خط الترجمة",
    "settings": "الإعدادات",
    "api-key-descrip": "في حال تم حظر عنوان IP الخاص بك يمكنك استخدام مفتاح API الخاص بك لترجمة Google",
    "delete-btn": "حذف",
    "save-btn": "حفظ"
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
  chrome.storage.local.get(['translationEnabled', 'Tolanguagevalue', 'MNLANGUAGE'], (result) => {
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
  });
  chrome.storage.local.get(['AI_ENABLED'], (result) => {
    const aiEnabled = result?.AI_ENABLED !== false;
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

});
