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

function renderInline(escaped) {
  const inlineCodes = [];
  let out = escaped.replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = inlineCodes.length;
    inlineCodes.push(`<code class="md-inline-code" dir="ltr">${code}</code>`);
    return `\u0000IC${idx}\u0000`;
  });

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

export function renderMarkdown(rawMd, copyLabel = 'Copy') {
  const text = String(rawMd || '').replace(/\r\n/g, '\n');
  if (!text.trim()) return '';

  // Extract fenced code blocks before escaping the rest.
  const codeBlocks = [];
  const placeholderText = text.replace(/```([^\n`]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    const cleanLang = escapeHtml((lang || 'text').trim() || 'text');
    const cleanCode = escapeHtml(code.replace(/\n$/, ''));
    codeBlocks.push(
      `<div class="md-code-block" dir="ltr">` +
        `<div class="md-code-head">` +
          `<span class="md-code-lang">${cleanLang}</span>` +
          `<button type="button" class="md-code-copy" data-code-copy="1">${escapeHtml(copyLabel)}</button>` +
        `</div>` +
        `<pre><code>${cleanCode}</code></pre>` +
      `</div>`
    );
    return `\n\u0000CB${idx}\u0000\n`;
  });

  // Handle an unclosed trailing code fence cleanly while streaming.
  const openFenceIdx = placeholderText.indexOf('```');
  let safeSource = placeholderText;
  if (openFenceIdx !== -1) {
    const before = placeholderText.slice(0, openFenceIdx);
    const rest = placeholderText.slice(openFenceIdx + 3);
    const nl = rest.indexOf('\n');
    const lang = nl === -1 ? 'text' : rest.slice(0, nl).trim() || 'text';
    const body = nl === -1 ? '' : rest.slice(nl + 1);
    const idx = codeBlocks.length;
    codeBlocks.push(
      `<div class="md-code-block" dir="ltr">` +
        `<div class="md-code-head">` +
          `<span class="md-code-lang">${escapeHtml(lang)}</span>` +
          `<button type="button" class="md-code-copy" data-code-copy="1">${escapeHtml(copyLabel)}</button>` +
        `</div>` +
        `<pre><code>${escapeHtml(body)}</code></pre>` +
      `</div>`
    );
    safeSource = `${before}\n\u0000CB${idx}\u0000\n`;
  }

  const lines = escapeHtml(safeSource).split('\n');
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

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      html.push('<hr />');
      i += 1;
      continue;
    }

    // Headings
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1].length;
      html.push(`<h${level} dir="auto">${renderInline(hMatch[2])}</h${level}>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('&gt;')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('&gt;')) {
        quoteLines.push(lines[i].trim().replace(/^&gt;\s?/, ''));
        i += 1;
      }
      html.push(`<blockquote dir="auto">${quoteLines.map(renderInline).join('<br />')}</blockquote>`);
      continue;
    }

    // Table
    if (i + 1 < lines.length && trimmed.includes('|') && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i].trim()));
        i += 1;
      }
      const thead = headers.map((h) => `<th dir="auto">${renderInline(h)}</th>`).join('');
      const tbody = rows
        .map(
          (row) =>
            `<tr>${headers
              .map((_, idx) => `<td dir="auto">${renderInline(row[idx] || '')}</td>`)
              .join('')}</tr>`
        )
        .join('');
      html.push(`<div class="md-table-wrap"><table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></div>`);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(`<li dir="auto">${renderInline(lines[i].trim().replace(/^[-*+]\s+/, ''))}</li>`);
        i += 1;
      }
      html.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li dir="auto">${renderInline(lines[i].trim().replace(/^\d+\.\s+/, ''))}</li>`);
        i += 1;
      }
      html.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph
    const para = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        /^\u0000CB\d+\u0000$/.test(cur) ||
        /^#{1,4}\s+/.test(cur) ||
        cur.startsWith('&gt;') ||
        /^[-*+]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cur) ||
        (i + 1 < lines.length && cur.includes('|') && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      para.push(renderInline(cur));
      i += 1;
    }
    if (para.length) {
      html.push(`<p dir="auto">${para.join('<br />')}</p>`);
    }
  }

  return html.join('\n');
}
