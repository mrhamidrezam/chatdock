import { fetchModels, streamChat, testConnection } from './api.js';
import { applyDocumentDirection, getLang, setLang, t } from './i18n.js';
import { escapeHtml, renderMarkdown, splitThinking } from './markdown.js';
import {
  PROVIDERS,
  SYSTEM_PROMPT_PRESETS,
  getProviderPreset,
  isLocalUrl,
  normalizeBaseUrl
} from './providers.js';
import {
  createChat,
  createDefaultProfile,
  exportChatMarkdown,
  exportWorkspace,
  getActiveChat,
  getActiveProfile,
  importWorkspace,
  loadState,
  makeMessage,
  saveState
} from './store.js';

const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.json', '.csv', '.py', '.js', '.mjs', '.ts', '.tsx', '.jsx',
  '.php', '.html', '.css', '.sql', '.yaml', '.yml', '.toml', '.xml', '.log', '.sh', '.ps1'
]);

const state = loadState();
let pendingAttachments = [];
let editingMessageId = null;
let editingDraftProfileId = null;
let draftFetchedModels = [];
let abortController = null;
let isStreaming = false;
let streamRenderQueued = false;
let streamingAssistantMsgId = null;

const el = (id) => document.getElementById(id);

function isProfileReady(profile) {
  if (!profile || !profile.baseUrl) return false;
  const preset = getProviderPreset(profile.providerId);
  if (isLocalUrl(profile.baseUrl) || !preset.requiresKey) return true;
  return Boolean((profile.apiKey || '').trim());
}

function showError(msg) {
  const toast = el('errorToast');
  el('errorToastText').textContent = msg;
  toast.hidden = false;
}

function hideError() {
  el('errorToast').hidden = true;
}

function applyStaticI18n() {
  applyDocumentDirection(getLang());
  document.documentElement.dataset.theme = state.settings.theme === 'light' ? 'light' : 'dark';

  document.querySelectorAll('[data-i18n]').forEach((node) => {
    const key = node.getAttribute('data-i18n');
    if (key) node.textContent = t(key);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
    const key = node.getAttribute('data-i18n-placeholder');
    if (key) node.setAttribute('placeholder', t(key));
  });
  document.querySelectorAll('[data-i18n-title]').forEach((node) => {
    const key = node.getAttribute('data-i18n-title');
    if (key) node.setAttribute('title', t(key));
  });

  el('btnLang').textContent = getLang() === 'fa' ? 'EN' : 'FA';
  el('dropHintText').textContent = t('dropHint');
  populateSystemPresets();
}

function populateSystemPresets() {
  const sel = el('systemPresetSelect');
  const currentPrompt = getActiveChat(state)?.systemPrompt || '';
  const isFa = getLang() === 'fa';
  sel.innerHTML = '';

  const customOpt = document.createElement('option');
  customOpt.value = '__custom__';
  customOpt.textContent = t('customPreset');
  sel.appendChild(customOpt);

  let matched = '__custom__';
  for (const preset of SYSTEM_PROMPT_PRESETS) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = isFa ? preset.labelFa : preset.labelEn;
    sel.appendChild(opt);
    if (currentPrompt.trim() === preset.prompt.trim()) matched = preset.id;
  }
  sel.value = matched;
}

function renderTopbarAndWelcome() {
  const profile = getActiveProfile(state);
  const chat = getActiveChat(state);
  const activeModel = (chat?.model || profile?.model || 'model').trim();
  const ready = isProfileReady(profile);
  const isLocal = isLocalUrl(profile?.baseUrl || '');

  el('topbarProviderName').textContent = profile?.name || 'Provider';
  el('topbarModelName').textContent = activeModel;
  el('composerModelTag').textContent = `${profile?.name || 'Provider'} · ${activeModel}`;

  const dotCls = ready ? 'dot-status ready' : 'dot-status warn';
  el('topbarStatusDot').className = dotCls;
  el('sidebarStatusDot').className = dotCls;
  el('welcomeStatusDot').className = dotCls;

  el('welcomeEndpoint').textContent = profile?.baseUrl || '—';
  const keyBadge = el('welcomeKeyBadge');
  if (isLocal && !(profile?.apiKey || '').trim()) {
    keyBadge.textContent = t('localNoKeyBadge');
  } else if (ready) {
    keyBadge.textContent = t('keyReadyBadge');
  } else {
    keyBadge.textContent = t('missingKeyNotice');
  }

  el('missingKeyBanner').hidden = ready;
}

