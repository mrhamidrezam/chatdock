import {
  createVideoJob,
  fetchModels,
  generateImages,
  generateSpeech,
  pollVideoJob,
  streamChat,
  testConnection,
  transcribeAudio
} from './api.js';
import { getFileExtensionForLang, highlightCode, normalizeLang } from './highlight.js';
import { applyDocumentDirection, getLang, setLang, t } from './i18n.js';
import { escapeHtml, renderMarkdown, splitThinking } from './markdown.js';
import { renderMathInElement } from './math.js';
import { extractPdfText } from './pdf.js';
import {
  IMAGE_SIZES,
  PROVIDERS,
  SYSTEM_PROMPT_PRESETS,
  TTS_VOICES,
  VIDEO_SECONDS,
  VIDEO_SIZES,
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

const SVG_PIN = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
const SVG_EDIT = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>';
const SVG_CLOSE = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
const SVG_FILE = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';

const state = loadState();
let pendingAttachments = [];
let editingMessageId = null;
let editingDraftProfileId = null;
let isUnsavedDraftProfile = false;
let draftFetchedModels = [];
let draftSystemPrompt = SYSTEM_PROMPT_PRESETS[0].prompt;
let abortController = null;
let isBusy = false;
let streamRenderQueued = false;
let streamingAssistantMsgId = null;
let mediaRecorder = null;
let recordedChunks = [];
let previewState = { code: '', lang: 'html' };

const el = (id) => document.getElementById(id);

function isProfileReady(profile) {
  if (!profile || !profile.baseUrl) return false;
  const preset = getProviderPreset(profile.providerId);
  if (isLocalUrl(profile.baseUrl) || !preset.requiresKey) return true;
  return Boolean((profile.apiKey || '').trim());
}

function showError(msg) {
  el('errorToastText').textContent = msg;
  el('errorToast').hidden = false;
}

function hideError() {
  el('errorToast').hidden = true;
}

function populateStaticSelects() {
  el('optImageSize').innerHTML = IMAGE_SIZES.map((s) => `<option value="${s}">${s}</option>`).join('');
  el('optVideoSize').innerHTML = VIDEO_SIZES.map((s) => `<option value="${s}">${s}</option>`).join('');
  el('optVideoSeconds').innerHTML = VIDEO_SECONDS.map((n) => `<option value="${n}">${n} ${escapeHtml(t('secondsUnit'))}</option>`).join('');
  el('optTtsVoice').innerHTML = TTS_VOICES.map((v) => `<option value="${v}">${v}</option>`).join('');
}

function updateTokenEstimate() {
  const estEl = el('composerTokenEst');
  if (!estEl) return;
  let totalChars = el('composerInput').value.length;
  for (const a of pendingAttachments) {
    if (a.kind === 'text' && a.text) totalChars += a.text.length;
  }
  const approx = Math.ceil(totalChars / 4);
  if (approx >= 100) {
    estEl.textContent = t('approxTokens', { count: approx.toLocaleString('en-US') });
    estEl.hidden = false;
  } else {
    estEl.hidden = true;
  }
}

function updateSendButtonState() {
  if (isBusy) return;
  const hasInput = Boolean(el('composerInput').value.trim()) || pendingAttachments.length > 0;
  el('btnSend').disabled = !hasInput;
  updateTokenEstimate();
}

function syncModeUi() {
  const mode = state.settings.mode || 'chat';
  const profile = getActiveProfile(state);
  const preset = getProviderPreset(profile?.providerId);

  document.querySelectorAll('.mode-tab').forEach((btn) => {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  const placeholders = {
    chat: 'placeholderChat',
    image: 'placeholderImage',
    video: 'placeholderVideo',
    audio: 'placeholderAudio'
  };
  el('composerInput').setAttribute('placeholder', t(placeholders[mode] || 'placeholderChat'));
  el('btnSend').textContent = mode === 'chat' ? t('send') : t('generate');

  el('modeOptionsBar').hidden = mode === 'chat';
  el('optsImage').hidden = mode !== 'image';
  el('optsVideo').hidden = mode !== 'video';
  el('optsAudio').hidden = mode !== 'audio';

  el('imageModelList').innerHTML = (preset.imageModels || []).map((m) => `<option value="${escapeHtml(m)}"></option>`).join('');
  el('videoModelList').innerHTML = (preset.videoModels || []).map((m) => `<option value="${escapeHtml(m)}"></option>`).join('');
  el('ttsModelList').innerHTML = (preset.ttsModels || []).map((m) => `<option value="${escapeHtml(m)}"></option>`).join('');

  el('optImageModel').value = profile?.imageModel || preset.imageModels?.[0] || 'gpt-image-1';
  el('optVideoModel').value = profile?.videoModel || preset.videoModels?.[0] || 'sora-2';
  el('optTtsModel').value = profile?.ttsModel || preset.ttsModels?.[0] || 'gpt-4o-mini-tts';

  el('optImageSize').value = state.settings.imageSize || '1024x1024';
  el('optImageCount').value = String(state.settings.imageCount || 1);
  el('optImageQuality').value = state.settings.imageQuality || 'auto';
  el('optVideoSize').value = state.settings.videoSize || '1280x720';
  el('optVideoSeconds').value = String(state.settings.videoSeconds || 4);
  el('optTtsVoice').value = state.settings.ttsVoice || 'alloy';
  el('optTtsSpeed').value = String(state.settings.ttsSpeed || 1);
}

function applyStaticI18n() {
  applyDocumentDirection(getLang());
  const isDark = state.settings.theme === 'dark';
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  el('themeIconMoon').hidden = isDark;
  el('themeIconSun').hidden = !isDark;

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', isDark ? '#121210' : '#FAF9F6');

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
  populateStaticSelects();
  populateSystemPresets();
  syncModeUi();
}

function populateSystemPresets() {
  const sel = el('systemPresetSelect');
  const currentPrompt = getActiveChat(state)?.systemPrompt ?? draftSystemPrompt;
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
  const sepTop = el('topbarPillSep');
  const modelTop = el('topbarModelName');
  const composerTag = el('composerModelTag');
  const endpointRow = el('welcomeEndpointRow');
  const keyBadge = el('welcomeKeyBadge');
  const sepEnd = el('welcomeEndpointSep');
  const banner = el('missingKeyBanner');
  const bannerText = el('missingKeyBannerText');
  const bannerBtn = el('btnWelcomeConfigure');

  if (!profile) {
    el('topbarProviderName').textContent = t('notConfigured');
    sepTop.hidden = true;
    modelTop.hidden = true;
    composerTag.hidden = true;
    el('topbarStatusDot').className = 'dot-status';
    el('sidebarStatusDot').className = 'dot-status';
    endpointRow.hidden = true;
    bannerText.textContent = t('setupPrompt');
    bannerBtn.textContent = t('setupCta');
    banner.hidden = false;
    return;
  }

  const activeModel = (chat?.model || profile.model || 'model').trim();
  const ready = isProfileReady(profile);
  const isLocal = isLocalUrl(profile.baseUrl || '');

  el('topbarProviderName').textContent = profile.name || 'Provider';
  sepTop.hidden = false;
  modelTop.hidden = false;
  modelTop.textContent = activeModel;
  composerTag.hidden = false;
  composerTag.textContent = profile.name || 'Provider';

  const dotCls = ready ? 'dot-status ready' : 'dot-status warn';
  el('topbarStatusDot').className = dotCls;
  el('sidebarStatusDot').className = dotCls;
  el('welcomeStatusDot').className = dotCls;

  endpointRow.hidden = false;
  el('welcomeEndpoint').textContent = profile.baseUrl || '—';

  if (isLocal && !(profile.apiKey || '').trim()) {
    keyBadge.textContent = t('localNoKeyBadge');
    keyBadge.hidden = false;
    sepEnd.hidden = false;
  } else if (ready) {
    keyBadge.textContent = t('keyReadyBadge');
    keyBadge.hidden = false;
    sepEnd.hidden = false;
  } else {
    keyBadge.textContent = '';
    keyBadge.hidden = true;
    sepEnd.hidden = true;
  }

  if (ready) {
    banner.hidden = true;
  } else {
    bannerText.textContent = t('missingKeyNotice');
    bannerBtn.textContent = t('configureProviderCta');
    banner.hidden = false;
  }
}

function renderSidebar() {
  const query = el('chatSearch').value.trim().toLowerCase();
  const container = el('chatList');
  const activeChat = getActiveChat(state);

  const filtered = [...state.chats]
    .filter((c) => Array.isArray(c?.messages) && c.messages.length > 0)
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
              `<button type="button" class="tiny-btn" data-chat-act="pin" title="${escapeHtml(c.pinned ? t('unpin') : t('pin'))}">${SVG_PIN}</button>` +
              `<button type="button" class="tiny-btn" data-chat-act="rename" title="${escapeHtml(t('rename'))}">${SVG_EDIT}</button>` +
              `<button type="button" class="tiny-btn danger" data-chat-act="delete" title="${escapeHtml(t('delete'))}">${SVG_CLOSE}</button>` +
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
  if (msg.usage?.total_tokens) parts.push(`${msg.usage.total_tokens} ${t('tokensUnit')}`);
  return parts.join(' • ');
}

function renderMediaItems(msg) {
  const items = Array.isArray(msg.media) ? msg.media : [];
  if (!items.length) return '';

  const imgItems = items.filter((m) => m.kind === 'image' && m.url);
  const vidItems = items.filter((m) => m.kind === 'video');
  const audItems = items.filter((m) => m.kind === 'audio' && m.url);
  let html = '';

  if (imgItems.length) {
    html += `<div class="media-gallery">` +
      imgItems
        .map(
          (img, idx) =>
            `<figure class="media-card">` +
              `<img src="${escapeHtml(img.url)}" alt="${escapeHtml(img.revisedPrompt || 'Generated image')}" loading="lazy" />` +
              (img.revisedPrompt ? `<figcaption class="media-revised" dir="auto">${escapeHtml(img.revisedPrompt)}</figcaption>` : '') +
              `<div class="media-card-foot">` +
                `<span>#${idx + 1}</span>` +
                `<div class="media-card-actions">` +
                  `<a class="btn btn-surface btn-xs" href="${escapeHtml(img.url)}" target="_blank" rel="noopener">${escapeHtml(t('openImage'))}</a>` +
                  `<a class="btn btn-primary btn-xs" href="${escapeHtml(img.url)}" download="chatdock-image-${idx + 1}.png">${escapeHtml(t('downloadImage'))}</a>` +
                `</div>` +
              `</div>` +
            `</figure>`
        )
        .join('') +
      `</div>`;
  }

  for (const vid of vidItems) {
    if (vid.url) {
      html +=
        `<div class="media-card" style="margin-top:8px">` +
          `<video src="${escapeHtml(vid.url)}" controls playsinline preload="metadata"></video>` +
          `<div class="media-card-foot">` +
            `<span>${escapeHtml(t('videoCompleted'))}</span>` +
            `<a class="btn btn-primary btn-xs" href="${escapeHtml(vid.url)}" download="chatdock-video.mp4">${escapeHtml(t('downloadVideo'))}</a>` +
          `</div>` +
        `</div>`;
    } else if (vid.jobId) {
      const pct = Math.max(5, Math.min(100, Number(vid.progress) || (vid.status === 'queued' ? 12 : 40)));
      const label = vid.status === 'queued' ? t('videoQueued') : t('videoProcessing');
      html +=
        `<div class="video-job-box" style="margin-top:8px">` +
          `<div class="video-job-top">` +
            `<span class="media-pending"><span class="spinner"></span>${escapeHtml(label)}${vid.progress ? ` (${vid.progress}%)` : ''}</span>` +
            `<button type="button" class="btn btn-surface btn-xs" data-video-poll="${escapeHtml(vid.jobId)}" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(t('checkVideoStatus'))}</button>` +
          `</div>` +
          `<div class="video-progress-track"><div class="video-progress-bar" style="width:${pct}%"></div></div>` +
          `<small class="hint">${escapeHtml(t('videoPollingHint'))} <code dir="ltr">${escapeHtml(vid.jobId)}</code></small>` +
        `</div>`;
    }
  }

  for (const aud of audItems) {
    html +=
      `<div class="media-card" style="margin-top:8px">` +
        `<div class="media-audio-wrap">` +
          `<audio src="${escapeHtml(aud.url)}" controls preload="metadata"></audio>` +
        `</div>` +
        `<div class="media-card-foot">` +
          `<span>${escapeHtml(t('modeAudio'))}</span>` +
          `<a class="btn btn-primary btn-xs" href="${escapeHtml(aud.url)}" download="chatdock-speech.mp3">${escapeHtml(t('downloadAudio'))}</a>` +
        `</div>` +
      `</div>`;
  }

  return html;
}

function modeBadgeLabel(mode) {
  if (mode === 'image') return t('modeImage');
  if (mode === 'video') return t('modeVideo');
  if (mode === 'audio') return t('modeAudio');
  return '';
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
      const isLive = isBusy && msg.id === streamingAssistantMsgId;
      const roleLabel = isUser ? t('you') : t('assistant');
      const modeTag = msg.mode && msg.mode !== 'chat' ? `<span class="msg-mode-tag">${escapeHtml(modeBadgeLabel(msg.mode))}</span>` : '';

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
                  : `<span class="file-chip">${SVG_FILE}${escapeHtml(a.name)}</span>`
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
            if (split.content) {
              const mdLabels = { copy: t('copy'), preview: t('preview'), download: t('downloadCode') };
              bodyHtml += `<div class="msg-content">${renderMarkdown(split.content, mdLabels)}${isLive && msg.mode === 'chat' ? '<span class="stream-cursor"></span>' : ''}</div>`;
            } else if (isLive && msg.mode === 'chat') {
              bodyHtml += `<div class="msg-content"><span class="stream-cursor"></span></div>`;
            } else if (isLive && msg.mode === 'image') {
              bodyHtml += `<div class="media-pending"><span class="spinner"></span>${escapeHtml(t('generatingImage'))}</div>`;
            } else if (isLive && msg.mode === 'audio') {
              bodyHtml += `<div class="media-pending"><span class="spinner"></span>${escapeHtml(t('generatingAudio'))}</div>`;
            } else if (isLive && msg.mode === 'video' && !msg.media?.length) {
              bodyHtml += `<div class="media-pending"><span class="spinner"></span>${escapeHtml(t('videoQueued'))}</div>`;
            }
            bodyHtml += renderMediaItems(msg);
          }
        }
      }

      const metaLine = !isUser ? buildMetaLine(msg) : '';
      const canRegen = !isUser && (!msg.mode || msg.mode === 'chat');
      const actions =
        `<div class="msg-actions">` +
          `<button type="button" class="act-btn" data-msg-act="copy" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(t('copy'))}</button>` +
          (isUser && (!msg.mode || msg.mode === 'chat')
            ? `<button type="button" class="act-btn" data-msg-act="edit" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(t('edit'))}</button>`
            : '') +
          (canRegen
            ? `<button type="button" class="act-btn" data-msg-act="regen" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(t('regenerate'))}</button>`
            : '') +
          `<button type="button" class="act-btn" data-msg-act="fork" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(t('forkChat'))}</button>` +
          `<button type="button" class="act-btn danger" data-msg-act="delete" data-msg-id="${escapeHtml(msg.id)}">${escapeHtml(t('delete'))}</button>` +
        `</div>`;

      return (
        `<article class="msg-row ${isUser ? 'user' : 'assistant'}" data-msg-index="${idx}">` +
          `<div class="msg-head"><span class="msg-role">${escapeHtml(roleLabel)}</span>${modeTag}</div>` +
          `<div class="msg-bubble${msg.error ? ' error' : ''}">${bodyHtml}</div>` +
          `<div class="msg-footer">${metaLine ? `<span class="msg-meta">${escapeHtml(metaLine)}</span>` : ''}${isLive ? '' : actions}</div>` +
        `</article>`
      );
    })
    .join('');

  if (scrollBottom || nearBottom) viewport.scrollTop = viewport.scrollHeight;
  renderMathInElement(list);
  updateScrollBottomButton();
}

