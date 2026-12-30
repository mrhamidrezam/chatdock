import { t } from './i18n.js';
import { getProviderPreset, isLocalUrl, normalizeBaseUrl } from './providers.js';

export { normalizeBaseUrl };

function parseCustomHeaders(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  const text = String(raw).trim();
  if (!text) return {};
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(t('customHeadersInvalid'));
  }
  const clean = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (k && v !== undefined && v !== null) clean[k] = String(v);
  }
  return clean;
}

function buildHeaders(profile, includeJson = true) {
  const preset = getProviderPreset(profile.providerId);
  const headers = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (preset.extraHeaders) {
    Object.assign(headers, preset.extraHeaders);
  }
  if (profile.customHeaders) {
    Object.assign(headers, parseCustomHeaders(profile.customHeaders));
  }
  if (profile.protocol === 'anthropic') {
    if (profile.apiKey) headers['x-api-key'] = profile.apiKey.trim();
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  } else if (profile.apiKey && profile.apiKey.trim()) {
    headers['Authorization'] = `Bearer ${profile.apiKey.trim()}`;
  }
  return headers;
}

async function readErrorMessage(response, baseUrl) {
  let detail = '';
  try {
    const raw = await response.text();
    if (raw) {
      try {
        const json = JSON.parse(raw);
        detail = json?.error?.message || json?.message || json?.detail || raw.slice(0, 320);
      } catch {
        detail = raw.slice(0, 320);
      }
    }
  } catch {
    detail = '';
  }

  if (response.status === 401 || response.status === 403) {
    return `${t('err401')}${detail ? ` — ${detail}` : ''}`;
  }
  if (response.status === 404) {
    return `${t('err404')}${detail ? ` — ${detail}` : ''}`;
  }
  if (response.status === 429) {
    return `${t('err429')}${detail ? ` — ${detail}` : ''}`;
  }
  return `HTTP ${response.status}${detail ? ` — ${detail}` : ''}${baseUrl ? ` (${baseUrl})` : ''}`;
}

function wrapNetworkError(err, baseUrl) {
  if (err && err.name === 'AbortError') return err;
  const msg = String(err?.message || err || '');
  if (err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(msg)) {
    return new Error(isLocalUrl(baseUrl) ? t('errCorsOllama') : t('errCors'));
  }
  return err instanceof Error ? err : new Error(msg);
}

export async function fetchModels(profile, signal) {
  const baseUrl = normalizeBaseUrl(profile.baseUrl);
  if (!baseUrl) throw new Error(t('errEmptyUrl'));

  const headers = buildHeaders(profile, false);
  const endpoint = `${baseUrl}/models`;

  let response;
  try {
    response = await fetch(endpoint, { method: 'GET', headers, signal });
  } catch (err) {
    throw wrapNetworkError(err, baseUrl);
  }

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, baseUrl));
  }

  const data = await response.json();
  let list = [];
  if (Array.isArray(data?.data)) {
    list = data.data.map((m) => (typeof m === 'string' ? m : m?.id || m?.name)).filter(Boolean);
  } else if (Array.isArray(data?.models)) {
    list = data.models.map((m) => (typeof m === 'string' ? m : m?.id || m?.name)).filter(Boolean);
  } else if (Array.isArray(data)) {
    list = data.map((m) => (typeof m === 'string' ? m : m?.id || m?.name)).filter(Boolean);
  }

  return [...new Set(list)].sort((a, b) => a.localeCompare(b));
}

export async function testConnection(profile) {
  const baseUrl = normalizeBaseUrl(profile.baseUrl);
  if (!baseUrl) throw new Error(t('errEmptyUrl'));

  const started = performance.now();
  try {
    const models = await fetchModels(profile);
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - started),
      models
    };
  } catch (modelsErr) {
    // Fallback minimal probe if server disables GET /models
    const model = (profile.model || '').trim();
    if (!model) throw modelsErr;
    const isAnth = profile.protocol === 'anthropic';
    const headers = buildHeaders(profile, true);
    const body = isAnth
      ? { model, max_tokens: 8, messages: [{ role: 'user', content: 'ping' }] }
      : { model, max_tokens: 8, stream: false, messages: [{ role: 'user', content: 'ping' }] };
    const endpoint = isAnth ? `${baseUrl}/messages` : `${baseUrl}/chat/completions`;
    let res;
    try {
      res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body) });
    } catch (netErr) {
      throw wrapNetworkError(netErr, baseUrl);
    }
    if (!res.ok) throw new Error(await readErrorMessage(res, baseUrl));
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - started),
      models: []
    };
  }
}