function renderSidebar() {
  const query = el('chatSearch').value.trim().toLowerCase();
  const container = el('chatList');
  const activeChat = getActiveChat(state);

  const filtered = [...state.chats]
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .filter((c) => {
      if (!query) return true;
      const titleMatch = (c.title || '').toLowerCase().includes(query);
      const bodyMatch = (c.messages || []).some((m) => (m.content || '').toLowerCase().includes(query));
      return titleMatch || bodyMatch;
    });

  if (!filtered.length) {
    container.innerHTML = `<div class="empty-list">${escapeHtml(query ? t('noSearchMatches') : t('noChats'))}</div>`;
    return;
  }

  const pinned = filtered.filter((c) => c.pinned);
  const recent = filtered.filter((c) => !c.pinned);

  const renderGroup = (label, items) => {
    if (!items.length) return '';
    const rows = items
      .map((c) => {
        const isActive = c.id === activeChat?.id;
        const title = escapeHtml(c.title || t('defaultChatTitle'));
        return (
          `<div class="chat-item${isActive ? ' active' : ''}" role="listitem" data-chat-id="${escapeHtml(c.id)}">` +
            `<span class="chat-item-title" dir="auto">${title}</span>` +
            `<span class="chat-item-actions">` +
              `<button type="button" class="tiny-btn" data-chat-act="pin" title="${escapeHtml(c.pinned ? t('unpin') : t('pin'))}">${c.pinned ? '★' : '☆'}</button>` +
              `<button type="button" class="tiny-btn" data-chat-act="rename" title="${escapeHtml(t('rename'))}">✎</button>` +
              `<button type="button" class="tiny-btn danger" data-chat-act="delete" title="${escapeHtml(t('delete'))}">×</button>` +
            `</span>` +
          `</div>`
        );
      })
      .join('');
    return `<div class="chat-group-label">${escapeHtml(label)}</div>${rows}`;
  };

  container.innerHTML = renderGroup(t('pinned'), pinned) + renderGroup(t('recentChats'), recent);
}

function buildMetaLine(msg) {
  const parts = [];
  if (msg.model) parts.push(msg.model);
  if (typeof msg.latencyMs === 'number') {
    parts.push(`${(msg.latencyMs / 1000).toFixed(2)}s`);
    const outTok = msg.usage?.completion_tokens;
    if (outTok && msg.latencyMs > 0) {
      const sec = Math.max(0.05, (msg.latencyMs - (msg.ttftMs || 0)) / 1000);
      parts.push(`${Math.round(outTok / sec)} ${t('tokPerSec')}`);
    }
  }
  if (msg.usage?.total_tokens) {
    parts.push(`${msg.usage.total_tokens} ${t('tokensUnit')}`);
  }
  return parts.join(' • ');
}

function renderMessages({ scrollBottom = false } = {}) {
  const chat = getActiveChat(state);
  const messages = chat?.messages || [];
  const welcome = el('welcomeView');
  const list = el('messagesList');

  if (!messages.length) {
    welcome.hidden = false;
    list.hidden = true;
    list.innerHTML = '';
    return;
  }

  welcome.hidden = true;
  list.hidden = false;

  const viewport = el('chatViewport');
  const nearBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 120;

  list.innerHTML = messages
    .map((msg, idx) => {
      const isUser = msg.role === 'user';
      const isLive = isStreaming && msg.id === streamingAssistantMsgId;
      const roleLabel = isUser ? t('you') : t('assistant');

      let bodyHtml = '';
      if (editingMessageId === msg.id) {
        bodyHtml =
          `<div class="inline-edit-box">` +
            `<textarea id="inlineEditArea" class="input textarea" rows="4" dir="auto">${escapeHtml(msg.content)}</textarea>` +
            `<div class="inline-edit-actions">` +
              `<button type="button" class="btn btn-surface btn-xs" data-msg-act="cancel-edit">${escapeHtml(t('cancel'))}</button>` +
              `<button type="button" class="btn btn-primary btn-xs" data-msg-act="save-edit" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(t('saveAndResend'))}</button>` +
            `</div>` +
          `</div>`;
      } else {
        const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
        if (atts.length) {
          bodyHtml +=
            `<div class="msg-attachments">` +
            atts
              .map((a) =>
                a.kind === 'image' && a.dataUrl
                  ? `<img class="msg-img-thumb" src="${escapeHtml(a.dataUrl)}" alt="${escapeHtml(a.name)}" />`
                  : `<span class="file-chip">📄 ${escapeHtml(a.name)}</span>`
              )
              .join('') +
            `</div>`;
        }

        if (isUser) {
          bodyHtml += `<div class="msg-content" dir="auto">${escapeHtml(msg.content).replaceAll('\n', '<br />')}</div>`;
        } else {
          const split = splitThinking(msg.content);
          const combinedThink = [msg.thinking || '', split.thinking].filter(Boolean).join('\n\n').trim();
          if (combinedThink) {
            const label = isLive && !split.content ? t('thinkingLive') : t('thinkingLabel');
            bodyHtml +=
              `<details class="think-box"${isLive && !split.content ? ' open' : ''}>` +
                `<summary>${escapeHtml(label)}</summary>` +
                `<div class="think-body" dir="auto">${escapeHtml(combinedThink)}</div>` +
              `</details>`;
          }
          if (msg.error) {
            bodyHtml += `<div class="msg-content" dir="auto"><strong>${escapeHtml(t('errorPrefix'))}:</strong> ${escapeHtml(msg.error)}</div>`;
          } else {
            const rendered = renderMarkdown(split.content, t('copy'));
            bodyHtml += `<div class="msg-content">${rendered}${isLive ? '<span class="stream-cursor"></span>' : ''}</div>`;
          }
        }
      }

      const metaLine = !isUser ? buildMetaLine(msg) : '';
      const actions =
        `<div class="msg-actions">` +
          `<button type="button" class="act-btn" data-msg-act="copy" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(t('copy'))}</button>` +
          (isUser
            ? `<button type="button" class="act-btn" data-msg-act="edit" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(t('edit'))}</button>`
            : `<button type="button" class="act-btn" data-msg-act="regen" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(t('regenerate'))}</button>`) +
          `<button type="button" class="act-btn" data-msg-act="fork" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(t('forkChat'))}</button>` +
          `<button type="button" class="act-btn danger" data-msg-act="delete" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(t('delete'))}</button>` +
        `</div>`;

      return (
        `<article class="msg-row ${isUser ? 'user' : 'assistant'}" data-msg-index="${idx}">` +
          `<div class="msg-head"><span class="msg-role">${escapeHtml(roleLabel)}</span></div>` +
          `<div class="msg-bubble${msg.error ? ' error' : ''}">${bodyHtml}</div>` +
          `<div class="msg-footer">${metaLine ? `<span class="msg-meta">${escapeHtml(metaLine)}</span>` : ''}${isLive ? '' : actions}</div>` +
        `</article>`
      );
    })
    .join('');

  if (scrollBottom || nearBottom) {
    viewport.scrollTop = viewport.scrollHeight;
  }
}