function updateScrollBottomButton() {
  const viewport = el('chatViewport');
  const btn = el('btnScrollBottom');
  if (!viewport || !btn) return;
  const distance = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
  btn.hidden = distance <= 160;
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
          (a.kind === 'image' ? `<img src="${escapeHtml(a.dataUrl)}" alt="" />` : SVG_FILE) +
          `<span>${escapeHtml(a.name)}</span>` +
          `<button type="button" class="att-remove" data-att-remove="${idx}" aria-label="${escapeHtml(t('attachmentRemoved'))}">${SVG_CLOSE}</button>` +
        `</span>`
    )
    .join('');
}

function renderQuickModelList() {
  const activeProfile = getActiveProfile(state);
  const modelSection = el('quickModelSection');
  const modelListEl = el('quickModelList');
  if (!activeProfile) {
    modelSection.hidden = true;
    modelListEl.innerHTML = '';
    return;
  }

  modelSection.hidden = false;
  const preset = getProviderPreset(activeProfile.providerId);
  const chat = getActiveChat(state);
  const currentModel = (chat?.model || activeProfile.model || '').trim();
  const pool = [...new Set([...(activeProfile.models || []), ...(preset.defaultModels || []), currentModel].filter(Boolean))];
  const query = el('quickModelSearch').value.trim();
  const qLow = query.toLowerCase();
  const filtered = qLow ? pool.filter((m) => m.toLowerCase().includes(qLow)) : pool;

  let html = filtered
    .slice(0, 120)
    .map(
      (m) =>
        `<button type="button" class="popover-model-btn${m === currentModel ? ' active' : ''}" data-quick-model="${escapeHtml(m)}">` +
          `<span>${escapeHtml(m)}</span>` +
          (m === currentModel ? '<span class="dot-status ready"></span>' : '') +
        `</button>`
    )
    .join('');

  if (query && !pool.some((m) => m.toLowerCase() === qLow)) {
    html =
      `<button type="button" class="popover-model-btn" data-quick-model="${escapeHtml(query)}">` +
        `<span>${escapeHtml(t('useCustomModel', { model: query }))}</span>` +
      `</button>` +
      html;
  }

  modelListEl.innerHTML = html || `<div class="empty-list">—</div>`;
}

