<div align="center">

# ChatDock

**Local-first, bring-your-own-key AI studio in the browser.**  
Chat, generate/edit **images**, render **videos**, synthesize **speech (TTS)**, and transcribe **voice (STT)** using **AvalAI**, **GapGPT**, **OpenAI**, **Google Gemini**, **Anthropic Claude**, **OpenRouter**, **Groq**, **DeepSeek**, **Ollama**, **LM Studio**, or any custom **Base URL**.

[![Live Demo](https://img.shields.io/badge/demo-live%20app-18181B?style=flat-square&logo=githubpages&logoColor=white)](https://mrhamidrezam.github.io/chatdock/)
[![Zero Dependencies](https://img.shields.io/badge/build-zero%20step-555555?style=flat-square)](index.html)
[![Typography](https://img.shields.io/badge/font-Estedad%20Variable-65625A?style=flat-square)](https://github.com/aminabedi68/Estedad)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

[Live App](https://mrhamidrezam.github.io/chatdock/) • [Modes](#-multimodal-modes) • [Providers](#-supported-providers) • [Ollama CORS](#-ollama--local-servers) • [Privacy](#-privacy--security)

</div>

---

## Architecture

```mermaid
flowchart LR
    UI["ChatDock Studio<br/>(Warm Light · Estedad · RTL/LTR)"] -->|Direct HTTPS / SSE| API["Provider or Custom Base URL<br/>/chat/completions · /messages<br/>/images/* · /videos · /audio/*"]
    UI -->|Chats & Keys| Storage["localStorage or<br/>sessionStorage (tab-only)"]
    SW["Service Worker"] -.->|Static Shell Only| UI
```

No proxy server, no tracking, no accounts. Requests travel directly from your browser to the `Base URL` you configure.

---

## Multimodal Modes

- **Chat (`/chat/completions` & `/messages`)**: SSE streaming, collapsible `<think>` / `reasoning_content` / `thinking_delta` blocks, syntax-highlighted code blocks with Copy & Download, **sandboxed live HTML/SVG preview** (like Claude Artifacts), lazy **LaTeX math rendering (KaTeX)** for `$$...$$` / `\(...\)`, **direct header model switcher**, **client-side PDF text extraction**, image/code attachments, multimodal generated-image rendering, edit/resend, regenerate, fork, search, pin, and Markdown export.
- **Image Studio (`/images/generations` & `/images/edits`)**: Generate up to 4 images per prompt or attach a reference image to edit, choose size/quality, view inline gallery, and download PNG.
- **Video Studio (`/videos`)**: Async video job submission, live status polling & progress bar, retryable **Check status** button using persisted job IDs, inline MP4 player, and download. *(Requires a provider exposing `/videos`, such as AvalAI or OpenAI.)*
- **Audio TTS & Mic STT (`/audio/speech` & `/audio/transcriptions`)**: Text-to-speech with selectable voice/speed, inline audio player + MP3 download, plus one-click microphone recording in the composer to transcribe directly into the prompt box.

---

## Supported Providers

| Provider | Protocol | Default Base URL | Notes |
| --- | --- | --- | --- |
| **AvalAI (اول‌ای‌آی)** | OpenAI-Compatible | `https://api.avalai.ir/v1` | Chat, Image, Video, TTS, STT |
| **GapGPT (گپ‌جی‌پی‌تی)** | OpenAI-Compatible | `https://api.gapgpt.ir/v1` | Chat, Image, TTS, STT |
| **OpenAI** | OpenAI-Compatible | `https://api.openai.com/v1` | Chat, Image, Video, TTS, STT |
| **Google Gemini** | OpenAI-Compatible | `https://generativelanguage.googleapis.com/v1beta/openai` | Chat, Vision, Image |
| **OpenRouter** | OpenAI-Compatible | `https://openrouter.ai/api/v1` | Multi-model routing, Image output |
| **Anthropic (Claude)** | Anthropic Native | `https://api.anthropic.com/v1` | Chat, Vision, Thinking |
| **DeepSeek** | OpenAI-Compatible | `https://api.deepseek.com/v1` | Chat, Reasoning |
| **Groq** | OpenAI-Compatible | `https://api.groq.com/openai/v1` | Fast Chat, Whisper STT |
| **xAI (Grok)** | OpenAI-Compatible | `https://api.x.ai/v1` | Chat, Vision, Image |
| **Together AI** | OpenAI-Compatible | `https://api.together.xyz/v1` | Open models, FLUX Images |
| **Ollama (Local)** | OpenAI-Compatible | `http://localhost:11434/v1` | No API key needed |
| **LM Studio (Local)** | OpenAI-Compatible | `http://localhost:1234/v1` | No API key needed |
| **Custom Base URL** | OpenAI / Anthropic | Any endpoint URL | Full flexibility |

---

## Design & Typography

- Warm alabaster **Light Mode** (`#FAF9F6` / `#F3F1EC` / `#FFFFFF`) by default with restrained monochrome charcoal ink controls, plus an optional warm **Dark Mode** (`#121210`).
- Uses the open-source **[Estedad Variable](https://github.com/aminabedi68/Estedad)** typeface for crisp Persian & Latin reading alongside **JetBrains Mono** strictly for code and URLs.
- Instant **FA (RTL) / EN (LTR)** switching using logical CSS properties and full mobile responsiveness.

---

## Ollama & Local Servers

```bash
# Linux / macOS
OLLAMA_ORIGINS="*" ollama serve

# Windows PowerShell
$env:OLLAMA_ORIGINS="*"; ollama serve
```

---

## Privacy & Security

- API keys stay exclusively in your browser (`localStorage` or tab-only `sessionStorage`).
- Workspace JSON backups strip API keys by default.
- Markdown output escapes raw HTML and allows only `http:`, `https:`, and `mailto:` links.
- Service Worker caches static same-origin UI files only and never intercepts API calls.

---

## Local Verification

```bash
python -m http.server 8000 --bind 127.0.0.1
python tests/verify_project.py
```

---

## License

MIT License © 2026 [Hamidreza Moghaddam Kohi](https://hamidrezamoghaddam.ir). See [LICENSE](LICENSE).
