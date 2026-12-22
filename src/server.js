import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deleteVocabItem,
  getDueReviewItems,
  getSettings,
  getStats,
  importEcdictCsv,
  listVocab,
  saveVocabItem,
  submitReview,
  updateSettings,
  updateVocabItem
} from './db.js';
import { sendWindowsNotification, startReminderScheduler } from './reminder.js';
import { translateText } from './translator.js';
import { synthesizeSpeech } from './tts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
export const PORT = Number(process.env.PORT || 38420);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, status, data) {
  setCorsHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function csvEscape(val) {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function handleRequest(req, res) {
    try {
      setCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
      const pathname = url.pathname;

      // Health check
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, stats: getStats(), time: Date.now() });
      }

      // Translate
      if (req.method === 'POST' && pathname === '/api/translate') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const result = await translateText(body.text, { mode: body.mode });
        return sendJson(res, 200, result);
      }

      // TTS Audio
      if (req.method === 'GET' && pathname === '/api/tts') {
        const text = url.searchParams.get('text') || '';
        const accent = url.searchParams.get('accent') || undefined;
        try {
          const audio = await synthesizeSpeech(text, accent);
          res.writeHead(200, {
            'Content-Type': audio.contentType,
            'Content-Length': audio.buffer.length,
            'X-TTS-Source': audio.source,
            'Cache-Control': 'public, max-age=86400'
          });
          res.end(audio.buffer);
        } catch (err) {
          return sendJson(res, 503, { error: err.message || 'TTS unavailable' });
        }
        return;
      }

      // Vocab List
      if (req.method === 'GET' && pathname === '/api/vocab') {
        const items = listVocab({
          q: url.searchParams.get('q') || '',
          type: url.searchParams.get('type') || 'all',
          status: url.searchParams.get('status') || 'all',
          tag: url.searchParams.get('tag') || '',
          sort: url.searchParams.get('sort') || 'newest',
          limit: url.searchParams.get('limit') || 300
        });
        return sendJson(res, 200, { items });
      }

      // Vocab Export (CSV / JSON / Anki TSV)
      if (req.method === 'GET' && pathname === '/api/vocab/export') {
        const format = url.searchParams.get('format') || 'csv';
        const items = listVocab({ limit: 5000 });
        if (format === 'json') {
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="vocab-export.json"'
          });
          res.end(JSON.stringify(items, null, 2));
          return;
        }
        if (format === 'anki') {
          const lines = items.map(it => {
            const front = `${it.text}${it.phonetic ? ' ' + it.phonetic : ''}`.replace(/\t/g, ' ');
            const back = `${it.translation}${it.notes ? '<br><i>' + it.notes + '</i>' : ''}`.replace(/\t/g, ' ');
            const tags = (it.tags || '').replace(/,/g, ' ');
            return `${front}\t${back}\t${tags}`;
          });
          res.writeHead(200, {
            'Content-Type': 'text/tab-separated-values; charset=utf-8',
            'Content-Disposition': 'attachment; filename="vocab-anki.tsv"'
          });
          res.end(lines.join('\n'));
          return;
        }
        const header = 'text,type,phonetic,translation,notes,tags,status,review_count,created_at';
        const rows = items.map(it =>
          [
            it.text,
            it.item_type,
            it.phonetic,
            it.translation,
            it.notes,
            it.tags,
            it.status,
            it.review_count,
            new Date(it.created_at).toISOString()
          ].map(csvEscape).join(',')
        );
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="vocab-export.csv"'
        });
        res.end('\uFEFF' + [header, ...rows].join('\n'));
        return;
      }

      // Vocab Create / Upsert
      if (req.method === 'POST' && pathname === '/api/vocab') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const result = saveVocabItem(body);
        return sendJson(res, 200, result);
      }

      // Vocab Update / Delete
      const vocabIdMatch = /^\/api\/vocab\/(\d+)$/.exec(pathname);
      if (vocabIdMatch) {
        const id = Number(vocabIdMatch[1]);
        if (req.method === 'PATCH') {
          const body = JSON.parse((await readBody(req)) || '{}');
          const updated = updateVocabItem(id, body);
          if (!updated) return sendJson(res, 404, { error: 'Not found' });
          return sendJson(res, 200, { item: updated });
        }
        if (req.method === 'DELETE') {
          const deleted = deleteVocabItem(id);
          return sendJson(res, 200, { deleted });
        }
      }

      // Review Due Queue
      if (req.method === 'GET' && pathname === '/api/review/due') {
        const limit = Number(url.searchParams.get('limit') || 30);
        const items = getDueReviewItems({ includeNew: true, limit });
        return sendJson(res, 200, { items, stats: getStats() });
      }

      // Submit Review Rating
      const reviewMatch = /^\/api\/review\/(\d+)$/.exec(pathname);
      if (req.method === 'POST' && reviewMatch) {
        const id = Number(reviewMatch[1]);
        const body = JSON.parse((await readBody(req)) || '{}');
        const result = submitReview(id, body.rating);
        return sendJson(res, 200, { ...result, stats: getStats() });
      }

      // Stats
      if (req.method === 'GET' && pathname === '/api/stats') {
        return sendJson(res, 200, getStats());
      }

      // Settings
      if (req.method === 'GET' && pathname === '/api/settings') {
        return sendJson(res, 200, getSettings());
      }
      if (req.method === 'PUT' && pathname === '/api/settings') {
        const body = JSON.parse((await readBody(req)) || '{}');
        return sendJson(res, 200, updateSettings(body));
      }

      // Import Offline ECDICT CSV
      if (req.method === 'POST' && pathname === '/api/dict/import') {
        const csvText = await readBody(req, 60 * 1024 * 1024);
        const result = importEcdictCsv(csvText);
        return sendJson(res, 200, result);
      }

      // Trigger Test Notification
      if (req.method === 'POST' && pathname === '/api/reminder/test') {
        const stats = getStats();
        const r = await sendWindowsNotification({
          title: '📚 本地翻译词本 · 提醒测试成功',
          body: `当前共有 ${stats.due} 条待复习（词库总计 ${stats.total} 条）。点击即可打开复习闪卡。`,
          url: `http://127.0.0.1:${PORT}/?view=review`
        });
        return sendJson(res, 200, r);
      }

      // Serve static frontend files
      const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const fullPath = path.resolve(PUBLIC_DIR, safeRel);
      if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        return sendJson(res, 404, { error: 'Not found' });
      }

      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    } catch (err) {
      console.error('[Server Error]', err);
      sendJson(res, 500, { error: err.message || 'Internal Server Error' });
    }
}

export function createAppServer() {
  return http.createServer(handleRequest);
}

// Start server if invoked directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const server = createAppServer();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`[Local Translator] Running at http://127.0.0.1:${PORT}`);
    startReminderScheduler(PORT);
  });
}