function selectModelQuick(modelId) {
  const clean = String(modelId || '').trim();
  const activeProfile = getActiveProfile(state);
  if (!clean || !activeProfile) return;
  activeProfile.model = clean;
  if (!Array.isArray(activeProfile.models)) activeProfile.models = [];
  if (!activeProfile.models.includes(clean)) activeProfile.models.unshift(clean);
  const chat = getActiveChat(state);
  if (chat) {
    chat.profileId = activeProfile.id;
    chat.model = clean;
  }
  el('quickModelSearch').value = '';
  el('quickSwitchMenu').hidden = true;
  saveState(state);
  renderTopbarAndWelcome();
}

function renderQuickSwitchMenu() {
  renderQuickModelList();
  const list = el('quickSwitchList');
  if (!state.profiles.length) {
    list.innerHTML = `<div class="empty-list">${escapeHtml(t('noSavedProfiles'))}</div>`;
    return;
  }
  const activeProfile = getActiveProfile(state);
  const activeChat = getActiveChat(state);
  const currentModel = activeChat?.model || activeProfile?.model;

  list.innerHTML = state.profiles
    .map((p) => {
      const ready = isProfileReady(p);
      const isActive = p.id === activeProfile?.id;
      const dot = ready ? 'dot-status ready' : 'dot-status warn';
      return (
        `<button type="button" class="popover-item${isActive ? ' active' : ''}" data-quick-profile="${escapeHtml(p.id)}">` +
          `<div class="popover-item-top"><span>${escapeHtml(p.name)}</span><span class="${dot}"></span></div>` +
          `<div class="popover-item-sub">${escapeHtml(p.model || currentModel || '—')} · ${escapeHtml(p.baseUrl || '')}</div>` +
        `</button>`
      );
    })
    .join('');
}

