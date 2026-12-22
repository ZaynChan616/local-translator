<div align="center">

# 🌐 Local Translator

**A zero-dependency, local-first translator & SM-2 vocabulary trainer with resilient Online / VPN-Free / 100% Offline fallback**

**English** · [简体中文](./README_CN.md) · [Quick Start](#-3-step-quick-start) · [Architecture](#-architecture--design-decisions)

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.5%20(native%20sqlite)-339933?logo=node.js&logoColor=white)
![Zero Dependencies](https://img.shields.io/badge/npm%20dependencies-0-blue)
![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?logo=windows&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green)

</div>

---

## 👋 About This Project

> **Hi there!** I am a non-CS beginner learning AI-assisted development from scratch.  
> This utility is my first local-first full-stack project built with AI to solve my own daily English reading, vocabulary building, and spaced-repetition review workflow.
>
> The code and architecture are still a work in progress — **feedback, code reviews, Issues, and PRs from experienced developers are warmly welcome!** Any advice on engineering best practices, code quality, or UX polish would mean a lot to me. 🙏

---

## ✨ Key Features

1. **Dual-End Trigger (Browser Native Context Menu + Windows Global Hotkey)**
   - **Chrome / Edge Extension (Manifest V3)**: Select any text on a webpage → right-click → **「🌐 翻译选中文本」** to open a Shadow DOM floating card right next to your selection (phonetics, US/UK pronunciation, definitions, examples, one-click save). Includes an optional mini hover icon.
   - **Windows System Tray Companion**: Select text in any desktop app (WeChat, PDF, Word, VS Code, etc.) and press **`Ctrl + Alt + T`** to open a compact translation popup (preserves your clipboard automatically).
   - **🎮 Game Mode (Do Not Disturb)**: Intentionally avoids common gaming hotkeys (e.g., DOTA2 `Alt+Q/W/E/A/S/D`), with a one-click pause/resume toggle in the system tray.

2. **3-Tier Network Resilience (Global Online / China-Direct / 100% Offline)**
   | Network State | Translation Engine | Pronunciation (TTS) | Vocab Book & Reminders |
   | :--- | :--- | :--- | :--- |
   | **Global Online** | Parallel race: Youdao + Google (or DeepSeek / Gemini / OpenAI API) | Natural US/UK MP3 (auto-cached locally) | 100% Local |
   | **China-Direct (No VPN)** | **Youdao instant direct** (or DeepSeek API) | **Youdao direct US/UK** (auto-cached) | 100% Local |
   | **100% Offline** | Local **Ollama** → Built-in SQLite dictionary (supports 770k-word ECDICT CSV import) | Local audio cache → Windows SAPI5 → Web Speech API | 100% Local |

3. **Local Vocabulary Book + SM-2 Spaced Repetition + Native Reminders**
   - Powered by Node.js built-in `node:sqlite` — all data stays 100% local in `data/vocab.db`. Supports search, filtering, custom notes/tags, and **CSV / Anki TSV / JSON** export.
   - Built-in Anki-compatible **SM-2 spaced repetition algorithm** with keyboard-driven flashcard review (`Space` to flip, `R` to replay audio, `1/2/3/4` to rate).
   - Background scheduler sends native **Windows Toast notifications** when items are due (supports fixed intervals, daily schedules, and quiet hours).

---

## 🧭 Architecture & Design Decisions

```mermaid
flowchart LR
  A["Chrome / Edge Extension<br/>(Context Menu + Hover Icon)"] -->|"Background Worker Proxy<br/>(Bypasses HTTPS Mixed Content)"| S["Local Node.js Server<br/>127.0.0.1:38420 (0 npm deps)"]
  B["Windows Tray Helper<br/>(Ctrl+Alt+T + Game Mode)"] -->|"Compact Popup"| S
  S --> DB[("Local SQLite DB<br/>Vocab / SM-2 / Offline Dict")]
  S --> T["Dual-Mode Translator<br/>Online Race / LLM / Ollama / Offline Dict"]
  S --> V["3-Layer TTS Engine<br/>Local Cache / Online TTS / SAPI5"]
  S --> R["Windows Toast Scheduler<br/>Periodic Review Reminders"]
```

- **Why not inject into Windows global right-click menus?** Desktop apps render their own context menus; DLL injection is fragile and often flagged by antivirus/anti-cheat software. Pairing a native browser extension with a Windows global hotkey is far safer and cleaner.
- **Why zero npm dependencies?** Leveraging Node.js 22.5+ built-in `node:sqlite` and native `fetch` / `http` avoids native C++ build toolchains and makes local setup instant.
- **Why proxy extension requests through `background.js`?** Prevents browsers from blocking `http://127.0.0.1` calls on HTTPS web pages due to Mixed Content policies.

---

## 🚀 3-Step Quick Start

### Prerequisites
- Windows 10 / 11
- [Node.js](https://nodejs.org/) `>= 22.5.0` (built-in `node:sqlite`, no `npm install` needed)

### Step 1: Clone & Start Local Server
```bash
git clone https://github.com/ZaynChan616/local-translator.git
cd local-translator
```
Double-click **`start.bat`** (use `stop.bat` to stop). The dashboard opens at `http://127.0.0.1:38420` and the system tray companion starts automatically.

### Step 2: Load the Browser Extension (Chrome / Edge)
1. Double-click **`setup-extension.bat`** (copies the `extension/` path to clipboard and opens the extensions page), or manually open `chrome://extensions/` / `edge://extensions/`.
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select the `extension` folder inside this repo.

### Step 3 (Optional): Power-Ups
Open `http://127.0.0.1:38420/?view=settings`:
- **LLM Context Translation**: Add your DeepSeek / Gemini / OpenAI-compatible API key (stored locally in SQLite only).
- **Full Offline Dictionary**: Download the open-source [ECDICT](https://github.com/skywind3000/ECDICT) `ecdict.csv` and import it with one click.
- **Desktop Launcher Icon**: Run `desktop-helper/create-shortcut-and-launch.ps1` to create a desktop shortcut.

---

## 🧪 Smoke Tests

```bash
node test/smoke.test.js
```

---

## 🗺️ Roadmap
- [ ] Customizable global hotkey settings in UI
- [ ] AI sentence-making practice based on saved vocabulary
- [ ] Single-file installer for non-technical users
- [ ] Feedback & suggestions via GitHub Issues are always welcome!

---

## 📄 License

[MIT](./LICENSE) © 2026 Zayn Chan
