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
  if (preset.extraHeaders) Object.assign(headers, preset.extraHeaders);
  if (profile.customHeaders) Object.assign(headers, parseCustomHeaders(profile.customHeaders));

  if (profile.protocol === 'anthropic') {
    if (profile.apiKey) headers['x-api-key'] = profile.apiKey.trim();
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  } else if (profile.apiKey && profile.apiKey.trim()) {
    headers['Authorization'] = `Bearer ${profile.apiKey.trim()}`;
  }
  return headers;
}

function assertReadyEndpoint(profile, model) {
  const baseUrl = normalizeBaseUrl(profile?.baseUrl);
  if (!baseUrl) throw new Error(t('errEmptyUrl'));
  const targetModel = String(model || profile?.model || '').trim();
  if (!targetModel) throw new Error(t('errEmptyModel'));
  const preset = getProviderPreset(profile?.providerId);
  if (preset.requiresKey && !(profile?.apiKey || '').trim() && !isLocalUrl(baseUrl)) {
    throw new Error(t('errEmptyKey'));
  }
  return { baseUrl, targetModel };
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

async function dataUrlToBlob(dataUrl) {
  const res = await fetch(dataUrl);
  return res.blob();
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer);
        reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export async function fetchModels(profile, signal) {
  const baseUrl = normalizeBaseUrl(profile.baseUrl);
  if (!baseUrl) throw new Error(t('errEmptyUrl'));

  const headers = buildHeaders(profile, false);
  let response;
  try {
    response = await fetch(`${baseUrl}/models`, { method: 'GET', headers, signal });
  } catch (err) {
    throw wrapNetworkError(err, baseUrl);
  }
  if (!response.ok) throw new Error(await readErrorMessage(response, baseUrl));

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
    return { ok: true, latencyMs: Math.round(performance.now() - started), models };
  } catch (modelsErr) {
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
    return { ok: true, latencyMs: Math.round(performance.now() - started), models: [] };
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
      for (const img of images) parts.push({ type: 'image_url', image_url: { url: img.dataUrl } });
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
          blocks.push({ type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } });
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

function extractImagesFromPayload(obj, bucket) {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj.images)) {
    for (const item of obj.images) {
      const url = typeof item === 'string' ? item : item?.image_url?.url || item?.url;
      if (url && !bucket.includes(url)) bucket.push(url);
    }
  }
  if (Array.isArray(obj.content)) {
    for (const part of obj.content) {
      if (part?.type === 'image_url' && part.image_url?.url && !bucket.includes(part.image_url.url)) {
        bucket.push(part.image_url.url);
      }
    }
  }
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
        if (line.startsWith('event:')) eventType = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) continue;
      const payload = dataLines.join('\n');
      if (payload === '[DONE]') return;
      try {
        onEvent(eventType, JSON.parse(payload));
      } catch {
        // ignore keep-alive frames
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
  const { baseUrl, targetModel } = assertReadyEndpoint(profile, model);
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
  const generatedImages = [];

  const markFirstToken = () => {
    if (ttftMs === null) ttftMs = Math.round(performance.now() - startedAt);
  };

  if (profile.protocol === 'anthropic') {
    const headers = buildHeaders(profile, true);
    const body = {
      model: targetModel,
      max_tokens: maxTokens,
      temperature,
      top_p: topP,
      stream: shouldStream,
      messages: formatAnthropicMessages(messages)
    };
    if (systemPrompt && systemPrompt.trim()) body.system = systemPrompt.trim();

    let response;
    try {
      response = await fetch(`${baseUrl}/messages`, { method: 'POST', headers, body: JSON.stringify(body), signal });
    } catch (err) {
      throw wrapNetworkError(err, baseUrl);
    }
    if (!response.ok) throw new Error(await readErrorMessage(response, baseUrl));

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
        usage = { prompt_tokens: inputTokens, completion_tokens: outputTokens, total_tokens: inputTokens + outputTokens };
      }
    } else {
      const json = await response.json();
      if (json?.model) resolvedModel = json.model;
      for (const blk of Array.isArray(json?.content) ? json.content : []) {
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
      if (shouldStream && includeUsageOpt) b.stream_options = { include_usage: true };
      return b;
    };

    let response;
    try {
      response = await fetch(`${baseUrl}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(makeBody(true)), signal });
      if (shouldStream && response.status === 400) {
        const cloneText = await response.clone().text();
        if (/stream_options|unknown|unsupported|extra/i.test(cloneText)) {
          response = await fetch(`${baseUrl}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(makeBody(false)), signal });
        }
      }
    } catch (err) {
      throw wrapNetworkError(err, baseUrl);
    }
    if (!response.ok) throw new Error(await readErrorMessage(response, baseUrl));

    const ct = (response.headers.get('content-type') || '').toLowerCase();
    if (shouldStream && ct.includes('text/event-stream') && response.body) {
      await consumeSseStream(response, (_, json) => {
        if (json?.model) resolvedModel = json.model;
        if (json?.usage) usage = json.usage;
        const choice = json?.choices?.[0];
        if (!choice) return;
        const delta = choice.delta || choice.message || {};
        extractImagesFromPayload(delta, generatedImages);
        const rChunk = delta.reasoning_content || delta.reasoning || '';
        if (rChunk) {
          markFirstToken();
          thinking += rChunk;
          onThinking?.(thinking, rChunk);
        }
        if (typeof delta.content === 'string' && delta.content) {
          markFirstToken();
          content += delta.content;
          onChunk?.(content, delta.content);
        } else if (Array.isArray(delta.content)) {
          for (const part of delta.content) {
            if (part?.type === 'text' && part.text) {
              markFirstToken();
              content += part.text;
              onChunk?.(content, part.text);
            }
          }
        }
      });
    } else {
      const json = await response.json();
      if (json?.model) resolvedModel = json.model;
      if (json?.usage) usage = json.usage;
      const msg = json?.choices?.[0]?.message || {};
      extractImagesFromPayload(msg, generatedImages);
      const rText = msg.reasoning_content || msg.reasoning || '';
      if (rText) {
        thinking = rText;
        onThinking?.(thinking, thinking);
      }
      if (typeof msg.content === 'string') {
        content = msg.content;
      } else if (Array.isArray(msg.content)) {
        content = msg.content.filter((p) => p?.type === 'text').map((p) => p.text || '').join('');
      }
      markFirstToken();
      onChunk?.(content, content);
    }
  }

  return {
    content,
    thinking,
    generatedImages,
    usage,
    latencyMs: Math.round(performance.now() - startedAt),
    ttftMs,
    model: resolvedModel
  };
}