function syncDrawerFields() {
  const chat = getActiveChat(state);
  const profile = getActiveProfile(state);
  el('systemPromptInput').value = chat ? (chat.systemPrompt || '') : draftSystemPrompt;
  el('paramTemp').value = String(state.settings.temperature);
  el('paramTempVal').textContent = Number(state.settings.temperature).toFixed(2);
  el('paramTopP').value = String(state.settings.topP);
  el('paramTopPVal').textContent = Number(state.settings.topP).toFixed(2);
  el('paramMaxTokens').value = String(state.settings.maxTokens);
  el('paramContext').value = String(state.settings.contextWindow);
  el('paramSttModel').value = profile?.sttModel || state.settings.sttModel || 'whisper-1';
  el('paramStream').checked = state.settings.stream !== false;
  const hasMessages = Boolean(chat?.messages?.length);
  el('btnExportMd').disabled = !hasMessages;
  el('btnExportChatJson').disabled = !hasMessages;
  populateSystemPresets();
}

function renderAll({ scrollBottom = false } = {}) {
  renderTopbarAndWelcome();
  renderSidebar();
  renderMessages({ scrollBottom });
  renderAttachments();
  syncDrawerFields();
  syncModeUi();
  updateSendButtonState();
}

function autoGrowComposer() {
  const input = el('composerInput');
  input.style.height = 'auto';
  const nextHeight = Math.min(input.scrollHeight, 200);
  input.style.height = `${nextHeight}px`;
  input.style.overflowY = input.scrollHeight > 200 ? 'auto' : 'hidden';
}

function setBusyUi(active) {
  isBusy = active;
  el('btnSend').hidden = active;
  el('btnStop').hidden = !active;
  el('composerInput').disabled = active;
  if (!active) updateSendButtonState();
}

function scheduleStreamRender() {
  if (streamRenderQueued) return;
  streamRenderQueued = true;
  requestAnimationFrame(() => {
    streamRenderQueued = false;
    renderMessages({ scrollBottom: false });
  });
}

async function runChatGeneration(chat, assistantMsg) {
  const profile = getActiveProfile(state);
  if (!profile) return;

  hideError();
  setBusyUi(true);
  streamingAssistantMsgId = assistantMsg.id;
  abortController = new AbortController();

  const contextLimit = Math.max(2, Number(state.settings.contextWindow) || 20);
  const priorMessages = chat.messages
    .filter((m) => m.id !== assistantMsg.id && !m.error && (!m.mode || m.mode === 'chat'))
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
    if (res.generatedImages?.length) {
      assistantMsg.media = res.generatedImages.map((url) => ({ kind: 'image', url }));
    }
  } catch (err) {
    if (err?.name !== 'AbortError') {
      const msgText = err?.message || String(err);
      assistantMsg.error = msgText;
      showError(msgText);
    }
  } finally {
    abortController = null;
    streamingAssistantMsgId = null;
    setBusyUi(false);
    chat.updatedAt = Date.now();
    saveState(state);
    renderSidebar();
    renderMessages({ scrollBottom: true });
    el('composerInput').focus();
  }
}

async function runImageGeneration(chat, assistantMsg, prompt, refImage) {
  const profile = getActiveProfile(state);
  const model = el('optImageModel').value.trim() || profile.imageModel || 'gpt-image-1';
  profile.imageModel = model;

  hideError();
  setBusyUi(true);
  streamingAssistantMsgId = assistantMsg.id;
  abortController = new AbortController();
  assistantMsg.model = model;
  renderMessages({ scrollBottom: true });

  try {
    const res = await generateImages({
      profile,
      model,
      prompt,
      size: el('optImageSize').value,
      n: Number(el('optImageCount').value) || 1,
      quality: el('optImageQuality').value,
      referenceImage: refImage,
      signal: abortController.signal
    });
    assistantMsg.media = res.images.map((img) => ({
      kind: 'image',
      url: img.url,
      revisedPrompt: img.revisedPrompt || ''
    }));
    assistantMsg.latencyMs = res.latencyMs;
    assistantMsg.model = res.model;
  } catch (err) {
    if (err?.name !== 'AbortError') {
      assistantMsg.error = err?.message || String(err);
      showError(assistantMsg.error);
    }
  } finally {
    abortController = null;
    streamingAssistantMsgId = null;
    setBusyUi(false);
    chat.updatedAt = Date.now();
    saveState(state);
    renderSidebar();
    renderMessages({ scrollBottom: true });
    el('composerInput').focus();
  }
}

