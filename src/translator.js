import http from 'node:http';
import { detectItemType, findVocabByText, getSettings, lookupOfflineDict } from './db.js';

function localHttpJson(urlStr, method = 'GET', bodyObj = null, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : '';
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port || 80,
        path: u.pathname + u.search,
        method,
        timeout: timeoutMs,
        headers: bodyStr
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) }
          : {}
      },
      res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`HTTP ${res.statusCode}`));
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

function isMostlyChinese(text) {
  const zh = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const en = (text.match(/[A-Za-z]/g) || []).length;
  return zh > en;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Online Engine 1: LLM API (OpenAI-compatible / DeepSeek / Gemini)
 */
async function translateWithLLM(text, itemType, settings) {
  const provider = settings.ai_provider;
  const apiKey = (settings.ai_api_key || '').trim();
  if (!apiKey || provider === 'none') return null;

  const isZh = isMostlyChinese(text);
  const direction = isZh ? '中译英' : '英译中';
  const prompt = itemType === 'word'
    ? `请作为专业英语词典与商务英语教练，对以下文本进行${direction}解析，严格返回 JSON（不要 markdown 代码块）：
{"phonetic":"美式音标如 /.../","translation":"最精准的核心中文释义","definitions":["词性 + 释义1","词性 + 释义2"],"examples":[{"en":"地道商务或日常英文例句","zh":"例句中文翻译"}]}
文本：${text}`
    : `请作为专业英语翻译与表达教练，对以下句子进行${direction}，严格返回 JSON（不要 markdown 代码块）：
{"phonetic":"","translation":"自然地道的完整翻译","definitions":["重点词组/表达1：释义","重点词组/表达2：释义"],"examples":[]}
文本：${text}`;

  let rawContent = '';

  if (provider === 'gemini') {
    const model = settings.ai_model || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2 }
      })
    }, 8000);
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    rawContent = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  } else {
    const base = (settings.ai_api_base || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
    const model = settings.ai_model || 'deepseek-chat';
    const res = await fetchWithTimeout(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: 'You are a concise bilingual dictionary and translator. Always output valid JSON only.' },
          { role: 'user', content: prompt }
        ]
      })
    }, 8000);
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    const data = await res.json();
    rawContent = data?.choices?.[0]?.message?.content || '';
  }

  const parsed = extractJson(rawContent);
  if (!parsed || !parsed.translation) throw new Error('Invalid LLM JSON response');

  return {
    phonetic: parsed.phonetic || '',
    translation: parsed.translation || '',
    definitions: Array.isArray(parsed.definitions) ? parsed.definitions.slice(0, 6) : [],
    examples: Array.isArray(parsed.examples) ? parsed.examples.slice(0, 3) : [],
    engine: provider === 'gemini' ? 'online-gemini' : 'online-llm',
    mode_used: 'online'
  };
}

/**
 * Online Engine 2: Free Online Translators (Zero API Key, VPN-free China direct + Global parallel race)
 */
async function fetchGoogleFree(text, sl, tl) {
  const gtUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&dt=bd&dt=rm&q=${encodeURIComponent(text)}`;
  const res = await fetchWithTimeout(gtUrl, {}, 2800);
  if (!res.ok) throw new Error(`Google HTTP ${res.status}`);
  const data = await res.json();
  const translation = Array.isArray(data?.[0]) ? data[0].map(seg => seg?.[0] || '').join('').trim() : '';
  if (!translation) throw new Error('Google empty');
  const definitions = [];
  if (Array.isArray(data?.[1])) {
    for (const group of data[1].slice(0, 4)) {
      const pos = group?.[0] || '';
      const terms = Array.isArray(group?.[1]) ? group[1].slice(0, 5).join('；') : '';
      if (terms) definitions.push(pos ? `${pos}. ${terms}` : terms);
    }
  }
  return { translation, definitions, engine: 'online-google' };
}

async function fetchYoudaoFree(text, isZh, itemType) {
  // China-direct, zero VPN required
  if (!isZh && itemType === 'word') {
    const url = `https://dict.youdao.com/jsonapi_s?doctype=json&jsonversion=4&q=${encodeURIComponent(text)}&le=en`;
    const res = await fetchWithTimeout(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, 2800);
    if (!res.ok) throw new Error(`Youdao Dict HTTP ${res.status}`);
    const data = await res.json();
    const wordEntry = data?.ec?.word?.[0] || data?.ec?.word;
    const trs = wordEntry?.trs || [];
    const definitions = [];
    for (const item of trs) {
      const pos = item?.pos || item?.tr?.[0]?.l?.pos || '';
      const tran = item?.tran || item?.tr?.[0]?.l?.i?.[0] || '';
      if (tran) definitions.push(pos ? `${pos} ${tran}` : tran);
    }
    const phonetic = wordEntry?.usphone ? `/${wordEntry.usphone}/` : (wordEntry?.ukphone ? `/${wordEntry.ukphone}/` : '');
    const translation = definitions[0] || '';
    if (!translation) throw new Error('Youdao Dict empty');
    return { translation, definitions: definitions.slice(0, 5), phonetic, engine: 'online-youdao' };
  }

  // Sentence translation via Youdao free endpoint
  const type = isZh ? 'ZH_CN2EN' : 'EN2ZH_CN';
  const url = `https://fanyi.youdao.com/translate?&doctype=json&type=${type}&i=${encodeURIComponent(text)}`;
  const res = await fetchWithTimeout(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, 2800);
  if (!res.ok) throw new Error(`Youdao Translate HTTP ${res.status}`);
  const data = await res.json();
  const paragraphs = data?.translateResult || [];
  const translation = paragraphs
    .map(p => (Array.isArray(p) ? p.map(seg => seg?.tgt || '').join('') : ''))
    .join('\n')
    .trim();
  if (!translation) throw new Error('Youdao Translate empty');
  return { translation, definitions: [], phonetic: '', engine: 'online-youdao' };
}