export async function generateImages({
  profile,
  model,
  prompt,
  size = '1024x1024',
  n = 1,
  quality = 'auto',
  referenceImage = null,
  signal
}) {
  const { baseUrl, targetModel } = assertReadyEndpoint(profile, model);
  const startedAt = performance.now();
  let response;

  try {
    if (referenceImage?.dataUrl) {
      const headers = buildHeaders(profile, false);
      const form = new FormData();
      const blob = await dataUrlToBlob(referenceImage.dataUrl);
      form.append('image', blob, referenceImage.name || 'reference.png');
      form.append('prompt', prompt);
      form.append('model', targetModel);
      form.append('size', size);
      form.append('n', String(Math.max(1, Math.min(4, Number(n) || 1))));
      response = await fetch(`${baseUrl}/images/edits`, { method: 'POST', headers, body: form, signal });
    } else {
      const headers = buildHeaders(profile, true);
      const body = {
        model: targetModel,
        prompt,
        n: Math.max(1, Math.min(4, Number(n) || 1)),
        size
      };
      if (quality && quality !== 'auto') body.quality = quality;
      response = await fetch(`${baseUrl}/images/generations`, { method: 'POST', headers, body: JSON.stringify(body), signal });
    }
  } catch (err) {
    throw wrapNetworkError(err, baseUrl);
  }

  if (!response.ok) throw new Error(await readErrorMessage(response, baseUrl));
  const json = await response.json();
  const items = Array.isArray(json?.data) ? json.data : [];
  const images = items
    .map((item) => {
      const url = item?.url || (item?.b64_json ? `data:image/png;base64,${item.b64_json}` : '');
      return url ? { url, revisedPrompt: item?.revised_prompt || '' } : null;
    })
    .filter(Boolean);

  if (!images.length) {
    throw new Error('No image returned by this endpoint.');
  }

  return {
    images,
    latencyMs: Math.round(performance.now() - startedAt),
    model: targetModel
  };
}