async function runVideoPolling(chat, assistantMsg, jobId) {
  const profile = getActiveProfile(state);
  setBusyUi(true);
  streamingAssistantMsgId = assistantMsg.id;
  abortController = new AbortController();

  try {
    const done = await pollVideoJob({
      profile,
      jobId,
      signal: abortController.signal,
      onStatus: ({ status, progress }) => {
        assistantMsg.media = [{ kind: 'video', jobId, status, progress, url: '' }];
        scheduleStreamRender();
      }
    });
    assistantMsg.media = [{ kind: 'video', jobId, status: 'completed', progress: 100, url: done.videoUrl }];
    assistantMsg.latencyMs = done.latencyMs;
  } catch (err) {
    if (err?.name !== 'AbortError') {
      assistantMsg.error = err?.message || String(err);
      showError(assistantMsg.error);
    }
  } finally {
    abortController = null;
    streamingAssistantMsgId = null;
    setBusyUi(false);
    chat.updatedAt = Date.now();
    saveState(state);
    renderMessages({ scrollBottom: true });
  }
}

async function runVideoGeneration(chat, assistantMsg, prompt, refImage) {
  const profile = getActiveProfile(state);
  const model = el('optVideoModel').value.trim() || profile.videoModel || 'sora-2';
  profile.videoModel = model;

  hideError();
  setBusyUi(true);
  streamingAssistantMsgId = assistantMsg.id;
  abortController = new AbortController();
  assistantMsg.model = model;
  renderMessages({ scrollBottom: true });

  try {
    const job = await createVideoJob({
      profile,
      model,
      prompt,
      size: el('optVideoSize').value,
      seconds: Number(el('optVideoSeconds').value) || 4,
      referenceImage: refImage,
      signal: abortController.signal
    });
    assistantMsg.media = [{ kind: 'video', jobId: job.id, status: job.status, progress: job.progress, url: '' }];
    saveState(state);
    renderMessages({ scrollBottom: true });
    await runVideoPolling(chat, assistantMsg, job.id);
  } catch (err) {
    if (err?.name !== 'AbortError') {
      assistantMsg.error = err?.message || String(err);
      showError(assistantMsg.error);
    }
    abortController = null;
    streamingAssistantMsgId = null;
    setBusyUi(false);
    chat.updatedAt = Date.now();
    saveState(state);
    renderMessages({ scrollBottom: true });
  }
}

async function runAudioGeneration(chat, assistantMsg, text) {
  const profile = getActiveProfile(state);
  const model = el('optTtsModel').value.trim() || profile.ttsModel || 'gpt-4o-mini-tts';
  profile.ttsModel = model;

  hideError();
  setBusyUi(true);
  streamingAssistantMsgId = assistantMsg.id;
  abortController = new AbortController();
  assistantMsg.model = model;
  renderMessages({ scrollBottom: true });

  try {
    const res = await generateSpeech({
      profile,
      model,
      input: text,
      voice: el('optTtsVoice').value,
      speed: Number(el('optTtsSpeed').value) || 1.0,
      signal: abortController.signal
    });
    assistantMsg.media = [{ kind: 'audio', url: res.audioUrl }];
    assistantMsg.latencyMs = res.latencyMs;
    assistantMsg.model = res.model;
  } catch (err) {
    if (err?.name !== 'AbortError') {
      assistantMsg.error = err?.message || String(err);
      showError(assistantMsg.error);
    }
  } finally {
    abortController = null;
    streamingAssistantMsgId = null;
    setBusyUi(false);
    chat.updatedAt = Date.now();
    saveState(state);
    renderSidebar();
    renderMessages({ scrollBottom: true });
    el('composerInput').focus();
  }
}

async function handleSend() {
  if (isBusy) return;
  const input = el('composerInput');
  const text = input.value.trim();
  if (!text && !pendingAttachments.length) return;

  const profile = getActiveProfile(state);
  if (!profile || !isProfileReady(profile)) {
    showError(profile ? t('errEmptyKey') : t('setupPrompt'));
    openProviderModal(profile?.id);
    return;
  }

  let chat = getActiveChat(state);
  if (!chat) {
    chat = createChat({
      profileId: profile.id,
      model: profile.model,
      systemPrompt: draftSystemPrompt
    });
    state.chats.unshift(chat);
    state.activeChatId = chat.id;
  }

  const mode = state.settings.mode || 'chat';
  chat.profileId = profile.id;
  chat.model = chat.model || profile.model;

  if (!chat.title && text) {
    chat.title = text.replace(/\s+/g, ' ').slice(0, 48);
  }

  const currentAttachments = [...pendingAttachments];
  const refImage = currentAttachments.find((a) => a.kind === 'image' && a.dataUrl) || null;
  const userMsg = makeMessage('user', text, { mode, attachments: currentAttachments });
  const assistantMsg = makeMessage('assistant', '', { mode, model: chat.model });

  chat.messages.push(userMsg, assistantMsg);
  chat.updatedAt = Date.now();

  input.value = '';
  pendingAttachments = [];
  autoGrowComposer();
  renderAttachments();
  updateSendButtonState();
  saveState(state);
  renderSidebar();

  if (mode === 'image') await runImageGeneration(chat, assistantMsg, text, refImage);
  else if (mode === 'video') await runVideoGeneration(chat, assistantMsg, text, refImage);
  else if (mode === 'audio') await runAudioGeneration(chat, assistantMsg, text);
  else await runChatGeneration(chat, assistantMsg);
}