async function fetchMyMemoryFree(text, sl, tl) {
  const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${sl}|${tl}`;
  const res = await fetchWithTimeout(mmUrl, {}, 3500);
  if (!res.ok) throw new Error(`MyMemory HTTP ${res.status}`);
  const data = await res.json();
  const translation = data?.responseData?.translatedText || '';
  if (!translation) throw new Error('MyMemory empty');
  return { translation, definitions: [], phonetic: '', engine: 'online-mymemory' };
}

async function translateWithFreeOnline(text, itemType) {
  const isZh = isMostlyChinese(text);
  const sl = isZh ? 'zh-CN' : 'en';
  const tl = isZh ? 'en' : 'zh-CN';

  // Race China-direct (Youdao) and Global (Google) in parallel -> instant with or without VPN!
  let primary;
  try {
    primary = await Promise.any([
      fetchYoudaoFree(text, isZh, itemType),
      fetchGoogleFree(text, sl, tl)
    ]);
  } catch {
    primary = await fetchMyMemoryFree(text, sl, tl);
  }

  let phonetic = primary.phonetic || '';
  const definitions = [...(primary.definitions || [])];
  const examples = [];

  // Enrich English words with local dictionary phonetics & examples instantly
  if (!isZh && itemType === 'word') {
    const localHit = lookupOfflineDict(text);
    if (localHit) {
      if (!phonetic && localHit.phonetic) phonetic = localHit.phonetic;
      if (localHit.example) examples.push({ en: localHit.example, zh: '' });
    }
  }

  return {
    phonetic,
    translation: primary.translation,
    definitions,
    examples,
    engine: primary.engine,
    mode_used: 'online'
  };
}

/**
 * Offline Engine 1: Local Ollama (100% offline LLM if running on localhost)
 */
async function translateWithOllama(text, itemType, settings) {
  const ollamaUrl = (settings.ollama_url || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const model = settings.ollama_model || 'qwen2.5:7b';

  // Fast probe (2000ms) direct to localhost (bypasses system HTTP_PROXY)
  const tagsData = await localHttpJson(`${ollamaUrl}/api/tags`, 'GET', null, 2000);
  const models = tagsData?.models || [];
  if (models.length === 0) return null;

  const chosenModel = models.some(m => m.name === model) ? model : models[0].name;
  const isZh = isMostlyChinese(text);
  const prompt = `请把下面文本做${isZh ? '中译英' : '英译中'}，只返回 JSON：{"phonetic":"","translation":"中文或英文翻译","definitions":["要点释义"],"examples":[{"en":"","zh":""}]}\n文本：${text}`;

  const data = await localHttpJson(
    `${ollamaUrl}/api/generate`,
    'POST',
    { model: chosenModel, prompt, stream: false, format: 'json' },
    45000
  );
  const parsed = extractJson(data?.response || '');
  if (!parsed?.translation) return null;

  return {
    phonetic: parsed.phonetic || '',
    translation: parsed.translation,
    definitions: Array.isArray(parsed.definitions) ? parsed.definitions.slice(0, 5) : [],
    examples: Array.isArray(parsed.examples) ? parsed.examples.slice(0, 2) : [],
    engine: `offline-ollama (${chosenModel})`,
    mode_used: 'offline'
  };
}

/**
 * Offline Engine 2: Built-in SQLite Offline Dictionary (100% offline, instant)
 */
function translateWithOfflineDict(text, itemType) {
  if (itemType === 'word') {
    const hit = lookupOfflineDict(text);
    if (hit) {
      return {
        phonetic: hit.phonetic || '',
        translation: hit.translation,
        definitions: hit.translation.split(/[；;]/).map(s => s.trim()).filter(Boolean),
        examples: hit.example ? [{ en: hit.example, zh: '' }] : [],
        engine: 'offline-dict',
        mode_used: 'offline'
      };
    }
    return {
      phonetic: '',
      translation: '【离线模式】本地词典暂未收录该词（可在设置页导入完整 ECDICT 离线词库，或启动本地 Ollama）。',
      definitions: [],
      examples: [],
      engine: 'offline-dict-miss',
      mode_used: 'offline'
    };
  }

  // Sentence offline fallback: word-by-word glossary breakdown
  const tokens = Array.from(new Set(text.match(/[A-Za-z][A-Za-z'-]{2,}/g) || []));
  const breakdown = [];
  for (const token of tokens) {
    const hit = lookupOfflineDict(token);
    if (hit) {
      breakdown.push(`${token}${hit.phonetic ? ' ' + hit.phonetic : ''}：${hit.translation}`);
    }
  }

  return {
    phonetic: '',
    translation: breakdown.length > 0
      ? '【离线模式 · 关键词拆解】当前处于纯离线状态，已从本地词典提取句中核心词义（如需离线整句精翻，可开启本地 Ollama）：'
      : '【离线模式】当前无网络连接且未检测到本地 Ollama 服务，无法进行整句翻译；建议导入完整 ECDICT 词库或开启 Ollama。',
    definitions: breakdown.slice(0, 10),
    examples: [],
    engine: 'offline-dict-breakdown',
    mode_used: 'offline'
  };
}

function extractJson(str) {
  if (!str) return null;
  const cleaned = str.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try { return JSON.parse(match[0]); } catch {}
    }
    return null;
  }
}

/**
 * Main Dual-Mode Translation Entrypoint
 */
export async function translateText(rawText, options = {}) {
  const text = String(rawText || '').trim();
  if (!text) throw new Error('请输入或选中要翻译的文本');

  const settings = getSettings();
  const mode = options.mode || settings.mode || 'auto'; // 'auto' | 'online' | 'offline'
  const itemType = detectItemType(text);

  let result = null;
  let fallbackReason = '';

  // Route 1: Online Mode (Auto or Online)
  if (mode !== 'offline') {
    try {
      result = await translateWithLLM(text, itemType, settings);
    } catch (err) {
      fallbackReason = `AI 接口不可用(${err.message})`;
    }

    if (!result) {
      try {
        result = await translateWithFreeOnline(text, itemType);
      } catch (err) {
        fallbackReason = fallbackReason
          ? `${fallbackReason}；在线翻译不可用(${err.message})`
          : `网络不可用(${err.message})`;
      }
    }
  }

  // Route 2: 100% Offline Fallback (when offline mode selected or online failed)
  if (!result) {
    try {
      result = await translateWithOllama(text, itemType, settings);
    } catch {
      // Ollama not running; fall through to local SQLite dictionary
    }
    if (!result) {
      result = translateWithOfflineDict(text, itemType);
    }
    if (fallbackReason && mode === 'auto') {
      result.fallback_reason = fallbackReason;
    }
  }

  // Merge phonetic from local dictionary if missing
  if (!result.phonetic && itemType === 'word') {
    const localHit = lookupOfflineDict(text);
    if (localHit?.phonetic) result.phonetic = localHit.phonetic;
  }

  // Check if already saved in vocab book
  const saved = findVocabByText(text);

  return {
    text,
    item_type: itemType,
    phonetic: result.phonetic || '',
    translation: result.translation || '',
    definitions: result.definitions || [],
    examples: result.examples || [],
    engine: result.engine,
    mode_used: result.mode_used,
    fallback_reason: result.fallback_reason || '',
    saved_item: saved ? { id: saved.id, status: saved.status, review_count: saved.review_count } : null
  };
}