function renderAttachments() {
  const strip = el('attachmentsStrip');
  if (!pendingAttachments.length) {
    strip.hidden = true;
    strip.innerHTML = '';
    return;
  }
  strip.hidden = false;
  strip.innerHTML = pendingAttachments
    .map(
      (a, idx) =>
        `<span class="att-pill">` +
          (a.kind === 'image' ? `<img src="${escapeHtml(a.dataUrl)}" alt="" />` : '📄') +
          `<span>${escapeHtml(a.name)}</span>` +
          `<button type="button" class="att-remove" data-att-remove="${idx}" aria-label="${escapeHtml(t('attachmentRemoved'))}">×</button>` +
        `</span>`
    )
    .join('');
}

function renderQuickSwitchMenu() {
  const list = el('quickSwitchList');
  const activeProfile = getActiveProfile(state);
  const activeChat = getActiveChat(state);
  const currentModel = activeChat?.model || activeProfile?.model;

  list.innerHTML = state.profiles
    .map((p) => {
      const ready = isProfileReady(p);
      const isActive = p.id === activeProfile?.id;
      const dot = ready ? 'dot-status ready' : 'dot-status warn';
      const label = p.model || currentModel || '—';
      return (
        `<button type="button" class="popover-item${isActive ? ' active' : ''}" data-quick-profile="${escapeHtml(p.id)}">` +
          `<div class="popover-item-top"><span>${escapeHtml(p.name)}</span><span class="${dot}"></span></div>` +
          `<div class="popover-item-sub">${escapeHtml(label)} · ${escapeHtml(p.baseUrl || '')}</div>` +
        `</button>`
      );
    })
    .join('');
}

function syncDrawerFields() {
  const chat = getActiveChat(state);
  el('systemPromptInput').value = chat?.systemPrompt || '';
  el('paramTemp').value = String(state.settings.temperature);
  el('paramTempVal').textContent = Number(state.settings.temperature).toFixed(2);
  el('paramTopP').value = String(state.settings.topP);
  el('paramTopPVal').textContent = Number(state.settings.topP).toFixed(2);
  el('paramMaxTokens').value = String(state.settings.maxTokens);
  el('paramContext').value = String(state.settings.contextWindow);
  el('paramStream').checked = state.settings.stream !== false;
  populateSystemPresets();
}

function renderAll({ scrollBottom = false } = {}) {
  renderTopbarAndWelcome();
  renderSidebar();
  renderMessages({ scrollBottom });
  renderAttachments();
  syncDrawerFields();
}

/* Composer & Streaming */
function autoGrowComposer() {
  const input = el('composerInput');
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
}

function setStreamingUi(active) {
  isStreaming = active;
  el('btnSend').hidden = active;
  el('btnStop').hidden = !active;
  el('composerInput').disabled = active;
}

function scheduleStreamRender() {
  if (streamRenderQueued) return;
  streamRenderQueued = true;
  requestAnimationFrame(() => {
    streamRenderQueued = false;
    renderMessages({ scrollBottom: false });
  });
}

async function runGeneration(chat, assistantMsg) {
  const profile = getActiveProfile(state);
  if (!profile) return;

  hideError();
  setStreamingUi(true);
  streamingAssistantMsgId = assistantMsg.id;
  abortController = new AbortController();

  const contextLimit = Math.max(2, Number(state.settings.contextWindow) || 20);
  const priorMessages = chat.messages
    .filter((m) => m.id !== assistantMsg.id && !m.error)
    .slice(-contextLimit);

  const targetModel = (chat.model || profile.model || '').trim();
  assistantMsg.model = targetModel;
  renderMessages({ scrollBottom: true });

  try {
    const res = await streamChat({
      profile,
      model: targetModel,
      systemPrompt: chat.systemPrompt || '',
      messages: priorMessages,
      settings: state.settings,
      signal: abortController.signal,
      onChunk: (fullText) => {
        assistantMsg.content = fullText;
        scheduleStreamRender();
      },
      onThinking: (fullThinking) => {
        assistantMsg.thinking = fullThinking;
        scheduleStreamRender();
      }
    });

    assistantMsg.content = res.content;
    assistantMsg.thinking = res.thinking || assistantMsg.thinking;
    assistantMsg.usage = res.usage;
    assistantMsg.latencyMs = res.latencyMs;
    assistantMsg.ttftMs = res.ttftMs;
    assistantMsg.model = res.model || targetModel;
  } catch (err) {
    if (err?.name === 'AbortError') {
      // Keep partial streamed output
    } else {
      const msgText = err?.message || String(err);
      assistantMsg.error = msgText;
      showError(msgText);
    }
  } finally {
    abortController = null;
    streamingAssistantMsgId = null;
    setStreamingUi(false);
    chat.updatedAt = Date.now();
    saveState(state);
    renderSidebar();
    renderMessages({ scrollBottom: true });
    el('composerInput').focus();
  }
}

