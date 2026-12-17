<div align="center"><a name="readme-top"></a>

[![Sublite Banner][image-banner]][website]

A lightweight, fast, zero-bloat browser extension for **Bilibili** and **YouTube** subtitles, ASR fallback, and AI summaries.<br/>
Load native captions instantly — and when captions are missing, transcribe the audio track with one click, refine terminology using video context, and stream timestamped AI summaries & Q&A.<br/>
Zero idle overhead, no account walls, BYOK privacy-first design.

[![简体中文][chinese-shield]](./README.md) [![English][english-shield]](./README.en.md)

[Features](#-features) · [Browser Support & Install](#-getting-started--browser-support) · [Local Companion](./companion/README.md) · [Contribute](#-contribute)

<!-- SHIELD GROUP -->

[![Version][version-shield]][release-link]
[![Chrome][chrome-shield]][browser-table]
[![Edge][edge-shield]][browser-table]
[![Firefox][firefox-shield]][browser-table]<br/>
[![Bundle Size][bundle-shield]][tech-stack]
[![Manifest V3][mv3-shield]][tech-stack]
[![Preact + WXT][stack-shield]][tech-stack]
[![License][license-shield]][license-link]

</div>

<details>
<summary><kbd>Table of Contents</kbd></summary>

- [👋🏻 Getting Started & Browser Support](#-getting-started--browser-support)
- [✨ Features](#-features)
- [🤖 Supported ASR & LLM Providers (BYOK)](#-supported-asr--llm-providers-byok)
- [🤝 Contribute](#-contribute)
- [📜 License](#-license)

</details>

## 👋🏻 Getting Started & Browser Support

Sublite is built with **WXT + Preact** (~271 KB total bundle, zero heavy UI or charting dependencies). On video pages it stays completely idle until you open the panel — zero background polling, zero unsolicited network requests.

### Download

| Browser | Version | Download |
| :--- | :---: | :--- |
| Chrome | [![Chrome Version][chrome-version-shield]][release-link] | [GitHub Releases][release-link] (Brave / Arc / Vivaldi) |
| Edge | [![Edge Version][edge-version-shield]][release-link] | [GitHub Releases][release-link] (Edge MV3) |
| Firefox | [![Firefox Version][firefox-version-shield]][release-link] | [GitHub Releases][release-link] (Firefox 128+ MV3) |
| Sources | [![Sources Version][sources-version-shield]][release-link] | [GitHub Releases][release-link] (Source Archive) |

> Unzip the downloaded archive and load it via `chrome://extensions`, `edge://extensions`, or `about:debugging`. Safari is not bundled yet.

```bash
git clone https://github.com/Adobiz/Sublite.git
cd Sublite
pnpm install
pnpm zip:all        # Builds chrome / edge / firefox / sources zip packages in .output/
```

## ✨ Features

- **Native Captions + One-Click ASR Fallback**: Instant native captions on Bilibili (with multi-part & web-fullscreen compatibility) and YouTube (with `pot` token recovery and `json3` / `srv3` / `WebVTT` parsing). When captions are absent, extract low-bitrate audio for fast cloud ASR or local Companion transcription.
- **Context-Aware Polishing**: Refines ASR typos, bilingual terminology, and punctuation using the video title and description while keeping every timestamp aligned. Supports `<think>` reasoning models with live progress and cancellation.
- **Streaming AI Summaries & Q&A**: Built-in Summary, Timeline Outline, Key Points, and free-form Q&A with clickable `[MM:SS]` seek links plus one-click Markdown / Plain Text / `.srt` export.
- **Multi-Profile Switcher**: Save multiple ASR and LLM presets and switch both at once from the panel header's **Profiles** dropdown.
- **Brand-Colored Usage Analytics**: Zero-dependency SVG bar & line charts (7/14 days) with automatic brand palettes (DeepSeek blue, GLM gray, OpenAI green, Claude terracotta, Gemini blue, Qwen purple; unknown models stay cleanly unfilled).
- **Minimal Performance / Material You (MD3)**: Default zero-overhead minimal theme, plus opt-in Material Design 3 with 5 tonal seed colors and a motion toggle.
- **Ultra-Light Local Companion Bridge**: Optional zero-framework Python 3 + `yt-dlp` bridge ([companion/server.py](./companion/server.py)) for encrypted YouTube audio and >24 MB long videos — forwards audio straight to your cloud ASR without local GPU/models, or runs local `faster-whisper`.
- **Auto-Recovery & Local Privacy**: Fixed extension ID, Chrome Sync, secret-stripped host-site mirror, cache size inspector, and JSON backup/restore.

## 🤖 Supported ASR & LLM Providers (BYOK)

- **ASR**: Groq Whisper (`whisper-large-v3-turbo`), SiliconFlow SenseVoice, OpenAI-compatible `/v1/audio/transcriptions`, Local Companion (`yt-dlp` bridge / `faster-whisper`).
- **LLM**: DeepSeek, OpenAI, Google Gemini, OpenRouter, Ollama (local), and any OpenAI-compatible endpoint (GLM, Qwen, Kimi, MiniMax, etc.).

## 🤝 Contribute

```bash
pnpm dev            # Dev mode (Chrome)
pnpm dev:firefox    # Dev mode (Firefox MV3)
pnpm test           # Run Vitest unit tests
pnpm compile        # TypeScript type check
pnpm build          # Production build (Chrome MV3)
pnpm build:firefox  # Production build (Firefox MV3)
```

## 📜 License

[MIT License](./LICENSE)

[website]: https://github.com/Adobiz/Sublite
[release-link]: https://github.com/Adobiz/Sublite/releases
[license-link]: ./LICENSE
[browser-table]: #download
[tech-stack]: #-getting-started--browser-support

[image-banner]: ./assets/banner.svg
[chinese-shield]: https://img.shields.io/badge/简体中文-52525B?style=flat-square
[english-shield]: https://img.shields.io/badge/English-4F46E5?style=flat-square
[version-shield]: https://img.shields.io/badge/version-0.1.0-4F46E5?style=flat-square
[chrome-shield]: https://img.shields.io/badge/Chrome-supported-4285F4?style=flat-square&logo=googlechrome&logoColor=white
[edge-shield]: https://img.shields.io/badge/Edge-supported-0078D7?style=flat-square&logo=microsoftedge&logoColor=white
[firefox-shield]: https://img.shields.io/badge/Firefox-128%2B-FF7139?style=flat-square&logo=firefoxbrowser&logoColor=white
[chrome-version-shield]: https://img.shields.io/badge/Chrome%20Version-v0.1.0-D9A406?style=flat-square&labelColor=000000
[edge-version-shield]: https://img.shields.io/badge/Edge%20Version-v0.1.0-0078D7?style=flat-square&labelColor=000000
[firefox-version-shield]: https://img.shields.io/badge/Firefox%20Version-v0.1.0-E66000?style=flat-square&labelColor=000000
[sources-version-shield]: https://img.shields.io/badge/Sources-v0.1.0-6366F1?style=flat-square&labelColor=000000
[bundle-shield]: https://img.shields.io/badge/bundle-~271%20KB-10B981?style=flat-square
[mv3-shield]: https://img.shields.io/badge/Manifest-V3-6366F1?style=flat-square
[stack-shield]: https://img.shields.io/badge/WXT%20%2B%20Preact-TypeScript-3178C6?style=flat-square
[license-shield]: https://img.shields.io/badge/license-MIT-71717A?style=flat-square