function formatOpenAIMessages(messages, systemPrompt) {
  const out = [];
  if (systemPrompt && systemPrompt.trim()) {
    out.push({ role: 'system', content: systemPrompt.trim() });
  }
  for (const msg of messages) {
    const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
    const textFiles = attachments.filter((a) => a.kind === 'text');
    const images = attachments.filter((a) => a.kind === 'image' && a.dataUrl);

    let fullText = String(msg.content || '');
    for (const file of textFiles) {
      fullText += `\n\n--- File: ${file.name} ---\n${file.text || ''}\n--- End File ---`;
    }

    if (msg.role === 'user' && images.length > 0) {
      const parts = [];
      if (fullText.trim()) parts.push({ type: 'text', text: fullText });
      for (const img of images) {
        parts.push({ type: 'image_url', image_url: { url: img.dataUrl } });
      }
      out.push({ role: 'user', content: parts });
    } else {
      out.push({ role: msg.role, content: fullText });
    }
  }
  return out;
}

function formatAnthropicMessages(messages) {
  const out = [];
  for (const msg of messages) {
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
    const textFiles = attachments.filter((a) => a.kind === 'text');
    const images = attachments.filter((a) => a.kind === 'image' && a.dataUrl);

    let fullText = String(msg.content || '');
    for (const file of textFiles) {
      fullText += `\n\n--- File: ${file.name} ---\n${file.text || ''}\n--- End File ---`;
    }

    if (msg.role === 'user' && images.length > 0) {
      const blocks = [];
      for (const img of images) {
        const match = /^data:([^;]+);base64,(.+)$/.exec(img.dataUrl);
        if (match) {
          blocks.push({
            type: 'image',
            source: { type: 'base64', media_type: match[1], data: match[2] }
          });
        }
      }
      if (fullText.trim()) blocks.push({ type: 'text', text: fullText });
      out.push({ role: 'user', content: blocks });
    } else {
      out.push({ role: msg.role, content: fullText });
    }
  }
  return out;
}

async function consumeSseStream(response, onEvent) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() || '';

    for (const frame of frames) {
      const lines = frame.split(/\r?\n/);
      let eventType = '';
      const dataLines = [];
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (!dataLines.length) continue;
      const payload = dataLines.join('\n');
      if (payload === '[DONE]') return;
      try {
        onEvent(eventType, JSON.parse(payload));
      } catch {
        // ignore malformed partial keep-alive frames
      }
    }
  }

  if (buffer.trim()) {
    const lines = buffer.split(/\r?\n/);
    const dataLines = lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
    if (dataLines.length) {
      const payload = dataLines.join('\n');
      if (payload !== '[DONE]') {
        try {
          onEvent('', JSON.parse(payload));
        } catch {
          // ignore trailing noise
        }
      }
    }
  }
}