async function handleSend() {
  if (isStreaming) return;
  const input = el('composerInput');
  const text = input.value.trim();
  if (!text && !pendingAttachments.length) return;

  const profile = getActiveProfile(state);
  const chat = getActiveChat(state);
  if (!chat) return;

  if (!isProfileReady(profile)) {
    showError(t('errEmptyKey'));
    openProviderModal(profile?.id);
    return;
  }

  chat.profileId = profile.id;
  chat.model = chat.model || profile.model;

  if (!chat.title && text) {
    chat.title = text.replace(/\s+/g, ' ').slice(0, 48);
  }

  const userMsg = makeMessage('user', text, { attachments: [...pendingAttachments] });
  const assistantMsg = makeMessage('assistant', '', { model: chat.model });

  chat.messages.push(userMsg, assistantMsg);
  chat.updatedAt = Date.now();

  input.value = '';
  pendingAttachments = [];
  autoGrowComposer();
  renderAttachments();
  saveState(state);
  renderSidebar();

  await runGeneration(chat, assistantMsg);
}

/* Attachments */
async function processFiles(fileList) {
  for (const file of Array.from(fileList || [])) {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      showError(t('fileTooLarge'));
      continue;
    }
    const lower = (file.name || '').toLowerCase();
    const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.')) : '';

    if (file.type.startsWith('image/')) {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      pendingAttachments.push({ kind: 'image', name: file.name || 'image.png', mime: file.type, dataUrl });
    } else if (file.type.startsWith('text/') || TEXT_EXTENSIONS.has(ext) || file.type === 'application/json') {
      const text = await file.text();
      pendingAttachments.push({ kind: 'text', name: file.name || 'file.txt', text });
    } else {
      showError(`${file.name}: unsupported file type`);
    }
  }
  renderAttachments();
}

/* Provider Modal */
function setProviderStatus(msg, kind = '') {
  const box = el('providerStatus');
  if (!msg) {
    box.hidden = true;
    box.textContent = '';
    box.className = 'inline-status';
    return;
  }
  box.hidden = false;
  box.textContent = msg;
  box.className = `inline-status ${kind}`.trim();
}

function renderPresetChips(selectedId) {
  el('presetChips').innerHTML = PROVIDERS.map(
    (p) =>
      `<button type="button" class="preset-chip${p.id === selectedId ? ' active' : ''}" data-preset-id="${escapeHtml(p.id)}">${escapeHtml(p.shortName)}</button>`
  ).join('');
}

function renderProfileList() {
  const activeId = state.activeProfileId;
  el('profileList').innerHTML = state.profiles
    .map((p) => {
      const ready = isProfileReady(p);
      const cls = [
        'profile-item',
        p.id === editingDraftProfileId ? 'selected' : '',
        p.id === activeId ? 'active-conn' : ''
      ]
        .filter(Boolean)
        .join(' ');
      return (
        `<button type="button" class="${cls}" data-profile-select="${escapeHtml(p.id)}">` +
          `<span class="profile-item-name"><span class="dot-status ${ready ? 'ready' : 'warn'}"></span>${escapeHtml(p.name)}</span>` +
          `<span class="profile-item-model">${escapeHtml(p.model || '—')}</span>` +
        `</button>`
      );
    })
    .join('');
}

function syncModelDatalist(models) {
  const dl = el('modelDatalist');
  dl.innerHTML = (models || []).map((m) => `<option value="${escapeHtml(m)}"></option>`).join('');
}

function renderFetchedModelsList() {
  const wrap = el('fetchedModelsWrap');
  const listEl = el('fetchedModelsList');
  if (!draftFetchedModels.length) {
    wrap.hidden = true;
    listEl.innerHTML = '';
    return;
  }
  wrap.hidden = false;
  const q = el('modelFilter').value.trim().toLowerCase();
  const current = el('pfModel').value.trim();
  const filtered = q ? draftFetchedModels.filter((m) => m.toLowerCase().includes(q)) : draftFetchedModels;
  listEl.innerHTML = filtered
    .slice(0, 200)
    .map(
      (m) =>
        `<button type="button" class="fetched-model-btn${m === current ? ' active' : ''}" data-pick-model="${escapeHtml(m)}">${escapeHtml(m)}</button>`
    )
    .join('');
}

