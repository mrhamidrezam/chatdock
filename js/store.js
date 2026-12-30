import { getProviderPreset } from './providers.js';

const STATE_KEY = 'chatdock_state_v3';
const LEGACY_V2_KEY = 'chatdock_state_v2';
const SESSION_KEYS_KEY = 'chatdock_session_keys_v1';

function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function readSessionKeys() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEYS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeSessionKeys(map) {
  try {
    sessionStorage.setItem(SESSION_KEYS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function createDefaultProfile(providerId = 'custom') {
  const preset = getProviderPreset(providerId);
  return {
    id: uid('prof'),
    name: providerId === 'custom' ? '' : preset.name,
    providerId: preset.id,
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    apiKey: '',
    model: preset.defaultModels[0] || '',
    models: [...preset.defaultModels],
    imageModel: preset.imageModels?.[0] || '',
    videoModel: preset.videoModels?.[0] || '',
    ttsModel: preset.ttsModels?.[0] || '',
    sttModel: preset.sttModel || 'whisper-1',
    customHeaders: '',
    keyStorage: 'local'
  };
}

export function createDefaultSettings() {
  return {
    lang: 'fa',
    theme: 'light',
    mode: 'chat',
    temperature: 0.7,
    topP: 1.0,
    maxTokens: 2048,
    contextWindow: 20,
    stream: true,
    imageSize: '1024x1024',
    imageCount: 1,
    imageQuality: 'auto',
    videoSize: '1280x720',
    videoSeconds: 4,
    ttsVoice: 'alloy',
    ttsSpeed: 1.0,
    sttModel: 'whisper-1'
  };
}

export function createChat({ profileId, model, systemPrompt = '', title = '' } = {}) {
  const now = Date.now();
  return {
    id: uid('chat'),
    title: title || '',
    pinned: false,
    createdAt: now,
    updatedAt: now,
    profileId: profileId || '',
    model: model || '',
    systemPrompt: systemPrompt || 'You are a clear, concise, and accurate assistant. Respond in the same language as the user.',
    messages: []
  };
}

function buildInitialState() {
  return {
    version: 3,
    activeProfileId: '',
    activeChatId: '',
    profiles: [],
    chats: [],
    settings: createDefaultSettings()
  };
}

function isUntouchedAutoSeededProfile(p) {
  if (!p) return true;
  if ((p.apiKey || '').trim()) return false;
  if (p.providerId === 'avalai' && p.baseUrl === 'https://api.avalai.ir/v1' && p.name === 'AvalAI (آوال‌ای‌آی)') {
    return true;
  }
  if (p.providerId === 'ollama' && p.baseUrl === 'http://localhost:11434/v1' && p.name === 'Ollama (Local)') {
    return true;
  }
  return false;
}

export function loadState() {
  let parsed = null;
  let migratedFromV2 = false;
  try {
    const rawV3 = localStorage.getItem(STATE_KEY);
    if (rawV3) {
      parsed = JSON.parse(rawV3);
    } else {
      const rawV2 = localStorage.getItem(LEGACY_V2_KEY);
      if (rawV2) {
        parsed = JSON.parse(rawV2);
        migratedFromV2 = true;
      }
    }
  } catch {
    parsed = null;
  }

  if (!parsed || typeof parsed !== 'object') {
    return buildInitialState();
  }

  const sessionKeys = readSessionKeys();
  const rawProfiles = Array.isArray(parsed.profiles) ? parsed.profiles : [];
  const keptProfiles = migratedFromV2
    ? rawProfiles.filter((p) => !isUntouchedAutoSeededProfile(p) || Boolean(sessionKeys[p?.id]))
    : rawProfiles;

  const profiles = keptProfiles.map((p) => {
    const defaults = createDefaultProfile(p.providerId || 'custom');
    const keyStorage = p.keyStorage === 'session' ? 'session' : 'local';
    return {
      ...defaults,
      ...p,
      imageModel: p.imageModel || defaults.imageModel,
      videoModel: p.videoModel || defaults.videoModel,
      ttsModel: p.ttsModel || defaults.ttsModel,
      sttModel: p.sttModel || defaults.sttModel,
      keyStorage,
      apiKey: keyStorage === 'session' ? (sessionKeys[p.id] || '') : (p.apiKey || '')
    };
  });

  const activeProfileId = profiles.some((p) => p.id === parsed.activeProfileId)
    ? parsed.activeProfileId
    : (profiles[0]?.id || '');

  const rawChats = Array.isArray(parsed.chats) ? parsed.chats : [];
  const chats = rawChats.filter((c) => Array.isArray(c?.messages) && c.messages.length > 0);
  const activeChatId = chats.some((c) => c.id === parsed.activeChatId) ? parsed.activeChatId : '';

  const state = {
    version: 3,
    activeProfileId,
    activeChatId,
    profiles,
    chats,
    settings: { ...createDefaultSettings(), ...(parsed.settings || {}) }
  };

  if (migratedFromV2) saveState(state);
  return state;
}

function sanitizeMessagesForStorage(chats, stripLargeDataUrls = false) {
  return chats
    .filter((chat) => Array.isArray(chat?.messages) && chat.messages.length > 0)
    .map((chat) => ({
      ...chat,
      messages: chat.messages.map((msg) => {
        const media = Array.isArray(msg.media)
          ? msg.media.map((m) => {
              if (!m) return m;
              const url = String(m.url || '');
              if (url.startsWith('blob:')) return { ...m, url: '' };
              if (stripLargeDataUrls && url.startsWith('data:') && url.length > 200_000) {
                return { ...m, url: '' };
              }
              return { ...m };
            })
          : [];
        const attachments = Array.isArray(msg.attachments)
          ? msg.attachments.map((a) => {
              if (stripLargeDataUrls && a?.dataUrl && a.dataUrl.length > 200_000) {
                return { ...a, dataUrl: '' };
              }
              return { ...a };
            })
          : [];
        return { ...msg, media, attachments };
      })
    }));
}

export function saveState(state) {
  const sessionKeys = {};
  const persistedProfiles = state.profiles.map((p) => {
    if (p.keyStorage === 'session') {
      if (p.apiKey) sessionKeys[p.id] = p.apiKey;
      return { ...p, apiKey: '' };
    }
    return { ...p };
  });

  writeSessionKeys(sessionKeys);

  const nonEmptyChats = (state.chats || []).filter(
    (c) => Array.isArray(c?.messages) && c.messages.length > 0
  );
  const validActiveChatId = nonEmptyChats.some((c) => c.id === state.activeChatId)
    ? state.activeChatId
    : '';
  const validActiveProfileId = persistedProfiles.some((p) => p.id === state.activeProfileId)
    ? state.activeProfileId
    : (persistedProfiles[0]?.id || '');

  const writePayload = (stripLarge) => {
    const payload = {
      version: 3,
      activeProfileId: validActiveProfileId,
      activeChatId: validActiveChatId,
      profiles: persistedProfiles,
      chats: sanitizeMessagesForStorage(nonEmptyChats, stripLarge),
      settings: state.settings
    };
    localStorage.setItem(STATE_KEY, JSON.stringify(payload));
  };

  try {
    writePayload(false);
  } catch {
    try {
      writePayload(true);
    } catch {
      // ignore unrecoverable storage quota errors
    }
  }
}

export function getActiveProfile(state) {
  if (!state.profiles.length) return null;
  return state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0];
}

export function getActiveChat(state) {
  if (!state.activeChatId) return null;
  return state.chats.find((c) => c.id === state.activeChatId) || null;
}

export function makeMessage(role, content, extra = {}) {
  return {
    id: uid('msg'),
    role,
    mode: extra.mode || 'chat',
    content: String(content || ''),
    thinking: extra.thinking || '',
    attachments: Array.isArray(extra.attachments) ? extra.attachments : [],
    media: Array.isArray(extra.media) ? extra.media : [],
    createdAt: Date.now(),
    model: extra.model || '',
    usage: extra.usage || null,
    latencyMs: extra.latencyMs ?? null,
    ttftMs: extra.ttftMs ?? null,
    error: extra.error || ''
  };
}

export function exportChatMarkdown(chat) {
  const lines = [
    `# ${chat.title || 'ChatDock Conversation'}`,
    '',
    `- **Model:** \`${chat.model || 'unknown'}\``,
    `- **Updated:** ${new Date(chat.updatedAt || Date.now()).toISOString()}`,
    ''
  ];
  if (chat.systemPrompt && chat.systemPrompt.trim()) {
    lines.push(`> **System Prompt:** ${chat.systemPrompt.trim()}`, '');
  }
  lines.push('---', '');

  for (const msg of chat.messages || []) {
    const heading = msg.role === 'user' ? '## User' : '## Assistant';
    lines.push(heading, '');
    if (msg.thinking) {
      lines.push('<details><summary>Reasoning</summary>', '', msg.thinking, '', '</details>', '');
    }
    if (msg.content) lines.push(msg.content, '');
    for (const m of msg.media || []) {
      if (m.kind === 'image' && m.url) lines.push(`![generated](${m.url})`, '');
      if (m.kind === 'video' && m.url) lines.push(`[Video MP4](${m.url})`, '');
      if (m.kind === 'audio' && m.url) lines.push(`[Audio MP3](${m.url})`, '');
    }
  }
  return lines.join('\n');
}

export function exportWorkspace(state, includeKeys = false) {
  const profiles = state.profiles.map((p) => ({
    ...p,
    apiKey: includeKeys ? p.apiKey : ''
  }));
  return JSON.stringify(
    {
      app: 'ChatDock',
      exportedAt: new Date().toISOString(),
      version: 3,
      keysIncluded: Boolean(includeKeys),
      activeProfileId: state.activeProfileId,
      activeChatId: state.activeChatId,
      profiles,
      chats: sanitizeMessagesForStorage(state.chats, false),
      settings: state.settings
    },
    null,
    2
  );
}

export function importWorkspace(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!parsed || !Array.isArray(parsed.profiles) || !Array.isArray(parsed.chats)) {
    throw new Error('Invalid ChatDock backup structure');
  }
  return parsed;
}
