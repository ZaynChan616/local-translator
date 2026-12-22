import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { AUDIO_CACHE_DIR, getSettings } from './db.js';

const execFileAsync = promisify(execFile);

function isMostlyChinese(text) {
  const zh = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const en = (text.match(/[A-Za-z]/g) || []).length;
  return zh > en;
}

function splitForTts(text, maxLen = 180) {
  if (text.length <= maxLen) return [text];
  const chunks = [];
  let remaining = text.trim();
  while (remaining.length > maxLen) {
    let splitAt = remaining.lastIndexOf('. ', maxLen);
    if (splitAt < 40) splitAt = remaining.lastIndexOf(', ', maxLen);
    if (splitAt < 40) splitAt = remaining.lastIndexOf(' ', maxLen);
    if (splitAt < 40) splitAt = maxLen;
    chunks.push(remaining.slice(0, splitAt + 1).trim());
    remaining = remaining.slice(splitAt + 1).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

async function fetchYoudaoTtsMp3(text, accent = 'us') {
  // China-direct natural pronunciation (type=2 US, type=1 UK), works without VPN
  const type = accent === 'uk' ? 1 : 2;
  const chunks = splitForTts(text, 160).slice(0, 6);
  const buffers = [];

  for (const chunk of chunks) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(chunk)}&type=${type}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`Youdao TTS HTTP ${res.status}`);
      const arr = await res.arrayBuffer();
      const buf = Buffer.from(arr);
      if (buf.length < 200) throw new Error('Youdao TTS empty');
      buffers.push(buf);
    } finally {
      clearTimeout(timer);
    }
  }
  return Buffer.concat(buffers);
}

async function fetchGoogleTtsMp3(text, accent = 'us') {
  const lang = isMostlyChinese(text) ? 'zh-CN' : (accent === 'uk' ? 'en-GB' : 'en-US');
  const chunks = splitForTts(text, 180).slice(0, 6);
  const buffers = [];

  for (const chunk of chunks) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(chunk)}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
      const arr = await res.arrayBuffer();
      const buf = Buffer.from(arr);
      if (buf.length < 200) throw new Error('Google TTS empty');
      buffers.push(buf);
    } finally {
      clearTimeout(timer);
    }
  }
  return Buffer.concat(buffers);
}

async function fetchOnlineTtsMp3(text, accent = 'us') {
  // Race China-direct Youdao TTS and Google TTS in parallel
  return Promise.any([
    fetchYoudaoTtsMp3(text, accent),
    fetchGoogleTtsMp3(text, accent)
  ]);
}

/**
 * 100% Offline Windows Native SAPI5 TTS (System.Speech.Synthesis)
 * Uses -EncodedCommand (UTF-16LE Base64) to safely handle Chinese paths & special characters.
 */
async function generateOfflineWindowsWav(text, outWavPath) {
  const safeText = text.replace(/'/g, "''").slice(0, 600);
  const safePath = outWavPath.replace(/'/g, "''");
  const psScript = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Speech
    $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
    $voices = $synth.GetInstalledVoices()
    if ($voices.Count -eq 0) {
      $synth.Dispose()
      throw 'NO_SAPI_VOICE'
    }
    $synth.SetOutputToWaveFile('${safePath}')
    $synth.Speak('${safeText}')
    $synth.Dispose()
  `;
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      timeout: 12000,
      windowsHide: true
    });
  } catch {
    throw new Error('NO_SAPI_VOICE');
  }
  if (!fs.existsSync(outWavPath)) throw new Error('NO_SAPI_VOICE');
  return fs.readFileSync(outWavPath);
}

/**
 * Dual-mode TTS with permanent local audio cache:
 * 1. Check local cache first (instant, works offline even for previously fetched online audio)
 * 2. Online mode: fetch natural Google TTS MP3 and cache it
 * 3. Offline fallback: Windows native SAPI5 WAV synthesis
 */
export async function synthesizeSpeech(rawText, accentOverride) {
  const text = String(rawText || '').trim();
  if (!text) throw new Error('Text is required for TTS');

  const settings = getSettings();
  const accent = accentOverride || settings.tts_accent || 'us';
  const mode = settings.mode || 'auto';
  const hash = crypto.createHash('sha256').update(`${accent}:${text.toLowerCase()}`).digest('hex').slice(0, 24);

  const mp3Path = path.join(AUDIO_CACHE_DIR, `${hash}.mp3`);
  const wavPath = path.join(AUDIO_CACHE_DIR, `${hash}.wav`);

  // 1. Cached MP3 (highest priority)
  if (fs.existsSync(mp3Path)) {
    return {
      buffer: fs.readFileSync(mp3Path),
      contentType: 'audio/mpeg',
      source: 'cache-mp3'
    };
  }

  // 2. Online TTS (when not forced offline)
  if (mode !== 'offline') {
    try {
      const mp3Buf = await fetchOnlineTtsMp3(text, accent);
      if (mp3Buf.length > 200) {
        fs.writeFileSync(mp3Path, mp3Buf);
        return {
          buffer: mp3Buf,
          contentType: 'audio/mpeg',
          source: 'online-tts'
        };
      }
    } catch {
      // Automatically fall back to offline Windows SAPI5 TTS
    }
  }

  // 3. Cached WAV or fresh Windows native offline SAPI5 TTS
  if (fs.existsSync(wavPath)) {
    return {
      buffer: fs.readFileSync(wavPath),
      contentType: 'audio/wav',
      source: 'cache-wav'
    };
  }

  const wavBuf = await generateOfflineWindowsWav(text, wavPath);
  return {
    buffer: wavBuf,
    contentType: 'audio/wav',
    source: 'offline-windows-sapi'
  };
}
