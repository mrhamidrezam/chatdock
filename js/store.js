import { getProviderPreset } from './providers.js';

const STATE_KEY = 'chatdock_state_v1';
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

export function createDefaultProfile(providerId = 'avalai') {
  const preset = getProviderPreset(providerId);
  return {
    id: uid('prof'),
    name: preset.name,
    providerId: preset.id,
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    apiKey: '',
    model: preset.defaultModels[0] || '',
    models: [...preset.defaultModels],
    customHeaders: '',
    keyStorage: 'local'
  };
}

export function createDefaultSettings() {
  return {
    lang: 'fa',
    theme: 'dark',
    temperature: 0.7,
    topP: 1.0,
    maxTokens: 2048,
    contextWindow: 20,
    stream: true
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
  const avalai = createDefaultProfile('avalai');
  const ollama = createDefaultProfile('ollama');
  const chat = createChat({ profileId: avalai.id, model: avalai.model });
  return {
    version: 1,
    activeProfileId: avalai.id,
    activeChatId: chat.id,
    profiles: [avalai, ollama],
    chats: [chat],
    settings: createDefaultSettings()
  };
}

export function loadState() {
  let parsed = null;
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (raw) parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }

  if (!parsed || !Array.isArray(parsed.profiles) || !parsed.profiles.length) {
    const fresh = buildInitialState();
    saveState(fresh);
    return fresh;
  }

  const sessionKeys = readSessionKeys();
  const profiles = parsed.profiles.map((p) => {
    const keyStorage = p.keyStorage === 'session' ? 'session' : 'local';
    return {
      ...createDefaultProfile(p.providerId || 'custom'),
      ...p,
      keyStorage,
      apiKey: keyStorage === 'session' ? (sessionKeys[p.id] || '') : (p.apiKey || '')
    };
  });

  const activeProfileId = profiles.some((p) => p.id === parsed.activeProfileId)
    ? parsed.activeProfileId
    : profiles[0].id;

  const chats = Array.isArray(parsed.chats) && parsed.chats.length
    ? parsed.chats
    : [createChat({ profileId: activeProfileId, model: profiles[0].model })];

  const activeChatId = chats.some((c) => c.id === parsed.activeChatId)
    ? parsed.activeChatId
    : chats[0].id;

  return {
    version: 1,
    activeProfileId,
    activeChatId,
    profiles,
    chats,
    settings: { ...createDefaultSettings(), ...(parsed.settings || {}) }
  };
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

  try {
    const payload = {
      version: 1,
      activeProfileId: state.activeProfileId,
      activeChatId: state.activeChatId,
      profiles: persistedProfiles,
      chats: state.chats,
      settings: state.settings
    };
    localStorage.setItem(STATE_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

export function getActiveProfile(state) {
  return state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0];
}

export function getActiveChat(state) {
  return state.chats.find((c) => c.id === state.activeChatId) || state.chats[0];
}

export function makeMessage(role, content, extra = {}) {
  return {
    id: uid('msg'),
    role,
    content: String(content || ''),
    thinking: extra.thinking || '',
    attachments: Array.isArray(extra.attachments) ? extra.attachments : [],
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
    lines.push(msg.content || '', '');
    if (msg.meta) lines.push(`_${msg.meta}_`, '');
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
      version: 1,
      keysIncluded: Boolean(includeKeys),
      activeProfileId: state.activeProfileId,
      activeChatId: state.activeChatId,
      profiles,
      chats: state.chats,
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