function loadProfileIntoForm(profile) {
  editingDraftProfileId = profile.id;
  el('pfName').value = profile.name || '';
  el('pfProtocol').value = profile.protocol === 'anthropic' ? 'anthropic' : 'openai';
  el('pfBaseUrl').value = profile.baseUrl || '';
  el('pfApiKey').value = profile.apiKey || '';
  el('pfApiKey').type = 'password';
  el('pfKeyStorage').value = profile.keyStorage === 'session' ? 'session' : 'local';
  el('pfModel').value = profile.model || '';
  el('pfHeaders').value = profile.customHeaders || '';
  draftFetchedModels = [...(profile.models || [])];
  syncModelDatalist(draftFetchedModels);
  renderFetchedModelsList();
  renderPresetChips(profile.providerId || 'custom');
  renderProfileList();
  el('providerForm').dataset.providerId = profile.providerId || 'custom';
  setProviderStatus('');
}

function readDraftFromForm() {
  return {
    id: editingDraftProfileId,
    providerId: el('providerForm').dataset.providerId || 'custom',
    name: el('pfName').value.trim() || 'Custom Provider',
    protocol: el('pfProtocol').value === 'anthropic' ? 'anthropic' : 'openai',
    baseUrl: normalizeBaseUrl(el('pfBaseUrl').value),
    apiKey: el('pfApiKey').value.trim(),
    keyStorage: el('pfKeyStorage').value === 'session' ? 'session' : 'local',
    model: el('pfModel').value.trim(),
    models: [...new Set([el('pfModel').value.trim(), ...draftFetchedModels].filter(Boolean))],
    customHeaders: el('pfHeaders').value.trim()
  };
}

function openProviderModal(profileId) {
  const target = state.profiles.find((p) => p.id === profileId) || getActiveProfile(state);
  el('quickSwitchMenu').hidden = true;
  el('providerModalBackdrop').hidden = false;
  loadProfileIntoForm(target);
}

function closeProviderModal() {
  el('providerModalBackdrop').hidden = true;
  setProviderStatus('');
}