/* Microphone STT */
async function toggleMicRecording() {
  const btn = el('btnMic');
  const statusEl = el('micStatusText');

  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    showError(t('micUnsupported'));
    return;
  }

  const profile = getActiveProfile(state);
  if (!profile || !isProfileReady(profile)) {
    showError(profile ? t('errEmptyKey') : t('setupPrompt'));
    openProviderModal(profile?.id);
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
    };
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach((tr) => tr.stop());
      btn.classList.remove('recording');
      btn.setAttribute('title', t('micStart'));
      statusEl.hidden = false;
      statusEl.textContent = t('micTranscribing');
      try {
        const mime = mediaRecorder?.mimeType || 'audio/webm';
        const blob = new Blob(recordedChunks, { type: mime });
        const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
        const sttModel = el('paramSttModel').value.trim() || profile.sttModel || 'whisper-1';
        const res = await transcribeAudio({ profile, model: sttModel, audioBlob: blob, filename: `voice.${ext}` });
        if (res.text) {
          const inp = el('composerInput');
          inp.value = `${inp.value ? `${inp.value.trim()} ` : ''}${res.text}`;
          autoGrowComposer();
          updateSendButtonState();
          inp.focus();
        }
      } catch (err) {
        showError(err?.message || String(err));
      } finally {
        statusEl.hidden = true;
        statusEl.textContent = '';
        mediaRecorder = null;
        recordedChunks = [];
      }
    };
    mediaRecorder.start();
    btn.classList.add('recording');
    btn.setAttribute('title', t('micStop'));
    statusEl.hidden = false;
    statusEl.textContent = t('micStop');
  } catch (err) {
    showError(err?.message || String(err));
  }
}

