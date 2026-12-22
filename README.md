<div align="center">

# 🌐 Local Translator · 本地双模划词翻译与记忆词本

**一个零第三方依赖、支持“有网/无 VPN/纯离线”三态自动降级的本地翻译 + SM-2 记忆复习工具**

[中文说明](#-中文说明) · [English](#-english) · [快速上手](#-3-步快速上手) · [架构设计](#-架构与设计思考)

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.5%20(native%20sqlite)-339933?logo=node.js&logoColor=white)
![Zero Dependencies](https://img.shields.io/badge/npm%20dependencies-0-blue)
![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?logo=windows&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green)

</div>

---

## 👋 写在前面 / About This Project

> 你好！我是一名非科班出身、正在从零系统学习 AI 编程与工作流搭建的初学者。  
> 这个小工具是我为了解决自己日常英语精进（浏览英文资料、顺手记词、定时复习）的真实痛点，与 AI 协作一步步从需求拆解、踩坑排雷到最终落地跑通的第一个本地全栈项目。
>
> 代码与架构一定还有不少稚嫩和不完善之处，**非常欢迎各位资深开发大佬下载体验、提 Issue 或 PR 拍砖指点！** 任何关于代码规范、架构演进、性能优化或交互细节的建议，对我都是极其宝贵的学习养分。🙏

---

## 📖 中文说明

### ✨ 核心功能

1. **双端无缝触发（浏览器原生右键 + Windows 全局软件）**
   - **Chrome / Edge 扩展（Manifest V3）**：选中任意网页文本 → 点击右键 → 选择 **「🌐 翻译选中文本」**，直接在选区旁弹出 Shadow DOM 悬浮卡片（音标、美/英音朗读、释义例句、一键收藏），也支持开关划词迷你「译」浮标。
   - **Windows 桌面托盘伴侣**：在微信、PDF、Word、VS Code 等任意桌面软件中选中文字后，按全局快捷键 **`Ctrl + Alt + T`** 即可弹出紧凑翻译小窗（自动无感恢复剪贴板）。
   - **🎮 游戏免打扰模式**：刻意避开常见游戏快捷键（如 DOTA2 的 `Alt+Q/W/E/A/S/D`），托盘右键可一键暂停/恢复全局热键。

2. **三态网络自动降级（开 VPN / 断 VPN 国内直连 / 100% 纯离线）**
   | 网络状态 | 翻译引擎 | 读音 (TTS) | 单词本 & 提醒 |
   | :--- | :--- | :--- | :--- |
   | **开 VPN 联网** | 有道 / Google 并发竞速（或 DeepSeek/Gemini API） | 有道 / Google 自然音（自动缓存本地） | 100% 本地可用 |
   | **断 VPN 国内直连** | **有道国内直连秒回**（或 DeepSeek API） | **有道国内直连美/英音**（自动缓存） | 100% 本地可用 |
   | **彻底断网纯离线** | 本机 **Ollama** → 内置 SQLite 离线词典（支持导入 77 万词 ECDICT） | 本地音频缓存 → Windows SAPI5 → 浏览器离线语音 | 100% 本地可用 |

3. **本地单词本 + SM-2 记忆曲线 + Windows 原生桌面提醒**
   - 基于 Node.js 原生内置 `node:sqlite`，所有数据 100% 存储在本地 `data/vocab.db`，支持搜索、筛选、自定义笔记与标签，一键导出 **CSV / Anki TSV / JSON**。
   - 内置 Anki 同款 **SM-2 间隔重复算法**，复习闪卡支持 `Space` 翻面、`R` 重听、`1/2/3/4` 极速评分。
   - 后台定时调度器自动推送 **Windows 原生 Toast 桌面通知**（支持固定间隔、每日固定时间点与免打扰时段）。

---

### 🧭 架构与设计思考

在和 AI 一起设计这个工具时，刻意做了几个贴近真实使用场景的工程取舍：

```mermaid
flowchart LR
  A["Chrome / Edge 扩展<br/>(右键菜单 + 划词浮标)"] -->|"Background 代理<br/>绕开 HTTPS 混合内容限制"| S["本地 Node.js 服务<br/>127.0.0.1:38420 (零 npm 依赖)"]
  B["Windows 托盘伴侣<br/>(Ctrl+Alt+T + 游戏免打扰)"] -->|"紧凑弹窗"| S
  S --> DB[("SQLite 本地库<br/>词本 / SM-2 / 离线词典")]
  S --> T["双模翻译引擎<br/>在线竞速 / LLM / Ollama / 离线词典"]
  S --> V["三层语音引擎<br/>音频缓存 / 在线 TTS / SAPI5"]
  S --> R["Windows Toast 调度器<br/>定时复习提醒"]
```

- **为什么不做 Windows 全局右键注入？** 桌面各软件右键菜单各自绘制，强行 DLL 注入既不稳定又容易触发杀软/游戏反作弊，因此采用「浏览器原生右键 + 桌面全局快捷键」的实用组合。
- **为什么零第三方 npm 依赖？** 直接利用 Node.js 22.5+ 内置的 `node:sqlite` 和原生 `fetch` / `http`，避免 C++ 原生模块编译报错，开箱即跑。
- **为什么扩展要通过 `background.js` 代理请求？** 避免在 HTTPS 网页中直接请求 `http://127.0.0.1` 被浏览器 Mixed Content 策略拦截。

---

### 🚀 3 步快速上手

#### 环境要求
- Windows 10 / 11
- [Node.js](https://nodejs.org/) `>= 22.5.0`（内置 `node:sqlite`，无需执行 `npm install`）

#### 第 1 步：克隆并启动本地服务
```bash
git clone https://github.com/ZaynChan616/local-translator.git
cd local-translator
```
双击根目录下的 **`start.bat`**（需要停止时双击 `stop.bat`），主工作台会自动在 `http://127.0.0.1:38420` 打开，同时右下角托盘助手自动启动。

#### 第 2 步：加载浏览器右键扩展（Chrome / Edge）
1. 双击 **`setup-extension.bat`**（自动复制 `extension` 目录路径并打开扩展管理页），或手动访问 `chrome://extensions/` / `edge://extensions/`；
2. 打开右上角 **「开发者模式」**；
3. 点击 **「加载已解压的扩展程序」** → 选择本项目的 `extension` 文件夹即可。

#### 第 3 步（可选）：个性增强
打开 `http://127.0.0.1:38420/?view=settings`：
- **AI 语境精翻**：填入 DeepSeek / Gemini / OpenAI 兼容 API Key（仅保存在本机 SQLite，绝不上传）；
- **完整离线词库**：下载开源 [ECDICT](https://github.com/skywind3000/ECDICT) 的 `ecdict.csv`，在设置页一键导入；
- **桌面快捷方式**：运行 `desktop-helper/create-shortcut-and-launch.ps1` 可在桌面生成独立启动图标。

---

### 🧪 本地测试
```bash
node test/smoke.test.js
```

---

### 🗺️ 后续学习与迭代计划（Roadmap）
- [ ] 支持更多自定义全局快捷键配置
- [ ] 划词收藏时支持自定义例句与 AI 语境造句练习
- [ ] 打包为单文件安装包，进一步降低非技术用户上手门槛
- [ ] 欢迎在 Issues 中提出你的想法或指正！

---

## 🌍 English

> **Hi there!** I'm a non-CS beginner learning AI-assisted development from scratch. This is my first local-first full-stack utility built with AI to solve my daily English reading, vocabulary building, and spaced-repetition review workflow.  
> Code and architecture are still a work in progress — **feedback, code reviews, Issues, and PRs from experienced developers are warmly welcome!**

### Highlights
- **Zero npm dependencies**: Built on Node.js (`>=22.5`) with native `node:sqlite`, vanilla HTML/CSS/JS, Chrome/Edge MV3 Extension, and native Windows PowerShell WinForms tray helper.
- **Dual trigger**: Native browser **right-click context menu** + floating Shadow DOM card, plus Windows global hotkey **`Ctrl + Alt + T`** (with one-click **Game Mode pause** in the system tray).
- **Resilient Online + 100% Offline Fallback**:
  - Online: Races China-direct (Youdao) and global (Google) free endpoints in parallel, with optional DeepSeek / Gemini / OpenAI-compatible LLM enhancement and cached MP3 TTS.
  - Offline: Automatically falls back to local **Ollama** → built-in SQLite offline dictionary (supports importing 770k-word ECDICT CSV) + cached audio / Windows SAPI5 / Web Speech API.
- **SM-2 Spaced Repetition & Native Reminders**: Anki-style flashcard review (`Space`, `R`, `1-4` shortcuts), CSV/Anki/JSON export, and scheduled Windows Toast notifications.

### Quick Start
1. Ensure **Node.js `>= 22.5.0`** is installed on Windows.
2. Double-click `start.bat` to launch the local server (`http://127.0.0.1:38420`) and tray companion.
3. Load the `extension/` folder in Chrome/Edge (`chrome://extensions/` → Developer Mode → Load unpacked).

---

## 📄 License

[MIT](./LICENSE) © 2026 Zayn Chan