/* Downloads */
function downloadText(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openDrawer() {
  syncDrawerFields();
  el('drawerBackdrop').hidden = false;
  el('paramsDrawer').hidden = false;
}

function closeDrawer() {
  el('drawerBackdrop').hidden = true;
  el('paramsDrawer').hidden = true;
}

function createNewChat() {
  const profile = getActiveProfile(state);
  const current = getActiveChat(state);
  const chat = createChat({
    profileId: profile.id,
    model: profile.model,
    systemPrompt: current?.systemPrompt || SYSTEM_PROMPT_PRESETS[0].prompt
  });
  state.chats.unshift(chat);
  state.activeChatId = chat.id;
  editingMessageId = null;
  saveState(state);
  renderAll({ scrollBottom: true });
  el('sidebar').classList.remove('mobile-open');
  el('sidebarBackdrop').hidden = true;
  el('composerInput').focus();
}

/* Event Bindings */
function bindEvents() {
  // Sidebar & topbar
  el('btnMenu').addEventListener('click', () => {
    if (window.innerWidth <= 820) {
      const opening = !el('sidebar').classList.contains('mobile-open');
      el('sidebar').classList.toggle('mobile-open', opening);
      el('sidebarBackdrop').hidden = !opening;
    } else {
      document.querySelector('.app-shell').classList.toggle('sidebar-collapsed');
    }
  });
  el('btnSidebarClose').addEventListener('click', () => {
    el('sidebar').classList.remove('mobile-open');
    el('sidebarBackdrop').hidden = true;
  });
  el('sidebarBackdrop').addEventListener('click', () => {
    el('sidebar').classList.remove('mobile-open');
    el('sidebarBackdrop').hidden = true;
  });

  el('btnNewChat').addEventListener('click', createNewChat);
  el('chatSearch').addEventListener('input', renderSidebar);

  el('chatList').addEventListener('click', (ev) => {
    const item = ev.target.closest('.chat-item');
    if (!item) return;
    const chatId = item.dataset.chatId;
    const chat = state.chats.find((c) => c.id === chatId);
    if (!chat) return;

    const actBtn = ev.target.closest('[data-chat-act]');
    if (actBtn) {
      ev.stopPropagation();
      const act = actBtn.dataset.chatAct;
      if (act === 'pin') {
        chat.pinned = !chat.pinned;
      } else if (act === 'rename') {
        const next = window.prompt(t('renamePrompt'), chat.title || t('defaultChatTitle'));
        if (next && next.trim()) chat.title = next.trim();
      } else if (act === 'delete') {
        if (!window.confirm(t('confirmDeleteChat'))) return;
        state.chats = state.chats.filter((c) => c.id !== chatId);
        if (!state.chats.length) {
          const p = getActiveProfile(state);
          state.chats.push(createChat({ profileId: p.id, model: p.model }));
        }
        if (state.activeChatId === chatId) state.activeChatId = state.chats[0].id;
      }
      saveState(state);
      renderAll();
      return;
    }

    state.activeChatId = chat.id;
    if (chat.profileId && state.profiles.some((p) => p.id === chat.profileId)) {
      state.activeProfileId = chat.profileId;
    }
    editingMessageId = null;
    saveState(state);
    renderAll({ scrollBottom: true });
    el('sidebar').classList.remove('mobile-open');
    el('sidebarBackdrop').hidden = true;
  });

  // Quick switch popover
  el('btnQuickSwitch').addEventListener('click', (ev) => {
    ev.stopPropagation();
    const menu = el('quickSwitchMenu');
    if (menu.hidden) {
      renderQuickSwitchMenu();
      menu.hidden = false;
    } else {
      menu.hidden = true;
    }
  });
  el('quickSwitchList').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-quick-profile]');
    if (!btn) return;
    const p = state.profiles.find((item) => item.id === btn.dataset.quickProfile);
    if (!p) return;
    state.activeProfileId = p.id;
    const chat = getActiveChat(state);
    if (chat) {
      chat.profileId = p.id;
      chat.model = p.model;
    }
    el('quickSwitchMenu').hidden = true;
    saveState(state);
    renderTopbarAndWelcome();
  });
  el('btnQuickManage').addEventListener('click', () => openProviderModal(state.activeProfileId));
  document.addEventListener('click', (ev) => {
    if (!ev.target.closest('.switcher-wrap')) el('quickSwitchMenu').hidden = true;
  });

  // Theme & Lang
  el('btnTheme').addEventListener('click', () => {
    state.settings.theme = state.settings.theme === 'light' ? 'dark' : 'light';
    saveState(state);
    applyStaticI18n();
  });
  el('btnLang').addEventListener('click', () => {
    const next = getLang() === 'fa' ? 'en' : 'fa';
    state.settings.lang = next;
    setLang(next);
    saveState(state);
    applyStaticI18n();
    renderAll();
  });

  // Buttons opening modals/drawers
  el('btnOpenProviders').addEventListener('click', () => openProviderModal(state.activeProfileId));
  el('btnWelcomeConfigure').addEventListener('click', () => openProviderModal(state.activeProfileId));
  el('btnOpenBackup').addEventListener('click', openDrawer);
  el('btnDrawer').addEventListener('click', openDrawer);
  el('btnCloseDrawer').addEventListener('click', closeDrawer);
  el('drawerBackdrop').addEventListener('click', closeDrawer);

  // Starters
  document.querySelectorAll('.starter-card').forEach((card) => {
    card.addEventListener('click', () => {
      const idx = card.dataset.starter;
      const input = el('composerInput');
      input.value = t(`starter${idx}Prompt`);
      autoGrowComposer();
      input.focus();
    });
  });

  // Composer
  const input = el('composerInput');
  input.addEventListener('input', autoGrowComposer);
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      handleSend();
    }
  });
  input.addEventListener('paste', async (ev) => {
    const items = Array.from(ev.clipboardData?.items || []);
    const imageFiles = items
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (imageFiles.length) {
      ev.preventDefault();
      await processFiles(imageFiles);
    }
  });

  el('btnSend').addEventListener('click', handleSend);
  el('btnStop').addEventListener('click', () => abortController?.abort());
  el('btnDismissError').addEventListener('click', hideError);

  el('btnAttach').addEventListener('click', () => el('fileInput').click());
  el('fileInput').addEventListener('change', async (ev) => {
    await processFiles(ev.target.files);
    ev.target.value = '';
  });
  el('attachmentsStrip').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-att-remove]');
    if (!btn) return;
    pendingAttachments.splice(Number(btn.dataset.attRemove), 1);
    renderAttachments();
  });

  // Drag & drop files
  let dragDepth = 0;
  document.addEventListener('dragenter', (ev) => {
    if (ev.dataTransfer?.types?.includes('Files')) {
      dragDepth += 1;
      el('dropOverlay').hidden = false;
    }
  });
  document.addEventListener('dragover', (ev) => {
    if (ev.dataTransfer?.types?.includes('Files')) ev.preventDefault();
  });
  document.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) el('dropOverlay').hidden = true;
  });
  document.addEventListener('drop', async (ev) => {
    if (!ev.dataTransfer?.files?.length) return;
    ev.preventDefault();
    dragDepth = 0;
    el('dropOverlay').hidden = true;
    await processFiles(ev.dataTransfer.files);
  });

  // Message actions & code block copy
  el('messagesList').addEventListener('click', async (ev) => {
    const codeCopyBtn = ev.target.closest('[data-code-copy]');
    if (codeCopyBtn) {
      const code = codeCopyBtn.closest('.md-code-block')?.querySelector('code')?.textContent || '';
      await navigator.clipboard.writeText(code);
      codeCopyBtn.textContent = t('copied');
      setTimeout(() => { codeCopyBtn.textContent = t('copy'); }, 1400);
      return;
    }

    const actBtn = ev.target.closest('[data-msg-act]');
    if (!actBtn) return;
    const act = actBtn.dataset.msgAct;
    const msgId = actBtn.dataset.msgId;
    const chat = getActiveChat(state);
    if (!chat) return;
    const idx = chat.messages.findIndex((m) => m.id === msgId);

    if (act === 'copy' && idx >= 0) {
      const msg = chat.messages[idx];
      await navigator.clipboard.writeText(splitThinking(msg.content).content || msg.content);
      actBtn.textContent = t('copied');
      setTimeout(() => { actBtn.textContent = t('copy'); }, 1400);
    } else if (act === 'edit' && idx >= 0) {
      editingMessageId = msgId;
      renderMessages();
      el('inlineEditArea')?.focus();
    } else if (act === 'cancel-edit') {
      editingMessageId = null;
      renderMessages();
    } else if (act === 'save-edit' && idx >= 0) {
      const nextText = (el('inlineEditArea')?.value || '').trim();
      if (!nextText) return;
      chat.messages[idx].content = nextText;
      chat.messages = chat.messages.slice(0, idx + 1);
      const assistantMsg = makeMessage('assistant', '', { model: chat.model });
      chat.messages.push(assistantMsg);
      editingMessageId = null;
      saveState(state);
      await runGeneration(chat, assistantMsg);
    } else if (act === 'regen' && idx >= 0) {
      chat.messages = chat.messages.slice(0, idx);
      const assistantMsg = makeMessage('assistant', '', { model: chat.model });
      chat.messages.push(assistantMsg);
      saveState(state);
      await runGeneration(chat, assistantMsg);
    } else if (act === 'fork' && idx >= 0) {
      const forked = createChat({
        profileId: chat.profileId,
        model: chat.model,
        systemPrompt: chat.systemPrompt,
        title: `${chat.title || t('defaultChatTitle')}${t('forkSuffix')}`
      });
      forked.messages = JSON.parse(JSON.stringify(chat.messages.slice(0, idx + 1)));
      state.chats.unshift(forked);
      state.activeChatId = forked.id;
      saveState(state);
      renderAll({ scrollBottom: true });
    } else if (act === 'delete' && idx >= 0) {
      chat.messages.splice(idx, 1);
      saveState(state);
      renderMessages();
    }
  });

  // Parameters Drawer
  el('systemPresetSelect').addEventListener('change', (ev) => {
    const preset = SYSTEM_PROMPT_PRESETS.find((p) => p.id === ev.target.value);
    if (!preset) return;
    el('systemPromptInput').value = preset.prompt;
    const chat = getActiveChat(state);
    if (chat) {
      chat.systemPrompt = preset.prompt;
      saveState(state);
    }
  });
  el('systemPromptInput').addEventListener('input', (ev) => {
    const chat = getActiveChat(state);
    if (chat) {
      chat.systemPrompt = ev.target.value;
      saveState(state);
    }
  });
  el('paramTemp').addEventListener('input', (ev) => {
    state.settings.temperature = Number(ev.target.value);
    el('paramTempVal').textContent = state.settings.temperature.toFixed(2);
    saveState(state);
  });
  el('paramTopP').addEventListener('input', (ev) => {
    state.settings.topP = Number(ev.target.value);
    el('paramTopPVal').textContent = state.settings.topP.toFixed(2);
    saveState(state);
  });
  el('paramMaxTokens').addEventListener('change', (ev) => {
    state.settings.maxTokens = Math.max(64, Math.min(32768, Number(ev.target.value) || 2048));
    ev.target.value = String(state.settings.maxTokens);
    saveState(state);
  });
  el('paramContext').addEventListener('change', (ev) => {
    state.settings.contextWindow = Math.max(2, Math.min(100, Number(ev.target.value) || 20));
    ev.target.value = String(state.settings.contextWindow);
    saveState(state);
  });
  el('paramStream').addEventListener('change', (ev) => {
    state.settings.stream = ev.target.checked;
    saveState(state);
  });

  // Export & Backup
  el('btnExportMd').addEventListener('click', () => {
    const chat = getActiveChat(state);
    if (!chat) return;
    const slug = (chat.title || 'chatdock').replace(/[^\w\u0600-\u06FF-]+/g, '-').slice(0, 40) || 'chat';
    downloadText(`${slug}.md`, exportChatMarkdown(chat), 'text/markdown;charset=utf-8');
  });
  el('btnExportChatJson').addEventListener('click', () => {
    const chat = getActiveChat(state);
    if (!chat) return;
    downloadText('chatdock-chat.json', JSON.stringify(chat, null, 2), 'application/json;charset=utf-8');
  });
  el('btnExportWorkspace').addEventListener('click', () => {
    const includeKeys = !el('chkExcludeKeys').checked;
    const stamp = new Date().toISOString().slice(0, 10);
    downloadText(`chatdock-backup-${stamp}.json`, exportWorkspace(state, includeKeys), 'application/json;charset=utf-8');
  });
  el('btnImportWorkspace').addEventListener('click', () => el('importFileInput').click());
  el('importFileInput').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const st = el('backupStatus');
    try {
      const parsed = importWorkspace(await file.text());
      state.profiles = parsed.profiles;
      state.chats = parsed.chats;
      state.activeProfileId = parsed.activeProfileId || parsed.profiles[0]?.id;
      state.activeChatId = parsed.activeChatId || parsed.chats[0]?.id;
      state.settings = { ...state.settings, ...(parsed.settings || {}) };
      saveState(state);
      setLang(state.settings.lang || 'fa');
      applyStaticI18n();
      renderAll({ scrollBottom: true });
      st.hidden = false;
      st.className = 'inline-status ok';
      st.textContent = t('importSuccess');
    } catch {
      st.hidden = false;
      st.className = 'inline-status err';
      st.textContent = t('importError');
    }
    ev.target.value = '';
  });

  // Provider Modal events
  el('btnCloseProviderModal').addEventListener('click', closeProviderModal);
  el('btnCancelProvider').addEventListener('click', closeProviderModal);
  el('providerModalBackdrop').addEventListener('click', (ev) => {
    if (ev.target === el('providerModalBackdrop')) closeProviderModal();
  });

  el('profileList').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-profile-select]');
    if (!btn) return;
    const prof = state.profiles.find((p) => p.id === btn.dataset.profileSelect);
    if (prof) loadProfileIntoForm(prof);
  });

  el('btnAddProfile').addEventListener('click', () => {
    const fresh = createDefaultProfile('custom');
    fresh.name = `Custom ${state.profiles.length + 1}`;
    state.profiles.push(fresh);
    loadProfileIntoForm(fresh);
    saveState(state);
  });

  el('btnDupProfile').addEventListener('click', () => {
    const draft = readDraftFromForm();
    const copy = createDefaultProfile(draft.providerId);
    Object.assign(copy, draft, { id: copy.id, name: `${draft.name} (Copy)` });
    state.profiles.push(copy);
    loadProfileIntoForm(copy);
    saveState(state);
  });

  el('btnDelProfile').addEventListener('click', () => {
    if (state.profiles.length <= 1) {
      setProviderStatus(t('cannotDeleteLastProfile'), 'err');
      return;
    }
    if (!window.confirm(t('confirmDeleteProfile'))) return;
    state.profiles = state.profiles.filter((p) => p.id !== editingDraftProfileId);
    if (state.activeProfileId === editingDraftProfileId) {
      state.activeProfileId = state.profiles[0].id;
    }
    saveState(state);
    loadProfileIntoForm(state.profiles[0]);
    renderTopbarAndWelcome();
  });

  el('presetChips').addEventListener('click', (ev) => {
    const chip = ev.target.closest('[data-preset-id]');
    if (!chip) return;
    const preset = getProviderPreset(chip.dataset.presetId);
    el('providerForm').dataset.providerId = preset.id;
    el('pfName').value = preset.name;
    el('pfProtocol').value = preset.protocol;
    el('pfBaseUrl').value = preset.baseUrl;
    el('pfModel').value = preset.defaultModels[0] || '';
    draftFetchedModels = [...preset.defaultModels];
    syncModelDatalist(draftFetchedModels);
    renderFetchedModelsList();
    renderPresetChips(preset.id);
    setProviderStatus('');
  });

  el('btnToggleKeyVis').addEventListener('click', () => {
    const keyInput = el('pfApiKey');
    keyInput.type = keyInput.type === 'password' ? 'text' : 'password';
  });

  el('modelFilter').addEventListener('input', renderFetchedModelsList);
  el('fetchedModelsList').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-pick-model]');
    if (!btn) return;
    el('pfModel').value = btn.dataset.pickModel;
    renderFetchedModelsList();
  });

  el('btnFetchModels').addEventListener('click', async () => {
    const btn = el('btnFetchModels');
    const draft = readDraftFromForm();
    btn.disabled = true;
    btn.textContent = t('fetchingModels');
    setProviderStatus('');
    try {
      const models = await fetchModels(draft);
      draftFetchedModels = models;
      syncModelDatalist(models);
      if (!el('pfModel').value.trim() && models.length) el('pfModel').value = models[0];
      renderFetchedModelsList();
      setProviderStatus(t('modelsFetched', { count: models.length }), 'ok');
    } catch (err) {
      setProviderStatus(`${t('modelsFetchError')}: ${err.message}`, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = t('fetchModels');
    }
  });

  el('btnTestConn').addEventListener('click', async () => {
    const btn = el('btnTestConn');
    const draft = readDraftFromForm();
    btn.disabled = true;
    btn.textContent = t('testingConnection');
    setProviderStatus('');
    try {
      const res = await testConnection(draft);
      if (res.models?.length) {
        draftFetchedModels = res.models;
        syncModelDatalist(res.models);
        if (!el('pfModel').value.trim()) el('pfModel').value = res.models[0];
        renderFetchedModelsList();
      }
      setProviderStatus(t('testOk', { ms: res.latencyMs }), 'ok');
    } catch (err) {
      setProviderStatus(err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = t('testConnection');
    }
  });

  el('providerForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const draft = readDraftFromForm();
    if (draft.customHeaders) {
      try {
        const parsed = JSON.parse(draft.customHeaders);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid');
      } catch {
        setProviderStatus(t('customHeadersInvalid'), 'err');
        return;
      }
    }
    const idx = state.profiles.findIndex((p) => p.id === draft.id);
    if (idx >= 0) {
      state.profiles[idx] = draft;
    } else {
      state.profiles.push(draft);
    }
    state.activeProfileId = draft.id;
    const chat = getActiveChat(state);
    if (chat) {
      chat.profileId = draft.id;
      chat.model = draft.model;
    }
    saveState(state);
    renderTopbarAndWelcome();
    renderProfileList();
    setProviderStatus(t('profileSaved'), 'ok');
    setTimeout(closeProviderModal, 320);
  });

  // Global keyboard shortcuts
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      if (isStreaming) abortController?.abort();
      else if (!el('providerModalBackdrop').hidden) closeProviderModal();
      else if (!el('paramsDrawer').hidden) closeDrawer();
      else el('quickSwitchMenu').hidden = true;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      el('chatSearch').focus();
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'o') {
      ev.preventDefault();
      createNewChat();
    }
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

/* Boot */
setLang(state.settings.lang || 'fa');
applyStaticI18n();
bindEvents();
renderAll({ scrollBottom: true });
registerServiceWorker();
