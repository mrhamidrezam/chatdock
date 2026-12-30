<div align="center">

# ChatDock

**Private, local-first BYOK AI workbench in the browser.**  
Pick any provider (**AvalAI**, **OpenAI**, **Google Gemini**, **Anthropic Claude**, **OpenRouter**, **DeepSeek**, **Groq**, **xAI Grok**, **Together AI**, **Ollama**, **LM Studio**) or enter any **custom Base URL** — zero backend, zero build step, RTL/Persian-first.

[![Live Demo](https://img.shields.io/badge/demo-live%20app-10b981?style=flat-square&logo=githubpages&logoColor=white)](https://mrhamidrezam.github.io/chatdock/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-10b981?style=flat-square)](index.html)
[![PWA Ready](https://img.shields.io/badge/PWA-installable-0ea5e9?style=flat-square)](manifest.webmanifest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

[Live App](https://mrhamidrezam.github.io/chatdock/) • [Features](#-features) • [Providers](#-supported-providers) • [Local Ollama CORS](#-ollama--local-servers) • [Privacy](#-privacy--security)

</div>

---

## Architecture

```mermaid
flowchart LR
    UI["ChatDock Browser UI<br/>(HTML5 + CSS + Vanilla ES Modules)"] -->|Direct HTTPS / SSE| API["Chosen Provider or Custom Base URL<br/>(/chat/completions or /messages)"]
    UI -->|Keys & Chats| Storage["localStorage or<br/>sessionStorage (tab-only)"]
    SW["Service Worker"] -.->|Offline Shell Only| UI
```

No proxy server, no analytics, and no account required. Your API keys and messages go strictly between your browser and the `Base URL` you configure.

---

## ✨ Features

- **Bring Any Provider or Custom Base URL**: 12 built-in presets (AvalAI first) plus unlimited custom profiles supporting **OpenAI-Compatible** (`/chat/completions`) and **Anthropic Native** (`/messages`).
- **Live `/models` Discovery & Connection Test**: Automatically pulls available models from `{baseUrl}/models` with search filtering and measures endpoint latency.
- **SSE Streaming & Reasoning Traces**: Smooth token streaming with automatic stop (`Esc`), collapsible `<think>...</think>` and `reasoning_content` / `thinking_delta` blocks, and per-message telemetry (`model • latency • tok/s • tokens`).
- **Vision & File Attachments**: Attach images (drag-and-drop or clipboard paste) and text/code files directly in the composer.
- **Markdown + Safe Rendering**: XSS-safe HTML escaping, copyable `dir="ltr"` fenced code blocks, tables, lists, blockquotes, and `dir="auto"` bidi flow for mixed Persian/English responses.
- **Conversation Tools**: Pinned & searchable chats, Edit & Resend, Regenerate, Fork chat, System Prompt presets, Temperature / Top-P / Max Tokens / Context Window controls.
- **Privacy Controls**: Choose `localStorage` (persistent) or `sessionStorage` (wiped when tab closes) per connection profile. Export/import workspace JSON with **Exclude API Keys** enabled by default.
- **Bilingual & Installable PWA**: Instant **FA (RTL) / EN (LTR)** toggle, **Dark / Light** theme, mobile-responsive layout, and offline-cached app shell.

---

## 🔌 Supported Providers

| Provider | Protocol | Default Base URL | Auth Key |
| --- | --- | --- | --- |
| **AvalAI (آوال‌ای‌آی)** | OpenAI-Compatible | `https://api.avalai.ir/v1` | Required |
| **OpenAI** | OpenAI-Compatible | `https://api.openai.com/v1` | Required |
| **Google Gemini** | OpenAI-Compatible | `https://generativelanguage.googleapis.com/v1beta/openai` | Required |
| **OpenRouter** | OpenAI-Compatible | `https://openrouter.ai/api/v1` | Required |
| **Anthropic (Claude)** | Anthropic Native | `https://api.anthropic.com/v1` | Required |
| **DeepSeek** | OpenAI-Compatible | `https://api.deepseek.com/v1` | Required |
| **Groq** | OpenAI-Compatible | `https://api.groq.com/openai/v1` | Required |
| **xAI (Grok)** | OpenAI-Compatible | `https://api.x.ai/v1` | Required |
| **Together AI** | OpenAI-Compatible | `https://api.together.xyz/v1` | Required |
| **Ollama (Local)** | OpenAI-Compatible | `http://localhost:11434/v1` | Optional |
| **LM Studio (Local)** | OpenAI-Compatible | `http://localhost:1234/v1` | Optional |
| **Custom Base URL** | OpenAI / Anthropic | Any endpoint URL | Optional |

---

## 🖥 Ollama & Local Servers

Because browsers enforce CORS on cross-origin requests, enable browser access when running Ollama locally:

```bash
# Linux / macOS
OLLAMA_ORIGINS="*" ollama serve

# Windows PowerShell
$env:OLLAMA_ORIGINS="*"; ollama serve
```

Then pick the **Ollama (Local)** preset in ChatDock, click **Fetch Models**, and chat locally with zero API key.

---

## 🔒 Privacy & Security

- Keys are **never** sent to any third-party backend — only directly to the configured `Base URL`.
- Choose `sessionStorage` for temporary keys that clear automatically when the browser tab closes.
- Exported backups strip API keys by default.
- Markdown renderer strictly escapes raw HTML and permits only `http:`, `https:`, and `mailto:` links.
- Service Worker caches **only** static same-origin shell files and never intercepts API calls.

---

## 🛠 Local Development

Zero build tools required. Serve the directory over HTTP:

```bash
python -m http.server 8000 --bind 127.0.0.1
python tests/verify_project.py
```

---

## License

MIT License © 2026 [Hamidreza Moghaddam Kohi](https://hamidrezamoghaddam.ir). See [LICENSE](LICENSE).
