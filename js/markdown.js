import { highlightCode, isPreviewableLang, normalizeLang } from './highlight.js';

export function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sanitizeHref(raw) {
  const trimmed = String(raw || '').trim();
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return '';
}

/**
 * Separates <think>...</think> blocks cleanly, including an unclosed block during streaming.
 */
export function splitThinking(rawText) {
  const text = String(rawText || '');
  const thinkingParts = [];
  let visible = '';
  let cursor = 0;

  while (cursor < text.length) {
    const startIdx = text.indexOf('<think>', cursor);
    if (startIdx === -1) {
      visible += text.slice(cursor);
      break;
    }
    visible += text.slice(cursor, startIdx);
    const contentStart = startIdx + '<think>'.length;
    const endIdx = text.indexOf('</think>', contentStart);
    if (endIdx === -1) {
      thinkingParts.push(text.slice(contentStart));
      cursor = text.length;
      break;
    }
    thinkingParts.push(text.slice(contentStart, endIdx));
    cursor = endIdx + '</think>'.length;
  }

  return {
    thinking: thinkingParts.join('\n\n').trim(),
    content: visible.replace(/^\s+/, '')
  };
}

function buildCodeBlockHtml(rawLang, rawCode, labels) {
  const lang = normalizeLang(rawLang);
  const safeLang = escapeHtml(lang);
  const highlighted = highlightCode(rawCode, lang);
  const previewBtn = isPreviewableLang(lang)
    ? `<button type="button" class="md-code-btn md-code-preview-btn" data-code-preview="1" data-code-lang="${safeLang}">${escapeHtml(labels.preview)}</button>`
    : '';
  return (
    `<div class="md-code-block" dir="ltr">` +
      `<div class="md-code-head">` +
        `<span class="md-code-lang">${safeLang}</span>` +
        `<div class="md-code-actions">` +
          previewBtn +
          `<button type="button" class="md-code-btn" data-code-download="1" data-code-lang="${safeLang}">${escapeHtml(labels.download)}</button>` +
          `<button type="button" class="md-code-btn" data-code-copy="1">${escapeHtml(labels.copy)}</button>` +
        `</div>` +
      `</div>` +
      `<pre><code data-lang="${safeLang}">${highlighted}</code></pre>` +
    `</div>`
  );
}

function normalizeLabels(labels) {
  if (typeof labels === 'string') {
    return { copy: labels, preview: 'Preview', download: 'Download' };
  }
  return {
    copy: labels?.copy || 'Copy',
    preview: labels?.preview || 'Preview',
    download: labels?.download || 'Download'
  };
}

function renderInline(escaped, inlineMathBlocks) {
  const inlineCodes = [];
  let out = escaped.replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = inlineCodes.length;
    inlineCodes.push(`<code class="md-inline-code" dir="ltr">${code}</code>`);
    return `\u0000IC${idx}\u0000`;
  });

  // Restore inline math placeholders safely only outside inline code
  out = out.replace(/\u0000IM(\d+)\u0000/g, (_, idx) => inlineMathBlocks[Number(idx)] || '');

  // Links [label](url) — strictly allow http/https/mailto
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (full, label, rawUrl) => {
    const unescapedUrl = rawUrl.replaceAll('&amp;', '&');
    const safeUrl = sanitizeHref(unescapedUrl);
    if (!safeUrl) return label;
    return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>');

  out = out.replace(/\u0000IC(\d+)\u0000/g, (_, idx) => inlineCodes[Number(idx)] || '');
  return out;
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line) {
  let clean = line.trim();
  if (clean.startsWith('|')) clean = clean.slice(1);
  if (clean.endsWith('|')) clean = clean.slice(0, -1);
  return clean.split('|').map((cell) => cell.trim());
}

