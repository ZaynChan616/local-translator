(() => {
  let hostEl = null;
  let shadow = null;
  let fabEl = null;
  let hoverIconEnabled = true;
  let lastMousePos = { x: 240, y: 180 };
  const audio = new Audio();

  chrome.storage?.sync?.get({ hoverIconEnabled: true }, res => {
    hoverIconEnabled = res.hoverIconEnabled !== false;
  });
  chrome.storage?.onChanged?.addListener((changes) => {
    if (changes.hoverIconEnabled) hoverIconEnabled = changes.hoverIconEnabled.newValue !== false;
  });

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function ensureHost() {
    if (hostEl && document.body.contains(hostEl)) return;
    hostEl = document.createElement('div');
    hostEl.id = 'local-translator-shadow-host';
    hostEl.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;';
    shadow = hostEl.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .lt-card {
          position: fixed;
          width: 400px;
          max-width: calc(100vw - 24px);
          max-height: 70vh;
          overflow-y: auto;
          background: #0f172a;
          color: #f1f5f9;
          border: 1px solid rgba(56, 189, 248, 0.35);
          border-radius: 14px;
          box-shadow: 0 18px 48px rgba(2, 6, 23, 0.65);
          padding: 16px;
          font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
          font-size: 14px;
          line-height: 1.55;
          box-sizing: border-box;
        }
        .lt-head {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 8px;
          margin-bottom: 10px;
          cursor: move;
          user-select: none;
        }
        .lt-badge {
          font-size: 11px;
          padding: 2px 8px;
          border-radius: 999px;
          background: rgba(56, 189, 248, 0.16);
          color: #38bdf8;
          font-weight: 600;
        }
        .lt-badge.online { background: rgba(52, 211, 153, 0.16); color: #34d399; }
        .lt-badge.offline { background: rgba(251, 191, 36, 0.18); color: #fbbf24; }
        .lt-close {
          background: transparent;
          border: none;
          color: #94a3b8;
          font-size: 18px;
          cursor: pointer;
          padding: 0 4px;
        }
        .lt-close:hover { color: #fff; }
        .lt-word { font-size: 18px; font-weight: 700; color: #fff; word-break: break-word; }
        .lt-phonetic { color: #38bdf8; font-size: 13px; margin-left: 8px; }
        .lt-actions { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
        .lt-btn {
          border: 1px solid rgba(148, 163, 184, 0.25);
          background: #1e293b;
          color: #e2e8f0;
          padding: 5px 10px;
          border-radius: 8px;
          font-size: 12px;
          cursor: pointer;
          font-weight: 600;
        }
        .lt-btn:hover { background: #334155; }
        .lt-btn.primary { background: linear-gradient(135deg, #0ea5e9, #6366f1); border-color: transparent; color: #fff; }
        .lt-btn.saved { background: rgba(52, 211, 153, 0.16); color: #34d399; border-color: rgba(52, 211, 153, 0.35); }
        .lt-trans { margin-top: 12px; font-size: 15px; color: #f8fafc; font-weight: 500; }
        .lt-defs { margin: 8px 0 0; padding-left: 18px; color: #cbd5e1; font-size: 13px; }
        .lt-ex {
          margin-top: 8px;
          padding: 8px 10px;
          border-left: 3px solid #38bdf8;
          background: rgba(30, 41, 59, 0.7);
          border-radius: 0 8px 8px 0;
          font-size: 12px;
        }
        .lt-ex-zh { color: #94a3b8; margin-top: 3px; }
        .lt-fab {
          position: fixed;
          width: 30px;
          height: 30px;
          border-radius: 50%;
          background: linear-gradient(135deg, #0ea5e9, #6366f1);
          color: #fff;
          border: 2px solid rgba(255,255,255,0.85);
          box-shadow: 0 6px 18px rgba(2, 6, 23, 0.45);
          font-size: 13px;
          font-weight: 700;
          display: grid;
          place-items: center;
          cursor: pointer;
          user-select: none;
        }
      </style>
      <div id="lt-root"></div>
    `;
    document.body.appendChild(hostEl);
  }

  function removeFab() {
    if (fabEl) {
      fabEl.remove();
      fabEl = null;
    }
  }

  function removeCard() {
    if (!shadow) return;
    const root = shadow.getElementById('lt-root');
    if (root) root.innerHTML = '';
  }

  function playViaBg(text, accent) {
    const fallbackSpeak = () => {
      if (!('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : (accent === 'uk' ? 'en-GB' : 'en-US');
      window.speechSynthesis.speak(u);
    };
    chrome.runtime.sendMessage({ type: 'API_TTS', text, accent }, res => {
      if (res?.ok && res.dataUrl) {
        audio.pause();
        audio.src = res.dataUrl;
        audio.onerror = fallbackSpeak;
        audio.play().catch(fallbackSpeak);
      } else {
        fallbackSpeak();
      }
    });
  }

  function computePosition() {
    const sel = window.getSelection();
    let x = lastMousePos.x;
    let y = lastMousePos.y + 14;
    if (sel && sel.rangeCount > 0) {
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (rect && (rect.width > 0 || rect.height > 0)) {
        x = rect.left;
        y = rect.bottom + 10;
      }
    }
    const maxW = window.innerWidth - 416;
    const maxH = window.innerHeight - 280;
    return {
      left: Math.max(12, Math.min(x, Math.max(12, maxW))),
      top: Math.max(12, Math.min(y, Math.max(12, maxH)))
    };
  }

  function showCard(text) {
    removeFab();
    ensureHost();
    const root = shadow.getElementById('lt-root');
    const pos = computePosition();

    root.innerHTML = `
      <div class="lt-card" id="lt-card" style="left:${pos.left}px;top:${pos.top}px;">
        <div class="lt-head" id="lt-drag-handle">
          <span class="lt-badge">🌐 Local Translator</span>
          <button class="lt-close" id="lt-close-btn">×</button>
        </div>
        <div class="lt-word">${esc(text)}</div>
        <div style="margin-top:10px;color:#94a3b8;">正在翻译...</div>
      </div>
    `;

    shadow.getElementById('lt-close-btn').onclick = removeCard;
    bindDrag(shadow.getElementById('lt-card'), shadow.getElementById('lt-drag-handle'));

    chrome.runtime.sendMessage({ type: 'API_TRANSLATE', text }, res => {
      const card = shadow.getElementById('lt-card');
      if (!card) return;
      if (!res?.ok) {
        card.innerHTML = `
          <div class="lt-head" id="lt-drag-handle">
            <span class="lt-badge offline">连接失败</span>
            <button class="lt-close" id="lt-close-btn">×</button>
          </div>
          <div style="color:#f87171;">${esc(res?.error || '翻译失败')}</div>
        `;
        shadow.getElementById('lt-close-btn').onclick = removeCard;
        return;
      }

      const r = res.data;
      const modeClass = r.mode_used === 'online' ? 'online' : 'offline';
      const modeLabel = r.mode_used === 'online' ? `在线 · ${r.engine}` : `纯离线 · ${r.engine}`;
      const defs = (r.definitions || []).map(d => `<li>${esc(d)}</li>`).join('');
      const exs = (r.examples || []).map(ex => `
        <div class="lt-ex">
          <div>${esc(ex.en || ex)}</div>
          ${ex.zh ? `<div class="lt-ex-zh">${esc(ex.zh)}</div>` : ''}
        </div>
      `).join('');

      card.innerHTML = `
        <div class="lt-head" id="lt-drag-handle">
          <span class="lt-badge ${modeClass}">${esc(modeLabel)}</span>
          <button class="lt-close" id="lt-close-btn">×</button>
        </div>
        <div>
          <span class="lt-word">${esc(r.text)}</span>
          ${r.phonetic ? `<span class="lt-phonetic">${esc(r.phonetic)}</span>` : ''}
        </div>
        <div class="lt-actions">
          <button class="lt-btn" id="lt-us">🔊 美音</button>
          <button class="lt-btn" id="lt-uk">🔊 英音</button>
          <button class="lt-btn ${r.saved_item ? 'saved' : 'primary'}" id="lt-save">
            ${r.saved_item ? '★ 已在单词本' : '☆ 收藏到单词本'}
          </button>
        </div>
        <div class="lt-trans">${esc(r.translation)}</div>
        ${defs ? `<ul class="lt-defs">${defs}</ul>` : ''}
        ${exs}
      `;

      shadow.getElementById('lt-close-btn').onclick = removeCard;
      bindDrag(card, shadow.getElementById('lt-drag-handle'));
      shadow.getElementById('lt-us').onclick = () => playViaBg(r.text, 'us');
      shadow.getElementById('lt-uk').onclick = () => playViaBg(r.text, 'uk');
      shadow.getElementById('lt-save').onclick = e => {
        const btn = e.target;
        btn.disabled = true;
        chrome.runtime.sendMessage({
          type: 'API_SAVE_VOCAB',
          payload: {
            text: r.text,
            item_type: r.item_type,
            phonetic: r.phonetic,
            translation: r.translation,
            definitions: r.definitions,
            examples: r.examples,
            engine: r.engine,
            source_url: location.href,
            source_title: document.title
          }
        }, saveRes => {
          btn.disabled = false;
          if (saveRes?.ok) {
            btn.textContent = '★ 已收藏到单词本';
            btn.className = 'lt-btn saved';
          }
        });
      };
    });
  }

  function bindDrag(card, handle) {
    if (!card || !handle) return;
    handle.onmousedown = e => {
      if (e.target.tagName === 'BUTTON') return;
      const startX = e.clientX;
      const startY = e.clientY;
      const rect = card.getBoundingClientRect();
      const onMove = mv => {
        card.style.left = `${rect.left + (mv.clientX - startX)}px`;
        card.style.top = `${rect.top + (mv.clientY - startY)}px`;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    };
  }

  // Receive context menu trigger from background.js
  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type === 'SHOW_TRANSLATION_CARD' && msg.text) {
      showCard(msg.text);
    }
  });

  // Optional floating mini-icon on text selection
  document.addEventListener('mouseup', e => {
    lastMousePos = { x: e.clientX, y: e.clientY };
    if (hostEl && e.composedPath().includes(hostEl)) return;

    setTimeout(() => {
      const sel = window.getSelection()?.toString().trim() || '';
      removeFab();
      if (!hoverIconEnabled || !sel || sel.length > 600) return;

      ensureHost();
      fabEl = document.createElement('div');
      fabEl.className = 'lt-fab';
      fabEl.textContent = '译';
      fabEl.title = '点击翻译选中文本';
      fabEl.style.left = `${Math.min(window.innerWidth - 40, e.clientX + 10)}px`;
      fabEl.style.top = `${Math.max(10, e.clientY - 36)}px`;
      fabEl.onmousedown = ev => {
        ev.preventDefault();
        ev.stopPropagation();
        showCard(sel);
      };
      shadow.appendChild(fabEl);
    }, 30);
  });

  document.addEventListener('mousedown', e => {
    if (hostEl && e.composedPath().includes(hostEl)) return;
    removeFab();
    removeCard();
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      removeFab();
      removeCard();
    }
  });
})();