/* Attachments */
async function processFiles(fileList) {
  const statusEl = el('micStatusText');
  for (const file of Array.from(fileList || [])) {
    const lower = (file.name || '').toLowerCase();
    const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.')) : '';
    const isPdf = file.type === 'application/pdf' || ext === '.pdf';

    if (!isPdf && file.size > MAX_ATTACHMENT_BYTES) {
      showError(t('fileTooLarge'));
      continue;
    }
    if (isPdf && file.size > 15 * 1024 * 1024) {
      showError(t('fileTooLarge'));
      continue;
    }

    if (isPdf) {
      statusEl.hidden = false;
      statusEl.textContent = t('readingPdf');
      try {
        const res = await extractPdfText(file);
        if (!res.text) {
          showError(`${file.name}: ${t('pdfError')}`);
        } else {
          const suffix = res.truncated ? ` (${res.pagesExtracted}/${res.totalPages}p)` : ` (${res.pagesExtracted}p)`;
          pendingAttachments.push({ kind: 'text', name: `${file.name}${suffix}`, text: res.text });
        }
      } catch (err) {
        showError(`${t('pdfError')}: ${err?.message || file.name}`);
      } finally {
        statusEl.hidden = true;
        statusEl.textContent = '';
      }
    } else if (file.type.startsWith('image/')) {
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
  updateSendButtonState();
}

/* Sandboxed HTML/SVG Live Preview Modal */
function openPreviewModal(rawCode, rawLang) {
  const lang = normalizeLang(rawLang);
  previewState = { code: String(rawCode || ''), lang };
  el('previewLangBadge').textContent = lang;
  const frame = el('previewFrame');

  if (lang === 'svg') {
    frame.setAttribute('sandbox', '');
    frame.srcdoc =
      `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#fff;padding:16px;box-sizing:border-box}svg{max-width:100%;max-height:100%}</style></head><body>${previewState.code}</body></html>`;
  } else {
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.srcdoc = previewState.code;
  }

  el('previewSourceCode').innerHTML = highlightCode(previewState.code, lang);
  frame.hidden = false;
  el('previewSourcePre').hidden = true;
  el('btnPreviewRendered').classList.add('active');
  el('btnPreviewSource').classList.remove('active');
  el('previewModalBackdrop').hidden = false;
}

function closePreviewModal() {
  el('previewModalBackdrop').hidden = true;
  el('previewFrame').srcdoc = '';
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
  if (!state.profiles.length) {
    el('profileList').innerHTML = `<div class="empty-list">${escapeHtml(t('noSavedProfiles'))}</div>`;
    return;
  }
  const activeId = state.activeProfileId;
  el('profileList').innerHTML = state.profiles
    .map((p) => {
      const ready = isProfileReady(p);
      const cls = [
        'profile-item',
        !isUnsavedDraftProfile && p.id === editingDraftProfileId ? 'selected' : '',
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
  el('modelDatalist').innerHTML = (models || []).map((m) => `<option value="${escapeHtml(m)}"></option>`).join('');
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

function loadProfileIntoForm(profile, { unsaved = false } = {}) {
  editingDraftProfileId = profile.id;
  isUnsavedDraftProfile = unsaved;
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
  el('btnDupProfile').hidden = unsaved;
  el('btnDelProfile').hidden = unsaved;
  setProviderStatus('');
}

function readDraftFromForm() {
  const existing = state.profiles.find((p) => p.id === editingDraftProfileId);
  const providerId = el('providerForm').dataset.providerId || 'custom';
  const preset = getProviderPreset(providerId);
  return {
    id: editingDraftProfileId,
    providerId,
    name: el('pfName').value.trim() || 'Custom Provider',
    protocol: el('pfProtocol').value === 'anthropic' ? 'anthropic' : 'openai',
    baseUrl: normalizeBaseUrl(el('pfBaseUrl').value),
    apiKey: el('pfApiKey').value.trim(),
    keyStorage: el('pfKeyStorage').value === 'session' ? 'session' : 'local',
    model: el('pfModel').value.trim(),
    models: [...new Set([el('pfModel').value.trim(), ...draftFetchedModels].filter(Boolean))],
    imageModel: existing?.imageModel || preset.imageModels?.[0] || '',
    videoModel: existing?.videoModel || preset.videoModels?.[0] || '',
    ttsModel: existing?.ttsModel || preset.ttsModels?.[0] || '',
    sttModel: existing?.sttModel || preset.sttModel || 'whisper-1',
    customHeaders: el('pfHeaders').value.trim()
  };
}

function openProviderModal(profileId) {
  el('quickSwitchMenu').hidden = true;
  el('providerModalBackdrop').hidden = false;
  if (!state.profiles.length) {
    loadProfileIntoForm(createDefaultProfile('custom'), { unsaved: true });
    return;
  }
  const target = state.profiles.find((p) => p.id === profileId) || getActiveProfile(state);
  loadProfileIntoForm(target, { unsaved: false });
}

function closeProviderModal() {
  el('providerModalBackdrop').hidden = true;
  setProviderStatus('');
}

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
  const current = getActiveChat(state);
  el('sidebar').classList.remove('mobile-open');
  el('sidebarBackdrop').hidden = true;
  editingMessageId = null;

  // Standard UX: if already on an empty draft, never create duplicate empty chats.
  if (!current || !current.messages?.length) {
    el('composerInput').focus();
    return;
  }

  draftSystemPrompt = current.systemPrompt || draftSystemPrompt;
  state.activeChatId = '';
  saveState(state);
  renderAll({ scrollBottom: false });
  el('composerInput').focus();
}

function bindEvents() {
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
      if (act === 'pin') chat.pinned = !chat.pinned;
      else if (act === 'rename') {
        const next = window.prompt(t('renamePrompt'), chat.title || t('defaultChatTitle'));
        if (next && next.trim()) chat.title = next.trim();
      } else if (act === 'delete') {
        if (!window.confirm(t('confirmDeleteChat'))) return;
        state.chats = state.chats.filter((c) => c.id !== chatId);
        if (state.activeChatId === chatId) state.activeChatId = '';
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

  // Quick switch
  el('btnQuickSwitch').addEventListener('click', (ev) => {
    ev.stopPropagation();
    const menu = el('quickSwitchMenu');
    if (menu.hidden) {
      el('quickModelSearch').value = '';
      renderQuickSwitchMenu();
      menu.hidden = false;
      if (getActiveProfile(state)) {
        setTimeout(() => el('quickModelSearch').focus(), 20);
      }
    } else menu.hidden = true;
  });
  el('quickModelSearch').addEventListener('input', renderQuickModelList);
  el('quickModelSearch').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const typed = ev.target.value.trim();
      if (typed) selectModelQuick(typed);
    }
  });
  el('quickModelList').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-quick-model]');
    if (!btn) return;
    selectModelQuick(btn.dataset.quickModel);
  });
  el('quickRefreshModels').addEventListener('click', async () => {
    const activeProfile = getActiveProfile(state);
    if (!activeProfile) return;
    const btn = el('quickRefreshModels');
    btn.disabled = true;
    btn.textContent = '...';
    try {
      const models = await fetchModels(activeProfile);
      activeProfile.models = models;
      saveState(state);
      renderQuickModelList();
    } catch (err) {
      showError(`${t('modelsFetchError')}: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = t('refreshModels');
    }
  });
  el('chatViewport').addEventListener('scroll', updateScrollBottomButton);
  el('btnScrollBottom').addEventListener('click', () => {
    const vp = el('chatViewport');
    vp.scrollTo({ top: vp.scrollHeight, behavior: 'smooth' });
  });
  el('btnQuickManage').addEventListener('click', () => openProviderModal(state.activeProfileId));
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
    syncModeUi();
  });
  document.addEventListener('click', (ev) => {
    if (!ev.target.closest('.switcher-wrap')) el('quickSwitchMenu').hidden = true;
  });

  // Theme & Lang
  el('btnTheme').addEventListener('click', () => {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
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

  // Mode switcher & options
  el('modeSwitcher').addEventListener('click', (ev) => {
    const tab = ev.target.closest('.mode-tab');
    if (!tab) return;
    state.settings.mode = tab.dataset.mode;
    saveState(state);
    syncModeUi();
  });
  el('optImageModel').addEventListener('change', (ev) => {
    const p = getActiveProfile(state);
    if (p) { p.imageModel = ev.target.value.trim(); saveState(state); }
  });
  el('optImageSize').addEventListener('change', (ev) => {
    state.settings.imageSize = ev.target.value;
    saveState(state);
  });
  el('optImageCount').addEventListener('change', (ev) => {
    state.settings.imageCount = Number(ev.target.value) || 1;
    saveState(state);
  });
  el('optImageQuality').addEventListener('change', (ev) => {
    state.settings.imageQuality = ev.target.value;
    saveState(state);
  });
  el('optVideoModel').addEventListener('change', (ev) => {
    const p = getActiveProfile(state);
    if (p) { p.videoModel = ev.target.value.trim(); saveState(state); }
  });
  el('optVideoSize').addEventListener('change', (ev) => {
    state.settings.videoSize = ev.target.value;
    saveState(state);
  });
  el('optVideoSeconds').addEventListener('change', (ev) => {
    state.settings.videoSeconds = Number(ev.target.value) || 4;
    saveState(state);
  });
  el('optTtsModel').addEventListener('change', (ev) => {
    const p = getActiveProfile(state);
    if (p) { p.ttsModel = ev.target.value.trim(); saveState(state); }
  });
  el('optTtsVoice').addEventListener('change', (ev) => {
    state.settings.ttsVoice = ev.target.value;
    saveState(state);
  });
  el('optTtsSpeed').addEventListener('change', (ev) => {
    state.settings.ttsSpeed = Number(ev.target.value) || 1;
    saveState(state);
  });

  // Modals & Drawers
  el('btnOpenProviders').addEventListener('click', () => openProviderModal(state.activeProfileId));
  el('btnWelcomeConfigure').addEventListener('click', () => openProviderModal(state.activeProfileId));
  el('btnOpenBackup').addEventListener('click', openDrawer);
  el('btnDrawer').addEventListener('click', openDrawer);
  el('btnCloseDrawer').addEventListener('click', closeDrawer);
  el('drawerBackdrop').addEventListener('click', closeDrawer);

  // Composer
  const input = el('composerInput');
  input.addEventListener('input', () => {
    autoGrowComposer();
    updateSendButtonState();
  });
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
  el('btnMic').addEventListener('click', toggleMicRecording);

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
    updateSendButtonState();
  });

  // Drag & drop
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

  // Messages list actions
  el('messagesList').addEventListener('click', async (ev) => {
    const codePreviewBtn = ev.target.closest('[data-code-preview]');
    if (codePreviewBtn) {
      const codeEl = codePreviewBtn.closest('.md-code-block')?.querySelector('code');
      const code = codeEl?.textContent || '';
      const lang = codePreviewBtn.dataset.codeLang || codeEl?.dataset.lang || 'html';
      openPreviewModal(code, lang);
      return;
    }

    const codeDownloadBtn = ev.target.closest('[data-code-download]');
    if (codeDownloadBtn) {
      const codeEl = codeDownloadBtn.closest('.md-code-block')?.querySelector('code');
      const code = codeEl?.textContent || '';
      const lang = codeDownloadBtn.dataset.codeLang || codeEl?.dataset.lang || 'txt';
      downloadText(`snippet.${getFileExtensionForLang(lang)}`, code, 'text/plain;charset=utf-8');
      return;
    }

    const codeCopyBtn = ev.target.closest('[data-code-copy]');
    if (codeCopyBtn) {
      const code = codeCopyBtn.closest('.md-code-block')?.querySelector('code')?.textContent || '';
      await navigator.clipboard.writeText(code);
      codeCopyBtn.textContent = t('copied');
      setTimeout(() => { codeCopyBtn.textContent = t('copy'); }, 1400);
      return;
    }

    const pollBtn = ev.target.closest('[data-video-poll]');
    if (pollBtn) {
      const chat = getActiveChat(state);
      const msg = chat?.messages.find((m) => m.id === pollBtn.dataset.msgId);
      if (msg && !isBusy) await runVideoPolling(chat, msg, pollBtn.dataset.videoPoll);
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
      const assistantMsg = makeMessage('assistant', '', { mode: 'chat', model: chat.model });
      chat.messages.push(assistantMsg);
      editingMessageId = null;
      saveState(state);
      await runChatGeneration(chat, assistantMsg);
    } else if (act === 'regen' && idx >= 0) {
      chat.messages = chat.messages.slice(0, idx);
      const assistantMsg = makeMessage('assistant', '', { mode: 'chat', model: chat.model });
      chat.messages.push(assistantMsg);
      saveState(state);
      await runChatGeneration(chat, assistantMsg);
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
    draftSystemPrompt = preset.prompt;
    const chat = getActiveChat(state);
    if (chat) { chat.systemPrompt = preset.prompt; saveState(state); }
  });
  el('systemPromptInput').addEventListener('input', (ev) => {
    draftSystemPrompt = ev.target.value;
    const chat = getActiveChat(state);
    if (chat) { chat.systemPrompt = ev.target.value; saveState(state); }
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
  el('paramSttModel').addEventListener('change', (ev) => {
    const val = ev.target.value.trim() || 'whisper-1';
    const p = getActiveProfile(state);
    if (p) p.sttModel = val;
    state.settings.sttModel = val;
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
    loadProfileIntoForm(createDefaultProfile('custom'), { unsaved: true });
    el('pfBaseUrl').focus();
  });
  el('btnDupProfile').addEventListener('click', () => {
    const draft = readDraftFromForm();
    const copy = createDefaultProfile(draft.providerId);
    Object.assign(copy, draft, { id: copy.id, name: `${draft.name} (Copy)` });
    state.profiles.push(copy);
    loadProfileIntoForm(copy, { unsaved: false });
    saveState(state);
  });
  el('btnDelProfile').addEventListener('click', () => {
    if (isUnsavedDraftProfile) return;
    if (!window.confirm(t('confirmDeleteProfile'))) return;
    state.profiles = state.profiles.filter((p) => p.id !== editingDraftProfileId);
    if (state.activeProfileId === editingDraftProfileId) {
      state.activeProfileId = state.profiles[0]?.id || '';
    }
    saveState(state);
    if (state.profiles.length) {
      loadProfileIntoForm(state.profiles[0], { unsaved: false });
    } else {
      loadProfileIntoForm(createDefaultProfile('custom'), { unsaved: true });
    }
    renderTopbarAndWelcome();
    syncModeUi();
  });
  el('presetChips').addEventListener('click', (ev) => {
    const chip = ev.target.closest('[data-preset-id]');
    if (!chip) return;
    const preset = getProviderPreset(chip.dataset.presetId);
    el('providerForm').dataset.providerId = preset.id;
    el('pfName').value = preset.id === 'custom' ? '' : preset.name;
    el('pfProtocol').value = preset.protocol;
    el('pfBaseUrl').value = preset.baseUrl;
    el('pfModel').value = preset.defaultModels[0] || '';
    draftFetchedModels = [...preset.defaultModels];
    syncModelDatalist(draftFetchedModels);
    renderFetchedModelsList();
    renderPresetChips(preset.id);
    setProviderStatus('');
    if (preset.requiresKey) el('pfApiKey').focus();
    else if (!preset.baseUrl) el('pfBaseUrl').focus();
    else el('pfModel').focus();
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
    if (idx >= 0) state.profiles[idx] = draft;
    else state.profiles.push(draft);
    isUnsavedDraftProfile = false;
    state.activeProfileId = draft.id;
    const chat = getActiveChat(state);
    if (chat) {
      chat.profileId = draft.id;
      chat.model = draft.model;
    }
    saveState(state);
    renderTopbarAndWelcome();
    syncModeUi();
    renderProfileList();
    setProviderStatus(t('profileSaved'), 'ok');
    setTimeout(closeProviderModal, 280);
  });

  // Preview modal events
  el('btnClosePreview').addEventListener('click', closePreviewModal);
  el('previewModalBackdrop').addEventListener('click', (ev) => {
    if (ev.target === el('previewModalBackdrop')) closePreviewModal();
  });
  el('btnPreviewRendered').addEventListener('click', () => {
    el('previewFrame').hidden = false;
    el('previewSourcePre').hidden = true;
    el('btnPreviewRendered').classList.add('active');
    el('btnPreviewSource').classList.remove('active');
  });
  el('btnPreviewSource').addEventListener('click', () => {
    el('previewFrame').hidden = true;
    el('previewSourcePre').hidden = false;
    el('btnPreviewSource').classList.add('active');
    el('btnPreviewRendered').classList.remove('active');
  });
  el('btnPreviewCopy').addEventListener('click', async () => {
    await navigator.clipboard.writeText(previewState.code);
    el('btnPreviewCopy').textContent = t('copied');
    setTimeout(() => { el('btnPreviewCopy').textContent = t('copy'); }, 1400);
  });
  el('btnPreviewDownload').addEventListener('click', () => {
    downloadText(`preview.${getFileExtensionForLang(previewState.lang)}`, previewState.code, 'text/plain;charset=utf-8');
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      if (isBusy) abortController?.abort();
      else if (!el('previewModalBackdrop').hidden) closePreviewModal();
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

setLang(state.settings.lang || 'fa');
applyStaticI18n();
bindEvents();
renderAll({ scrollBottom: true });
registerServiceWorker();