export async function streamChat({
  profile,
  model,
  systemPrompt,
  messages,
  settings,
  onChunk,
  onThinking,
  signal
}) {
  const baseUrl = normalizeBaseUrl(profile.baseUrl);
  if (!baseUrl) throw new Error(t('errEmptyUrl'));

  const targetModel = String(model || profile.model || '').trim();
  if (!targetModel) throw new Error(t('errEmptyModel'));

  const preset = getProviderPreset(profile.providerId);
  if (preset.requiresKey && !(profile.apiKey || '').trim() && !isLocalUrl(baseUrl)) {
    throw new Error(t('errEmptyKey'));
  }

  const shouldStream = settings?.stream !== false;
  const temperature = Number.isFinite(Number(settings?.temperature)) ? Number(settings.temperature) : 0.7;
  const topP = Number.isFinite(Number(settings?.topP)) ? Number(settings.topP) : 1.0;
  const maxTokens = Number.isFinite(Number(settings?.maxTokens)) ? Number(settings.maxTokens) : 2048;

  const startedAt = performance.now();
  let ttftMs = null;
  let content = '';
  let thinking = '';
  let usage = null;
  let resolvedModel = targetModel;

  const markFirstToken = () => {
    if (ttftMs === null) ttftMs = Math.round(performance.now() - startedAt);
  };

  if (profile.protocol === 'anthropic') {
    const endpoint = `${baseUrl}/messages`;
    const headers = buildHeaders(profile, true);
    const body = {
      model: targetModel,
      max_tokens: maxTokens,
      temperature,
      top_p: topP,
      stream: shouldStream,
      messages: formatAnthropicMessages(messages)
    };
    if (systemPrompt && systemPrompt.trim()) {
      body.system = systemPrompt.trim();
    }

    let response;
    try {
      response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body), signal });
    } catch (err) {
      throw wrapNetworkError(err, baseUrl);
    }
    if (!response.ok) {
      throw new Error(await readErrorMessage(response, baseUrl));
    }

    const ct = (response.headers.get('content-type') || '').toLowerCase();
    if (shouldStream && ct.includes('text/event-stream') && response.body) {
      let inputTokens = 0;
      let outputTokens = 0;
      await consumeSseStream(response, (evType, json) => {
        if (json?.message?.model) resolvedModel = json.message.model;
        if (json?.message?.usage?.input_tokens) inputTokens = json.message.usage.input_tokens;
        if (json?.usage?.output_tokens) outputTokens = json.usage.output_tokens;
        if (evType === 'content_block_delta' || json?.type === 'content_block_delta') {
          const delta = json.delta || {};
          if (delta.type === 'text_delta' && delta.text) {
            markFirstToken();
            content += delta.text;
            onChunk?.(content, delta.text);
          } else if (delta.type === 'thinking_delta' && delta.thinking) {
            markFirstToken();
            thinking += delta.thinking;
            onThinking?.(thinking, delta.thinking);
          }
        }
      });
      if (inputTokens || outputTokens) {
        usage = {
          prompt_tokens: inputTokens,
          completion_tokens: outputTokens,
          total_tokens: inputTokens + outputTokens
        };
      }
    } else {
      const json = await response.json();
      if (json?.model) resolvedModel = json.model;
      const blocks = Array.isArray(json?.content) ? json.content : [];
      for (const blk of blocks) {
        if (blk.type === 'text' && blk.text) content += blk.text;
        if (blk.type === 'thinking' && blk.thinking) thinking += blk.thinking;
      }
      if (json?.usage) {
        const inp = json.usage.input_tokens || 0;
        const outp = json.usage.output_tokens || 0;
        usage = { prompt_tokens: inp, completion_tokens: outp, total_tokens: inp + outp };
      }
      markFirstToken();
      if (thinking) onThinking?.(thinking, thinking);
      onChunk?.(content, content);
    }
  } else {
    const endpoint = `${baseUrl}/chat/completions`;
    const headers = buildHeaders(profile, true);
    const makeBody = (includeUsageOpt) => {
      const b = {
        model: targetModel,
        messages: formatOpenAIMessages(messages, systemPrompt),
        temperature,
        top_p: topP,
        max_tokens: maxTokens,
        stream: shouldStream
      };
      if (shouldStream && includeUsageOpt) {
        b.stream_options = { include_usage: true };
      }
      return b;
    };

    let response;
    try {
      response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(makeBody(true)), signal });
      // Graceful fallback if an OpenAI-compatible server rejects stream_options
      if (shouldStream && response.status === 400) {
        const cloneText = await response.clone().text();
        if (/stream_options|unknown|unsupported|extra/i.test(cloneText)) {
          response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(makeBody(false)), signal });
        }
      }
    } catch (err) {
      throw wrapNetworkError(err, baseUrl);
    }

    if (!response.ok) {
      throw new Error(await readErrorMessage(response, baseUrl));
    }

    const ct = (response.headers.get('content-type') || '').toLowerCase();
    if (shouldStream && ct.includes('text/event-stream') && response.body) {
      await consumeSseStream(response, (_, json) => {
        if (json?.model) resolvedModel = json.model;
        if (json?.usage) usage = json.usage;
        const choice = json?.choices?.[0];
        if (!choice) return;
        const delta = choice.delta || choice.message || {};
        const rChunk = delta.reasoning_content || delta.reasoning || '';
        if (rChunk) {
          markFirstToken();
          thinking += rChunk;
          onThinking?.(thinking, rChunk);
        }
        const cChunk = typeof delta.content === 'string' ? delta.content : '';
        if (cChunk) {
          markFirstToken();
          content += cChunk;
          onChunk?.(content, cChunk);
        }
      });
    } else {
      const json = await response.json();
      if (json?.model) resolvedModel = json.model;
      if (json?.usage) usage = json.usage;
      const msg = json?.choices?.[0]?.message || {};
      const rText = msg.reasoning_content || msg.reasoning || '';
      if (rText) {
        thinking = rText;
        onThinking?.(thinking, thinking);
      }
      content = typeof msg.content === 'string' ? msg.content : '';
      markFirstToken();
      onChunk?.(content, content);
    }
  }

  return {
    content,
    thinking,
    usage,
    latencyMs: Math.round(performance.now() - startedAt),
    ttftMs,
    model: resolvedModel
  };
}
