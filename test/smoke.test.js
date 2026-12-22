import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleRequest } from '../src/server.js';

function req(urlPath, options = {}) {
  return new Promise((resolve, reject) => {
    const bodyStr = options.body || '';
    const r = Readable.from(bodyStr ? [Buffer.from(bodyStr, 'utf8')] : []);
    r.method = options.method || 'GET';
    r.url = urlPath;
    r.headers = { 'content-type': 'application/json', ...(options.headers || {}) };

    const headers = {};
    const chunks = [];
    let statusCode = 200;

    const res = {
      setHeader(k, v) { headers[k.toLowerCase()] = v; },
      writeHead(code, hdrs = {}) {
        statusCode = code;
        for (const [k, v] of Object.entries(hdrs)) headers[k.toLowerCase()] = v;
      },
      write(chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      },
      end(chunk) {
        if (chunk !== undefined) this.write(chunk);
        const buffer = Buffer.concat(chunks);
        const ct = String(headers['content-type'] || '');
        if (ct.includes('application/json')) {
          resolve({ status: statusCode, data: JSON.parse(buffer.toString('utf8')), headers });
        } else {
          resolve({ status: statusCode, buffer, headers });
        }
      },
      on() {},
      once() {},
      emit() {}
    };

    Promise.resolve(handleRequest(r, res)).catch(reject);
  });
}

// 1. Health & seed offline dictionary
const health = await req('/api/health');
assert.equal(health.status, 200);
assert.equal(health.data.ok, true);
assert.ok(health.data.stats.offline_dict_words >= 100, 'Offline dictionary should have core seed words');
console.log('✓ 1. Health & offline dictionary seed OK:', health.data.stats.offline_dict_words, 'words');

// 2. Offline word translation
const wordRes = await req('/api/translate', {
  method: 'POST',
  body: JSON.stringify({ text: 'acquisition', mode: 'offline' })
});
assert.equal(wordRes.status, 200);
assert.equal(wordRes.data.mode_used, 'offline');
assert.ok(wordRes.data.phonetic.includes('ækw'), 'Should return phonetic');
assert.ok(wordRes.data.translation.includes('用户获取'), 'Should return offline translation');
console.log('✓ 2. Offline word lookup OK:', wordRes.data.phonetic, wordRes.data.translation);

// 3. Offline sentence breakdown
const sentRes = await req('/api/translate', {
  method: 'POST',
  body: JSON.stringify({ text: 'We must prioritize sustainable retention and mitigate churn.', mode: 'offline' })
});
assert.equal(sentRes.status, 200);
assert.equal(sentRes.data.item_type, 'sentence');
assert.ok(sentRes.data.definitions.length >= 3, 'Should extract multiple offline vocabulary definitions');
console.log('✓ 3. Offline sentence breakdown OK:', sentRes.data.definitions.length, 'keywords matched');

// 4. Offline TTS (Windows SAPI5 WAV fallback; gracefully accepts sandbox NO_SAPI_VOICE)
await req('/api/settings', { method: 'PUT', body: JSON.stringify({ mode: 'offline' }) });
const ttsRes = await req('/api/tts?text=resilient&accent=us');
if (ttsRes.status === 200) {
  assert.ok(ttsRes.buffer.length > 1000, 'Should synthesize non-empty WAV audio');
  console.log('✓ 4. Offline Windows SAPI5 TTS OK:', ttsRes.headers['x-tts-source'], ttsRes.buffer.length, 'bytes');
} else {
  assert.ok(String(ttsRes.data?.error || '').includes('NO_SAPI_VOICE'), `Unexpected TTS error: ${ttsRes.data?.error}`);
  console.log('✓ 4. Offline TTS sandbox check OK (no SAPI voice in sandbox -> browser speechSynthesis fallback ready)');
}
await req('/api/settings', { method: 'PUT', body: JSON.stringify({ mode: 'auto' }) });

// 5. Save vocab -> List -> SM-2 Review -> Export -> Cleanup
const saveRes = await req('/api/vocab', {
  method: 'POST',
  body: JSON.stringify({
    text: 'resilient',
    phonetic: '/rɪˈzɪliənt/',
    translation: 'adj. 有韧性的，抗压的',
    tags: '商务,测试'
  })
});
assert.equal(saveRes.status, 200);
const id = saveRes.data.item.id;
assert.ok(id > 0);

const dueRes = await req('/api/review/due');
assert.ok(dueRes.data.items.some(i => i.id === id), 'Newly saved item should be in due queue');

const reviewRes = await req(`/api/review/${id}`, {
  method: 'POST',
  body: JSON.stringify({ rating: 3 })
});
assert.equal(reviewRes.status, 200);
assert.equal(reviewRes.data.item.repetitions, 1);
assert.equal(reviewRes.data.item.interval_days, 1);
console.log('✓ 5. Vocab CRUD & SM-2 review OK: next review in', reviewRes.data.next.preview_label);

const exportRes = await req('/api/vocab/export?format=anki');
assert.equal(exportRes.status, 200);
assert.ok(exportRes.buffer.toString('utf8').includes('resilient'));
console.log('✓ 6. Anki export OK');

// Clean up test record
await req(`/api/vocab/${id}`, { method: 'DELETE' });
console.log('ALL SMOKE TESTS PASSED!');
