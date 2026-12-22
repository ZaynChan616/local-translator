const API_BASE = 'http://127.0.0.1:38420';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'local-translate-selection',
      title: '🌐 翻译选中文本 "%s"',
      contexts: ['selection']
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'local-translate-selection' && info.selectionText && tab?.id) {
    chrome.tabs.sendMessage(tab.id, {
      type: 'SHOW_TRANSLATION_CARD',
      text: info.selectionText.trim()
    }).catch(() => {
      // Fallback for restricted pages (chrome://, PDF viewer, etc.): open compact popup tab
      chrome.windows.create({
        url: `${API_BASE}/popup.html?text=${encodeURIComponent(info.selectionText.trim())}`,
        type: 'popup',
        width: 520,
        height: 440
      });
    });
  }
});

// Proxy API & TTS requests from content scripts (bypasses HTTPS mixed-content restrictions)
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'API_TRANSLATE') {
    fetch(`${API_BASE}/api/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: msg.text, mode: msg.mode })
    })
      .then(async res => ({ ok: res.ok, data: await res.json() }))
      .then(sendResponse)
      .catch(err => sendResponse({ ok: false, error: '无法连接本地翻译服务（请确认已运行 start.bat）：' + err.message }));
    return true;
  }

  if (msg.type === 'API_SAVE_VOCAB') {
    fetch(`${API_BASE}/api/vocab`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg.payload)
    })
      .then(async res => ({ ok: res.ok, data: await res.json() }))
      .then(sendResponse)
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'API_TTS') {
    const url = `${API_BASE}/api/tts?text=${encodeURIComponent(msg.text)}&accent=${encodeURIComponent(msg.accent || 'us')}`;
    fetch(url)
      .then(async res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const ct = res.headers.get('content-type') || 'audio/mpeg';
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        return { ok: true, dataUrl: `data:${ct};base64,${btoa(binary)}` };
      })
      .then(sendResponse)
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});
