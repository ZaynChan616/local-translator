const state = {
  currentResult: null,
  reviewQueue: [],
  reviewIndex: 0,
  cardRevealed: false,
  audio: new Audio()
};

function $(sel) { return document.querySelector(sel); }
function $all(sel) { return Array.from(document.querySelectorAll(sel)); }

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function speakBrowserFallback(text, accent = 'us') {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : (accent === 'uk' ? 'en-GB' : 'en-US');
  window.speechSynthesis.speak(u);
}

function playTTS(text, accent = 'us') {
  if (!text) return;
  const url = `/api/tts?text=${encodeURIComponent(text)}&accent=${encodeURIComponent(accent)}`;
  state.audio.pause();
  state.audio.src = url;
  state.audio.onerror = () => speakBrowserFallback(text, accent);
  state.audio.play().catch(() => speakBrowserFallback(text, accent));
}

function switchView(viewName) {
  $all('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === viewName));
  $all('.view').forEach(v => v.classList.toggle('active', v.id === `view-${viewName}`));

  if (viewName === 'vocab') loadVocab();
  if (viewName === 'review') loadReviewQueue();
  if (viewName === 'settings') loadSettings();
}

async function loadStats() {
  try {
    const s = await api('/api/stats');
    $('#stat-total').textContent = s.total;
    $('#stat-due').textContent = s.due;
    $('#stat-today').textContent = s.reviewed_today;
    $('#stat-mastered').textContent = s.mastered;
    $('#nav-total-badge').textContent = s.total;
    $('#nav-due-badge').textContent = s.due;
    $('#sidebar-dict-count').textContent = `离线词典：${s.offline_dict_words} 词`;
    $('#settings-dict-count').textContent = s.offline_dict_words;
  } catch (err) {
    console.error(err);
  }
}

/* ==================== Translate ==================== */
async function doTranslate() {
  const text = $('#translate-input').value.trim();
  if (!text) return;
  const mode = $('#translate-mode-select').value;
  const box = $('#translate-result');
  box.style.display = 'block';
  box.innerHTML = '<div style="color:var(--text-muted)">正在翻译中...</div>';

  try {
    const data = await api('/api/translate', {
      method: 'POST',
      body: JSON.stringify({ text, mode })
    });
    state.currentResult = data;
    renderTranslateResult(data);
  } catch (err) {
    box.innerHTML = `<div style="color:var(--danger)">翻译失败：${esc(err.message)}</div>`;
  }
}

function renderTranslateResult(r) {
  const box = $('#translate-result');
  const modeBadge = r.mode_used === 'online'
    ? `<span class="badge online">在线 · ${esc(r.engine)}</span>`
    : `<span class="badge offline">纯离线 · ${esc(r.engine)}</span>`;

  const defsHtml = r.definitions?.length
    ? `<ul class="def-list">${r.definitions.map(d => `<li>${esc(d)}</li>`).join('')}</ul>`
    : '';

  const exHtml = r.examples?.length
    ? r.examples.map(ex => `
      <div class="example-item">
        <div>${esc(ex.en || ex)}</div>
        ${ex.zh ? `<div class="example-zh">${esc(ex.zh)}</div>` : ''}
      </div>
    `).join('')
    : '';

  const fallbackHtml = r.fallback_reason
    ? `<div style="margin-top:8px;font-size:12px;color:var(--warning);">已自动降级为离线模式：${esc(r.fallback_reason)}</div>`
    : '';

  const isSaved = Boolean(r.saved_item);
  box.innerHTML = `
    <div class="row-between">
      <div class="row">
        <span class="result-word">${esc(r.text)}</span>
        ${r.phonetic ? `<span class="phonetic">${esc(r.phonetic)}</span>` : ''}
        <button class="btn btn-sm" id="res-tts-us">🔊 美音</button>
        <button class="btn btn-sm" id="res-tts-uk">🔊 英音</button>
      </div>
      <div class="row">
        ${modeBadge}
        <button class="btn btn-sm ${isSaved ? 'btn-success' : 'btn-primary'}" id="res-save-btn">
          ${isSaved ? '★ 已在单词本' : '☆ 收藏到单词本'}
        </button>
      </div>
    </div>
    <div class="result-translation">${esc(r.translation)}</div>
    ${defsHtml}
    ${exHtml}
    ${fallbackHtml}
  `;

  $('#res-tts-us').onclick = () => playTTS(r.text, 'us');
  $('#res-tts-uk').onclick = () => playTTS(r.text, 'uk');
  $('#res-save-btn').onclick = async () => {
    try {
      const saved = await api('/api/vocab', {
        method: 'POST',
        body: JSON.stringify({
          text: r.text,
          item_type: r.item_type,
          phonetic: r.phonetic,
          translation: r.translation,
          definitions: r.definitions,
          examples: r.examples,
          engine: r.engine
        })
      });
      r.saved_item = saved.item;
      renderTranslateResult(r);
      loadStats();
      showToast(saved.existed ? '已更新单词本记录' : '已收藏到单词本，将在复习队列出现');
    } catch (err) {
      showToast('收藏失败：' + err.message);
    }
  };
}

/* ==================== Vocab Book ==================== */
async function loadVocab() {
  const params = new URLSearchParams({
    q: $('#vocab-search').value.trim(),
    type: $('#vocab-type-filter').value,
    status: $('#vocab-status-filter').value,
    sort: $('#vocab-sort').value
  });
  const listEl = $('#vocab-list');
  try {
    const { items } = await api(`/api/vocab?${params.toString()}`);
    if (!items.length) {
      listEl.innerHTML = '<div class="card" style="text-align:center;color:var(--text-muted)">暂无收录的单词或句子。去翻译查词或用浏览器右键收藏吧！</div>';
      return;
    }

    const statusLabel = { new: '新收录', learning: '学习中', mastered: '已掌握' };
    listEl.innerHTML = items.map(it => {
      const nextDate = new Date(it.next_review_at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      return `
        <div class="vocab-item" data-id="${it.id}">
          <div class="vocab-head">
            <div>
              <div class="row">
                <span class="vocab-text">${esc(it.text)}</span>
                ${it.phonetic ? `<span class="phonetic">${esc(it.phonetic)}</span>` : ''}
                <span class="badge">${it.item_type === 'word' ? '单词' : '句子'}</span>
                <span class="badge ${it.status === 'mastered' ? 'online' : ''}">${statusLabel[it.status] || it.status}</span>
              </div>
              <div class="vocab-trans">${esc(it.translation)}</div>
              ${it.notes ? `<div style="margin-top:6px;font-size:12px;color:var(--warning);">📝 ${esc(it.notes)}</div>` : ''}
            </div>
            <div class="row">
              <button class="btn btn-sm" data-action="tts" data-text="${esc(it.text)}">🔊</button>
              <button class="btn btn-sm" data-action="note" data-id="${it.id}" data-note="${esc(it.notes || '')}" data-tags="${esc(it.tags || '')}">备注</button>
              <button class="btn btn-sm btn-danger" data-action="delete" data-id="${it.id}">删除</button>
            </div>
          </div>
          <div class="vocab-meta">
            <span>复习次数：${it.review_count}</span>
            <span>下次复习：${nextDate}</span>
            ${it.tags ? `<span>标签：${esc(it.tags)}</span>` : ''}
            ${it.source_title ? `<span>来源：${esc(it.source_title.slice(0, 40))}</span>` : ''}
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    listEl.innerHTML = `<div class="card" style="color:var(--danger)">加载失败：${esc(err.message)}</div>`;
  }
}

/* ==================== SM-2 Flashcards ==================== */
async function loadReviewQueue() {
  const stage = $('#review-stage');
  try {
    const data = await api('/api/review/due?limit=30');
    state.reviewQueue = data.items || [];
    state.reviewIndex = 0;
    state.cardRevealed = false;
    renderReviewCard();
  } catch (err) {
    stage.innerHTML = `<div class="card" style="color:var(--danger)">加载复习队列失败：${esc(err.message)}</div>`;
  }
}

function renderReviewCard() {
  const stage = $('#review-stage');
  const remaining = Math.max(0, state.reviewQueue.length - state.reviewIndex);
  $('#review-progress-badge').textContent = `剩余 ${remaining} 张`;

  if (remaining === 0) {
    stage.innerHTML = `
      <div class="card" style="text-align:center; padding: 48px 20px;">
        <div style="font-size: 40px;">🎉</div>
        <h2>当前到期卡片已全部复习完毕！</h2>
        <p style="color:var(--text-muted)">系统会在下个记忆曲线节点通过 Windows 桌面通知提醒你回来复习。</p>
        <button class="btn btn-primary" onclick="switchView('vocab')">查看我的单词本</button>
      </div>
    `;
    loadStats();
    return;
  }

  const card = state.reviewQueue[state.reviewIndex];
  const previews = card.rating_previews || { 1: '10分钟后', 2: '12小时后', 3: '1天后', 4: '4天后' };

  stage.innerHTML = `
    <div class="flashcard" id="flashcard-el">
      <div class="row" style="margin-bottom: 14px;">
        <span class="badge">${card.item_type === 'word' ? '单词卡片' : '句子卡片'}</span>
        <button class="btn btn-sm" id="fc-tts-btn">🔊 播放读音 (R)</button>
      </div>
      <div class="flashcard-front-text">${esc(card.text)}</div>
      ${card.phonetic ? `<div class="phonetic" style="margin-top:8px;">${esc(card.phonetic)}</div>` : ''}

      ${state.cardRevealed ? `
        <div class="flashcard-answer">
          <div style="font-size: 18px; font-weight: 600; color: #fff;">${esc(card.translation)}</div>
          ${card.definitions?.length ? `<ul class="def-list">${card.definitions.map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
          ${card.examples?.length ? card.examples.map(ex => `<div class="example-item"><div>${esc(ex.en || ex)}</div>${ex.zh ? `<div class="example-zh">${esc(ex.zh)}</div>` : ''}</div>`).join('') : ''}
          ${card.notes ? `<div style="margin-top:10px;color:var(--warning);font-size:13px;">📝 笔记：${esc(card.notes)}</div>` : ''}
        </div>
      ` : `
        <div style="margin-top: 28px; color: var(--text-muted); font-size: 13px;">点击卡片或按 <code>Space</code> 查看释义</div>
      `}
    </div>

    ${state.cardRevealed ? `
      <div class="rating-bar">
        <button class="rate-btn rate-1" data-rate="1"><span>1 · 忘记</span><small>${esc(previews[1])}</small></button>
        <button class="rate-btn rate-2" data-rate="2"><span>2 · 困难</span><small>${esc(previews[2])}</small></button>
        <button class="rate-btn rate-3" data-rate="3"><span>3 · 记得</span><small>${esc(previews[3])}</small></button>
        <button class="rate-btn rate-4" data-rate="4"><span>4 · 太简单</span><small>${esc(previews[4])}</small></button>
      </div>
    ` : ''}
  `;

  $('#fc-tts-btn').onclick = e => {
    e.stopPropagation();
    playTTS(card.text);
  };
  $('#flashcard-el').onclick = () => {
    if (!state.cardRevealed) {
      state.cardRevealed = true;
      renderReviewCard();
    }
  };
  $all('.rate-btn').forEach(btn => {
    btn.onclick = () => rateCurrentCard(Number(btn.dataset.rate));
  });
}

async function rateCurrentCard(rating) {
  const card = state.reviewQueue[state.reviewIndex];
  if (!card) return;
  try {
    const res = await api(`/api/review/${card.id}`, {
      method: 'POST',
      body: JSON.stringify({ rating })
    });
    showToast(`下次复习：${res.next.preview_label}`);
    if (rating === 1) {
      // Push to end of current session if forgotten
      state.reviewQueue.push(card);
    }
    state.reviewIndex += 1;
    state.cardRevealed = false;
    renderReviewCard();
    loadStats();
  } catch (err) {
    showToast('提交复习失败：' + err.message);
  }
}

/* ==================== Settings ==================== */
async function loadSettings() {
  try {
    const s = await api('/api/settings');
    $('#set-mode').value = s.mode || 'auto';
    $('#translate-mode-select').value = s.mode || 'auto';
    $('#set-tts-accent').value = s.tts_accent || 'us';
    $('#set-ai-provider').value = s.ai_provider || 'none';
    $('#set-ai-model').value = s.ai_model || '';
    $('#set-ai-base').value = s.ai_api_base || '';
    $('#set-ai-key').value = s.ai_api_key || '';
    $('#set-ollama-url').value = s.ollama_url || 'http://127.0.0.1:11434';
    $('#set-ollama-model').value = s.ollama_model || 'qwen2.5:7b';
    $('#set-reminder-enabled').value = s.reminder_enabled || 'true';
    $('#set-reminder-interval').value = s.reminder_interval_minutes || '120';
    $('#set-reminder-times').value = s.reminder_schedule_times || '09:30,14:30,21:00';
    $('#set-quiet-start').value = s.quiet_hours_start || '23:00';
    $('#set-quiet-end').value = s.quiet_hours_end || '08:00';

    const modeMap = { auto: '自动双模（在线+离线）', online: '仅在线', offline: '100% 纯离线' };
    $('#sidebar-mode-status').textContent = `引擎：${modeMap[s.mode] || s.mode}`;
  } catch (err) {
    showToast('加载设置失败：' + err.message);
  }
}

async function saveSettings() {
  try {
    await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        mode: $('#set-mode').value,
        tts_accent: $('#set-tts-accent').value,
        ai_provider: $('#set-ai-provider').value,
        ai_model: $('#set-ai-model').value.trim(),
        ai_api_base: $('#set-ai-base').value.trim(),
        ai_api_key: $('#set-ai-key').value.trim(),
        ollama_url: $('#set-ollama-url').value.trim(),
        ollama_model: $('#set-ollama-model').value.trim(),
        reminder_enabled: $('#set-reminder-enabled').value,
        reminder_interval_minutes: $('#set-reminder-interval').value,
        reminder_schedule_times: $('#set-reminder-times').value.trim(),
        quiet_hours_start: $('#set-quiet-start').value.trim(),
        quiet_hours_end: $('#set-quiet-end').value.trim()
      })
    });
    showToast('设置已保存');
    loadSettings();
  } catch (err) {
    showToast('保存失败：' + err.message);
  }
}

/* ==================== Event Bindings ==================== */
$all('.nav-btn').forEach(btn => {
  btn.onclick = () => switchView(btn.dataset.view);
});

$('#btn-translate').onclick = doTranslate;
$('#btn-clear').onclick = () => {
  $('#translate-input').value = '';
  $('#translate-result').style.display = 'none';
};
$('#translate-input').addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') doTranslate();
});

$('#vocab-search').addEventListener('input', () => {
  clearTimeout(loadVocab._t);
  loadVocab._t = setTimeout(loadVocab, 200);
});
$('#vocab-type-filter').onchange = loadVocab;
$('#vocab-status-filter').onchange = loadVocab;
$('#vocab-sort').onchange = loadVocab;

$('#vocab-list').addEventListener('click', async e => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  if (action === 'tts') {
    playTTS(btn.dataset.text);
  } else if (action === 'delete') {
    if (!confirm('确定从单词本删除这条记录吗？')) return;
    await api(`/api/vocab/${btn.dataset.id}`, { method: 'DELETE' });
    showToast('已删除');
    loadVocab();
    loadStats();
  } else if (action === 'note') {
    const note = prompt('编辑个人笔记：', btn.dataset.note || '');
    if (note === null) return;
    const tags = prompt('编辑标签（英文逗号分隔，如 商务,游戏出海）：', btn.dataset.tags || '');
    if (tags === null) return;
    await api(`/api/vocab/${btn.dataset.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ notes: note, tags })
    });
    showToast('已保存笔记与标签');
    loadVocab();
  }
});

$('#btn-reload-review').onclick = loadReviewQueue;
$('#btn-save-settings').onclick = saveSettings;

$('#btn-test-reminder').onclick = async () => {
  try {
    const r = await api('/api/reminder/test', { method: 'POST' });
    showToast(r.ok ? `桌面通知已触发 (${r.method})` : '通知触发失败：' + r.error);
  } catch (err) {
    showToast('测试失败：' + err.message);
  }
};

$('#btn-import-dict').onclick = async () => {
  const file = $('#dict-file-input').files?.[0];
  if (!file) return showToast('请先选择一个 ECDICT CSV 文件');
  showToast('正在导入离线词库，请稍候...');
  try {
    const text = await file.text();
    const res = await fetch('/api/dict/import', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      body: text
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '导入失败');
    showToast(`导入成功：新增/更新 ${data.imported} 词，当前共 ${data.total} 词`);
    loadStats();
  } catch (err) {
    showToast('导入失败：' + err.message);
  }
};

// Keyboard shortcuts for Review view
document.addEventListener('keydown', e => {
  if (!$('#view-review').classList.contains('active')) return;
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  const card = state.reviewQueue[state.reviewIndex];
  if (!card) return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (!state.cardRevealed) {
      state.cardRevealed = true;
      renderReviewCard();
    }
  } else if (e.key.toLowerCase() === 'r') {
    playTTS(card.text);
  } else if (state.cardRevealed && ['1', '2', '3', '4'].includes(e.key)) {
    rateCurrentCard(Number(e.key));
  }
});

// Init from URL query params
(function init() {
  const params = new URLSearchParams(location.search);
  const view = params.get('view');
  const q = params.get('q');
  loadStats();
  loadSettings();
  if (view && ['translate', 'vocab', 'review', 'settings'].includes(view)) {
    switchView(view);
  }
  if (q) {
    $('#translate-input').value = q;
    doTranslate();
  }
})();
