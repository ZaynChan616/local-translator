import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { CORE_OFFLINE_DICT } from './seed-dict.js';
import { calculateSM2, getRatingPreviews } from './sm2.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, '..', 'data');
export const AUDIO_CACHE_DIR = path.join(DATA_DIR, 'audio_cache');
const DB_PATH = path.join(DATA_DIR, 'vocab.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(AUDIO_CACHE_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

// Enable WAL mode for smooth concurrent reads/writes
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS vocab (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    normalized_text TEXT NOT NULL UNIQUE,
    item_type TEXT NOT NULL DEFAULT 'word', -- 'word' | 'sentence'
    phonetic TEXT DEFAULT '',
    translation TEXT NOT NULL DEFAULT '',
    definitions_json TEXT DEFAULT '[]',
    examples_json TEXT DEFAULT '[]',
    notes TEXT DEFAULT '',
    tags TEXT DEFAULT '',
    source_url TEXT DEFAULT '',
    source_title TEXT DEFAULT '',
    engine TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new', -- 'new' | 'learning' | 'mastered'
    repetitions INTEGER NOT NULL DEFAULT 0,
    interval_days REAL NOT NULL DEFAULT 0,
    ease_factor REAL NOT NULL DEFAULT 2.5,
    next_review_at INTEGER NOT NULL,
    last_reviewed_at INTEGER DEFAULT NULL,
    review_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS review_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vocab_id INTEGER NOT NULL,
    rating INTEGER NOT NULL, -- 1=Again, 2=Hard, 3=Good, 4=Easy
    reviewed_at INTEGER NOT NULL,
    FOREIGN KEY (vocab_id) REFERENCES vocab(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS offline_dict (
    word TEXT PRIMARY KEY,
    phonetic TEXT DEFAULT '',
    translation TEXT NOT NULL,
    example TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_vocab_next_review ON vocab(next_review_at);
  CREATE INDEX IF NOT EXISTS idx_vocab_type ON vocab(item_type);
  CREATE INDEX IF NOT EXISTS idx_vocab_status ON vocab(status);
`);

const DEFAULT_SETTINGS = {
  mode: 'auto', // 'auto' | 'online' | 'offline'
  ai_provider: 'none', // 'none' | 'openai_compatible' | 'gemini'
  ai_api_base: 'https://api.deepseek.com/v1',
  ai_api_key: '',
  ai_model: 'deepseek-chat',
  ollama_url: 'http://127.0.0.1:11434',
  ollama_model: 'qwen2.5:14b',
  tts_accent: 'us', // 'us' | 'uk'
  reminder_enabled: 'true',
  reminder_interval_minutes: '120',
  reminder_schedule_times: '09:30,14:30,21:00',
  quiet_hours_start: '23:00',
  quiet_hours_end: '08:00',
  last_reminder_at: '0'
};

// Seed default settings
const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
  insertSetting.run(k, String(v));
}

// Seed core offline dictionary if empty
const dictCount = db.prepare('SELECT COUNT(*) AS c FROM offline_dict').get().c;
if (dictCount === 0) {
  const stmt = db.prepare('INSERT OR IGNORE INTO offline_dict (word, phonetic, translation, example) VALUES (?, ?, ?, ?)');
  db.exec('BEGIN');
  try {
    for (const [w, p, t, e] of CORE_OFFLINE_DICT) {
      stmt.run(w.toLowerCase(), p, t, e);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function normalizeText(text) {
  return String(text || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function detectItemType(text) {
  const cleaned = String(text || '').trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= 2 && cleaned.length <= 36 && !/[.!?。！？,，;；]/.test(cleaned)) {
    return 'word';
  }
  return 'sentence';
}

export function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return map;
}

export function updateSettings(patch) {
  const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  db.exec('BEGIN');
  try {
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined && v !== null) {
        upsert.run(k, String(v));
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getSettings();
}

export function lookupOfflineDict(word) {
  const key = normalizeText(word).replace(/^[^a-z]+|[^a-z-]+$/g, '');
  if (!key) return null;

  const exact = db.prepare('SELECT * FROM offline_dict WHERE word = ?').get(key);
  if (exact) return exact;

  // Simple English inflection lemmatization fallback
  const candidates = [];
  if (key.endsWith('ies') && key.length > 4) candidates.push(key.slice(0, -3) + 'y');
  if (key.endsWith('es') && key.length > 3) candidates.push(key.slice(0, -2));
  if (key.endsWith('s') && key.length > 3) candidates.push(key.slice(0, -1));
  if (key.endsWith('ied') && key.length > 4) candidates.push(key.slice(0, -3) + 'y');
  if (key.endsWith('ed') && key.length > 3) {
    candidates.push(key.slice(0, -2));
    candidates.push(key.slice(0, -1));
  }
  if (key.endsWith('ing') && key.length > 4) {
    candidates.push(key.slice(0, -3));
    candidates.push(key.slice(0, -3) + 'e');
  }

  for (const c of candidates) {
    const found = db.prepare('SELECT * FROM offline_dict WHERE word = ?').get(c);
    if (found) return found;
  }
  return null;
}

export function getOfflineDictCount() {
  return db.prepare('SELECT COUNT(*) AS c FROM offline_dict').get().c;
}

/**
 * Import standard ECDICT CSV format (word,phonetic,definition,translation,...)
 */
export function importEcdictCsv(csvContent) {
  const lines = csvContent.split(/\r?\n/);
  const stmt = db.prepare(
    'INSERT INTO offline_dict (word, phonetic, translation, example) VALUES (?, ?, ?, ?) ON CONFLICT(word) DO UPDATE SET phonetic = COALESCE(NULLIF(excluded.phonetic, ""), offline_dict.phonetic), translation = excluded.translation'
  );
  let imported = 0;
  db.exec('BEGIN');
  try {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (i === 0 && line.toLowerCase().startsWith('word,')) continue;
      const cols = parseCsvRow(line);
      const word = (cols[0] || '').trim().toLowerCase();
      const phonetic = (cols[1] || '').trim();
      const translation = (cols[3] || cols[2] || '').replace(/\\n/g, '；').trim();
      if (!word || !translation) continue;
      stmt.run(word, phonetic ? `/${phonetic.replace(/^\/|\/$/g, '')}/` : '', translation, '');
      imported++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { imported, total: getOfflineDictCount() };
}

function parseCsvRow(line) {
  const result = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur);
  return result;
}

function hydrateVocabRow(row) {
  if (!row) return null;
  let definitions = [];
  let examples = [];
  try { definitions = JSON.parse(row.definitions_json || '[]'); } catch {}
  try { examples = JSON.parse(row.examples_json || '[]'); } catch {}
  return {
    ...row,
    definitions,
    examples,
    tags_list: row.tags ? row.tags.split(',').map(s => s.trim()).filter(Boolean) : []
  };
}

export function findVocabByText(text) {
  const norm = normalizeText(text);
  const row = db.prepare('SELECT * FROM vocab WHERE normalized_text = ?').get(norm);
  return hydrateVocabRow(row);
}

export function saveVocabItem(payload) {
  const now = Date.now();
  const text = String(payload.text || '').trim();
  if (!text) throw new Error('text is required');
  const norm = normalizeText(text);
  const itemType = payload.item_type || detectItemType(text);
  const definitionsJson = JSON.stringify(payload.definitions || []);
  const examplesJson = JSON.stringify(payload.examples || []);
  const tags = Array.isArray(payload.tags) ? payload.tags.join(',') : String(payload.tags || '');

  const existing = db.prepare('SELECT * FROM vocab WHERE normalized_text = ?').get(norm);
  if (existing) {
    db.prepare(`
      UPDATE vocab
      SET phonetic = COALESCE(NULLIF(?, ''), phonetic),
          translation = COALESCE(NULLIF(?, ''), translation),
          definitions_json = CASE WHEN ? != '[]' THEN ? ELSE definitions_json END,
          examples_json = CASE WHEN ? != '[]' THEN ? ELSE examples_json END,
          notes = COALESCE(?, notes),
          tags = COALESCE(NULLIF(?, ''), tags),
          source_url = COALESCE(NULLIF(?, ''), source_url),
          source_title = COALESCE(NULLIF(?, ''), source_title),
          engine = COALESCE(NULLIF(?, ''), engine),
          updated_at = ?
      WHERE id = ?
    `).run(
      payload.phonetic || '',
      payload.translation || '',
      definitionsJson, definitionsJson,
      examplesJson, examplesJson,
      payload.notes !== undefined ? String(payload.notes) : existing.notes,
      tags,
      payload.source_url || '',
      payload.source_title || '',
      payload.engine || '',
      now,
      existing.id
    );
    return { item: hydrateVocabRow(db.prepare('SELECT * FROM vocab WHERE id = ?').get(existing.id)), existed: true };
  }

  // New item is immediately reviewable after 10 minutes (or right away on first review session)
  const firstReviewAt = now + 5 * 60 * 1000;
  const info = db.prepare(`
    INSERT INTO vocab (
      text, normalized_text, item_type, phonetic, translation,
      definitions_json, examples_json, notes, tags, source_url, source_title,
      engine, status, repetitions, interval_days, ease_factor,
      next_review_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', 0, 0, 2.5, ?, ?, ?)
  `).run(
    text, norm, itemType,
    payload.phonetic || '',
    payload.translation || '',
    definitionsJson, examplesJson,
    payload.notes || '',
    tags,
    payload.source_url || '',
    payload.source_title || '',
    payload.engine || '',
    firstReviewAt, now, now
  );

  return {
    item: hydrateVocabRow(db.prepare('SELECT * FROM vocab WHERE id = ?').get(info.lastInsertRowid)),
    existed: false
  };
}

export function listVocab({ q = '', type = 'all', status = 'all', tag = '', sort = 'newest', limit = 200 } = {}) {
  const where = [];
  const params = [];

  if (q.trim()) {
    where.push('(text LIKE ? OR translation LIKE ? OR notes LIKE ? OR tags LIKE ?)');
    const like = `%${q.trim()}%`;
    params.push(like, like, like, like);
  }
  if (type !== 'all') {
    where.push('item_type = ?');
    params.push(type);
  }
  if (status !== 'all') {
    where.push('status = ?');
    params.push(status);
  }
  if (tag.trim()) {
    where.push('tags LIKE ?');
    params.push(`%${tag.trim()}%`);
  }

  const orderMap = {
    newest: 'created_at DESC',
    oldest: 'created_at ASC',
    due: 'next_review_at ASC',
    alpha: 'normalized_text ASC'
  };
  const orderBy = orderMap[sort] || 'created_at DESC';
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM vocab ${whereSql} ORDER BY ${orderBy} LIMIT ?`).all(...params, Number(limit) || 200);
  return rows.map(hydrateVocabRow);
}

export function updateVocabItem(id, patch) {
  const existing = db.prepare('SELECT * FROM vocab WHERE id = ?').get(id);
  if (!existing) return null;
  const now = Date.now();
  db.prepare(`
    UPDATE vocab
    SET translation = ?, phonetic = ?, notes = ?, tags = ?, updated_at = ?
    WHERE id = ?
  `).run(
    patch.translation !== undefined ? String(patch.translation) : existing.translation,
    patch.phonetic !== undefined ? String(patch.phonetic) : existing.phonetic,
    patch.notes !== undefined ? String(patch.notes) : existing.notes,
    patch.tags !== undefined ? String(patch.tags) : existing.tags,
    now,
    id
  );
  return hydrateVocabRow(db.prepare('SELECT * FROM vocab WHERE id = ?').get(id));
}

export function deleteVocabItem(id) {
  const res = db.prepare('DELETE FROM vocab WHERE id = ?').run(id);
  return res.changes > 0;
}

export function getDueReviewItems({ includeNew = true, limit = 30 } = {}) {
  const now = Date.now();
  const sql = includeNew
    ? 'SELECT * FROM vocab WHERE next_review_at <= ? OR status = \'new\' ORDER BY next_review_at ASC LIMIT ?'
    : 'SELECT * FROM vocab WHERE next_review_at <= ? ORDER BY next_review_at ASC LIMIT ?';
  const rows = db.prepare(sql).all(now, Number(limit) || 30);
  return rows.map(r => {
    const item = hydrateVocabRow(r);
    return {
      ...item,
      rating_previews: getRatingPreviews(item, now)
    };
  });
}

export function submitReview(id, rating) {
  const card = db.prepare('SELECT * FROM vocab WHERE id = ?').get(id);
  if (!card) throw new Error('Vocab item not found');
  const now = Date.now();
  const next = calculateSM2(card, Number(rating), now);

  db.exec('BEGIN');
  try {
    db.prepare(`
      UPDATE vocab
      SET repetitions = ?,
          interval_days = ?,
          ease_factor = ?,
          next_review_at = ?,
          status = ?,
          last_reviewed_at = ?,
          review_count = review_count + 1,
          updated_at = ?
      WHERE id = ?
    `).run(
      next.repetitions,
      next.interval_days,
      next.ease_factor,
      next.next_review_at,
      next.status,
      now,
      now,
      id
    );
    db.prepare('INSERT INTO review_logs (vocab_id, rating, reviewed_at) VALUES (?, ?, ?)').run(id, Number(rating), now);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    item: hydrateVocabRow(db.prepare('SELECT * FROM vocab WHERE id = ?').get(id)),
    next
  };
}

export function getStats() {
  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const total = db.prepare('SELECT COUNT(*) AS c FROM vocab').get().c;
  const words = db.prepare("SELECT COUNT(*) AS c FROM vocab WHERE item_type = 'word'").get().c;
  const sentences = db.prepare("SELECT COUNT(*) AS c FROM vocab WHERE item_type = 'sentence'").get().c;
  const mastered = db.prepare("SELECT COUNT(*) AS c FROM vocab WHERE status = 'mastered'").get().c;
  const learning = db.prepare("SELECT COUNT(*) AS c FROM vocab WHERE status = 'learning'").get().c;
  const due = db.prepare("SELECT COUNT(*) AS c FROM vocab WHERE next_review_at <= ? OR status = 'new'").get(now).c;
  const reviewedToday = db.prepare('SELECT COUNT(*) AS c FROM review_logs WHERE reviewed_at >= ?').get(startOfToday.getTime()).c;
  const offlineDictWords = getOfflineDictCount();

  return {
    total,
    words,
    sentences,
    mastered,
    learning,
    due,
    reviewed_today: reviewedToday,
    offline_dict_words: offlineDictWords
  };
}