export async function createVideoJob({
  profile,
  model,
  prompt,
  size = '1280x720',
  seconds = 4,
  referenceImage = null,
  signal
}) {
  const { baseUrl, targetModel } = assertReadyEndpoint(profile, model);
  let response;

  try {
    if (referenceImage?.dataUrl) {
      const headers = buildHeaders(profile, false);
      const form = new FormData();
      const blob = await dataUrlToBlob(referenceImage.dataUrl);
      form.append('input_reference', blob, referenceImage.name || 'frame.png');
      form.append('model', targetModel);
      form.append('prompt', prompt);
      form.append('size', size);
      form.append('seconds', String(Number(seconds) || 4));
      response = await fetch(`${baseUrl}/videos`, { method: 'POST', headers, body: form, signal });
    } else {
      const headers = buildHeaders(profile, true);
      const body = { model: targetModel, prompt, size, seconds: Number(seconds) || 4 };
      response = await fetch(`${baseUrl}/videos`, { method: 'POST', headers, body: JSON.stringify(body), signal });
    }
  } catch (err) {
    throw wrapNetworkError(err, baseUrl);
  }

  if (!response.ok) throw new Error(await readErrorMessage(response, baseUrl));
  const json = await response.json();
  const id = json?.id || json?.job_id || '';
  if (!id) throw new Error('Video endpoint did not return a job ID.');
  return {
    id,
    status: json?.status || 'queued',
    progress: typeof json?.progress === 'number' ? json.progress : 0,
    raw: json
  };
}

export async function pollVideoJob({ profile, jobId, onStatus, signal, maxAttempts = 120 }) {
  const baseUrl = normalizeBaseUrl(profile?.baseUrl);
  if (!baseUrl) throw new Error(t('errEmptyUrl'));
  const headers = buildHeaders(profile, false);
  const startedAt = performance.now();

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (attempt > 0) await sleep(5000, signal);

    let response;
    try {
      response = await fetch(`${baseUrl}/videos/${encodeURIComponent(jobId)}`, { method: 'GET', headers, signal });
    } catch (err) {
      throw wrapNetworkError(err, baseUrl);
    }
    if (!response.ok) throw new Error(await readErrorMessage(response, baseUrl));

    const data = await response.json();
    const status = String(data?.status || 'processing').toLowerCase();
    const progress = typeof data?.progress === 'number' ? data.progress : null;
    onStatus?.({ status, progress });

    if (status === 'completed' || status === 'succeeded') {
      let videoUrl =
        data?.url ||
        data?.video_url ||
        data?.output?.url ||
        data?.data?.[0]?.url ||
        '';
      if (!videoUrl) {
        const contentRes = await fetch(`${baseUrl}/videos/${encodeURIComponent(jobId)}/content`, {
          method: 'GET',
          headers,
          signal
        });
        if (!contentRes.ok) throw new Error(await readErrorMessage(contentRes, baseUrl));
        const blob = await contentRes.blob();
        videoUrl = URL.createObjectURL(blob);
      }
      return { id: jobId, status: 'completed', videoUrl, latencyMs: Math.round(performance.now() - startedAt) };
    }

    if (status === 'failed' || status === 'cancelled' || status === 'canceled') {
      const reason = data?.error?.message || (typeof data?.error === 'string' ? data.error : t('videoFailed'));
      throw new Error(reason);
    }
  }

  throw new Error('Video polling timed out; click Check status to resume.');
}

export async function generateSpeech({
  profile,
  model,
  input,
  voice = 'alloy',
  speed = 1.0,
  signal
}) {
  const { baseUrl, targetModel } = assertReadyEndpoint(profile, model);
  const headers = buildHeaders(profile, true);
  const startedAt = performance.now();

  let response;
  try {
    response = await fetch(`${baseUrl}/audio/speech`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: targetModel,
        input,
        voice,
        speed: Number(speed) || 1.0,
        response_format: 'mp3'
      }),
      signal
    });
  } catch (err) {
    throw wrapNetworkError(err, baseUrl);
  }
  if (!response.ok) throw new Error(await readErrorMessage(response, baseUrl));

  const blob = await response.blob();
  const audioUrl = blob.size <= 1_200_000 ? await blobToDataUrl(blob) : URL.createObjectURL(blob);
  return {
    audioUrl,
    mime: blob.type || 'audio/mpeg',
    latencyMs: Math.round(performance.now() - startedAt),
    model: targetModel
  };
}

export async function transcribeAudio({
  profile,
  model = 'whisper-1',
  audioBlob,
  filename = 'recording.webm',
  signal
}) {
  const { baseUrl, targetModel } = assertReadyEndpoint(profile, model || 'whisper-1');
  const headers = buildHeaders(profile, false);
  const form = new FormData();
  form.append('file', audioBlob, filename);
  form.append('model', targetModel);

  let response;
  try {
    response = await fetch(`${baseUrl}/audio/transcriptions`, { method: 'POST', headers, body: form, signal });
  } catch (err) {
    throw wrapNetworkError(err, baseUrl);
  }
  if (!response.ok) throw new Error(await readErrorMessage(response, baseUrl));

  const ct = (response.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) {
    const json = await response.json();
    return { text: String(json?.text || '').trim() };
  }
  return { text: (await response.text()).trim() };
}