export function renderMarkdown(rawMd, rawLabels = 'Copy') {
  const labels = normalizeLabels(rawLabels);
  const text = String(rawMd || '').replace(/\r\n/g, '\n');
  if (!text.trim()) return '';

  // 1. Extract fenced code blocks FIRST so math/markdown inside code is untouched.
  const codeBlocks = [];
  let src = text.replace(/```([^\n`]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(buildCodeBlockHtml(lang, code.replace(/\n$/, ''), labels));
    return `\n\u0000CB${idx}\u0000\n`;
  });

  // Unclosed trailing code fence while streaming.
  const openFenceIdx = src.indexOf('```');
  if (openFenceIdx !== -1) {
    const before = src.slice(0, openFenceIdx);
    const rest = src.slice(openFenceIdx + 3);
    const nl = rest.indexOf('\n');
    const lang = nl === -1 ? 'text' : rest.slice(0, nl).trim() || 'text';
    const body = nl === -1 ? '' : rest.slice(nl + 1);
    const idx = codeBlocks.length;
    codeBlocks.push(buildCodeBlockHtml(lang, body, labels));
    src = `${before}\n\u0000CB${idx}\u0000\n`;
  }

  // 2. Extract display math blocks: $$...$$ and \[...\]
  const displayMathBlocks = [];
  const stashDisplayMath = (_, tex) => {
    const trimmed = String(tex || '').trim();
    if (!trimmed) return '';
    const idx = displayMathBlocks.length;
    const safeTex = escapeHtml(trimmed);
    displayMathBlocks.push(`<div class="md-math-block" dir="ltr" data-tex="${safeTex}">${safeTex}</div>`);
    return `\n\u0000DM${idx}\u0000\n`;
  };
  src = src.replace(/\$\$([\s\S]+?)\$\$/g, stashDisplayMath);
  src = src.replace(/\\\[([\s\S]+?)\\\]/g, stashDisplayMath);

  // 3. Protect inline backtick code BEFORE extracting inline math so `$HOME` inside backticks stays literal.
  const rawInlineCodes = [];
  src = src.replace(/`([^`\n]+)`/g, (full) => {
    const idx = rawInlineCodes.length;
    rawInlineCodes.push(full);
    return `\u0000RC${idx}\u0000`;
  });

  // 4. Extract inline math: \(...\) and strict $...$ (avoid matching $100 currency)
  const inlineMathBlocks = [];
  const stashInlineMath = (_, tex) => {
    const trimmed = String(tex || '').trim();
    if (!trimmed) return '';
    const idx = inlineMathBlocks.length;
    const safeTex = escapeHtml(trimmed);
    inlineMathBlocks.push(`<span class="md-math-inline" dir="ltr" data-tex="${safeTex}">${safeTex}</span>`);
    return `\u0000IM${idx}\u0000`;
  };
  src = src.replace(/\\\((.+?)\\\)/g, stashInlineMath);
  src = src.replace(/(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (full, tex) => {
    if (/^\d+(?:[.,]\d+)?$/.test(tex.trim())) return full;
    return stashInlineMath(full, tex);
  });

  // Restore raw inline backtick code so renderInline processes it normally.
  src = src.replace(/\u0000RC(\d+)\u0000/g, (_, idx) => rawInlineCodes[Number(idx)] || '');

  const lines = escapeHtml(src).split('\n');
  const html = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const cbMatch = /^\u0000CB(\d+)\u0000$/.exec(trimmed);
    if (cbMatch) {
      html.push(codeBlocks[Number(cbMatch[1])] || '');
      i += 1;
      continue;
    }

    const dmMatch = /^\u0000DM(\d+)\u0000$/.exec(trimmed);
    if (dmMatch) {
      html.push(displayMathBlocks[Number(dmMatch[1])] || '');
      i += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      html.push('<hr />');
      i += 1;
      continue;
    }

    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1].length;
      html.push(`<h${level} dir="auto">${renderInline(hMatch[2], inlineMathBlocks)}</h${level}>`);
      i += 1;
      continue;
    }

    if (trimmed.startsWith('&gt;')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('&gt;')) {
        quoteLines.push(lines[i].trim().replace(/^&gt;\s?/, ''));
        i += 1;
      }
      html.push(
        `<blockquote dir="auto">${quoteLines.map((ln) => renderInline(ln, inlineMathBlocks)).join('<br />')}</blockquote>`
      );
      continue;
    }

    if (i + 1 < lines.length && trimmed.includes('|') && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i].trim()));
        i += 1;
      }
      const thead = headers.map((h) => `<th dir="auto">${renderInline(h, inlineMathBlocks)}</th>`).join('');
      const tbody = rows
        .map(
          (row) =>
            `<tr>${headers
              .map((_, idx) => `<td dir="auto">${renderInline(row[idx] || '', inlineMathBlocks)}</td>`)
              .join('')}</tr>`
        )
        .join('');
      html.push(`<div class="md-table-wrap"><table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></div>`);
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(`<li dir="auto">${renderInline(lines[i].trim().replace(/^[-*+]\s+/, ''), inlineMathBlocks)}</li>`);
        i += 1;
      }
      html.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li dir="auto">${renderInline(lines[i].trim().replace(/^\d+\.\s+/, ''), inlineMathBlocks)}</li>`);
        i += 1;
      }
      html.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    const para = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        /^\u0000(?:CB|DM)\d+\u0000$/.test(cur) ||
        /^#{1,4}\s+/.test(cur) ||
        cur.startsWith('&gt;') ||
        /^[-*+]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cur) ||
        (i + 1 < lines.length && cur.includes('|') && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      para.push(renderInline(cur, inlineMathBlocks));
      i += 1;
    }
    if (para.length) {
      html.push(`<p dir="auto">${para.join('<br />')}</p>`);
    }
  }

  return html.join('\n');
}
