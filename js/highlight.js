function esc(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const LANG_ALIASES = {
  js: 'js', javascript: 'js', mjs: 'js', cjs: 'js', jsx: 'js',
  ts: 'js', typescript: 'js', tsx: 'js',
  py: 'py', python: 'py', pyw: 'py',
  php: 'php',
  html: 'markup', htm: 'markup', xml: 'markup', svg: 'markup', vue: 'markup', svelte: 'markup',
  css: 'css', scss: 'css', sass: 'css', less: 'css',
  json: 'json', jsonc: 'json',
  sql: 'sql', pgsql: 'sql', mysql: 'sql', sqlite: 'sql',
  sh: 'shell', bash: 'shell', zsh: 'shell', shell: 'shell', ps1: 'shell', powershell: 'shell',
  go: 'go', golang: 'go',
  rs: 'rust', rust: 'rust',
  c: 'clike', h: 'clike', cpp: 'clike', 'c++': 'clike', cc: 'clike',
  cs: 'clike', csharp: 'clike', java: 'clike', kt: 'clike', kotlin: 'clike', swift: 'clike', dart: 'clike',
  yaml: 'config', yml: 'config', toml: 'config', ini: 'config',
  diff: 'diff', patch: 'diff'
};

const EXT_MAP = {
  js: 'js', javascript: 'js', mjs: 'mjs', cjs: 'cjs', jsx: 'jsx',
  ts: 'ts', typescript: 'ts', tsx: 'tsx',
  py: 'py', python: 'py',
  php: 'php',
  html: 'html', htm: 'html', xml: 'xml', svg: 'svg', vue: 'vue', svelte: 'svelte',
  css: 'css', scss: 'scss', sass: 'sass', less: 'less',
  json: 'json', jsonc: 'json',
  sql: 'sql', pgsql: 'sql', mysql: 'sql', sqlite: 'sql',
  sh: 'sh', bash: 'sh', zsh: 'sh', shell: 'sh',
  ps1: 'ps1', powershell: 'ps1',
  go: 'go', golang: 'go',
  rs: 'rs', rust: 'rs',
  c: 'c', h: 'h', cpp: 'cpp', 'c++': 'cpp',
  cs: 'cs', csharp: 'cs', java: 'java', kt: 'kt', kotlin: 'kt', swift: 'swift', dart: 'dart',
  yaml: 'yml', yml: 'yml', toml: 'toml', ini: 'ini',
  md: 'md', markdown: 'md', csv: 'csv', diff: 'diff', patch: 'patch'
};

const KEYWORDS = {
  js: /\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|super|import|export|from|default|try|catch|finally|throw|async|await|yield|typeof|instanceof|in|of|this|true|false|null|undefined|void|delete|interface|type|enum|implements|readonly|as|satisfies)\b/,
  py: /\b(?:def|class|return|if|elif|else|for|while|break|continue|pass|import|from|as|try|except|finally|raise|with|yield|lambda|async|await|and|or|not|in|is|None|True|False|global|nonlocal|assert|del|match|case|self)\b/,
  php: /\b(?:function|class|interface|trait|enum|extends|implements|return|if|elseif|else|foreach|for|while|do|switch|case|match|break|continue|new|public|protected|private|static|readonly|final|abstract|namespace|use|try|catch|finally|throw|echo|print|true|false|null|fn|const|array|string|int|float|bool|void|mixed)\b/,
  sql: /\b(?:SELECT|FROM|WHERE|JOIN|INNER|LEFT|RIGHT|FULL|OUTER|ON|GROUP|BY|ORDER|ASC|DESC|HAVING|LIMIT|OFFSET|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|ALTER|DROP|TABLE|INDEX|VIEW|PRIMARY|KEY|FOREIGN|REFERENCES|AS|DISTINCT|UNION|ALL|AND|OR|NOT|IN|IS|NULL|LIKE|ILIKE|BETWEEN|CASE|WHEN|THEN|ELSE|END|COUNT|SUM|AVG|MIN|MAX|EXISTS|WITH|RETURNING|CONFLICT|DO|NOTHING)\b/i,
  shell: /\b(?:if|then|elif|else|fi|for|while|do|done|case|esac|function|return|exit|export|local|echo|printf|cd|ls|rm|cp|mv|mkdir|grep|awk|sed|curl|git|python|npm|node|pip|docker|sudo|chmod|chown|set|true|false)\b/,
  go: /\b(?:package|import|func|return|var|const|type|struct|interface|map|chan|go|defer|if|else|for|range|switch|case|default|break|continue|select|fallthrough|nil|true|false|error|string|int|int64|float64|bool|byte)\b/,
  rust: /\b(?:fn|let|mut|const|static|struct|enum|impl|trait|type|pub|use|mod|crate|super|self|Self|match|if|else|for|in|while|loop|break|continue|return|async|await|move|ref|where|unsafe|true|false|Some|None|Ok|Err|Result|Option|String|str|Vec|u8|u32|u64|i32|i64|f64|bool)\b/,
  clike: /\b(?:public|private|protected|static|final|const|readonly|class|struct|interface|enum|extends|implements|new|return|if|else|for|while|do|switch|case|break|continue|try|catch|finally|throw|throws|void|int|long|float|double|bool|boolean|char|string|String|auto|var|val|fun|func|let|null|nullptr|nil|true|false|this|super|namespace|using|include|import|async|await)\b/
};

export function normalizeLang(lang) {
  return String(lang || '').trim().toLowerCase().split(/\s+/)[0] || 'text';
}

export function getFileExtensionForLang(lang) {
  const norm = normalizeLang(lang);
  return EXT_MAP[norm] || 'txt';
}

export function isPreviewableLang(lang) {
  const norm = normalizeLang(lang);
  return norm === 'html' || norm === 'htm' || norm === 'svg';
}

function tokenizeGeneric(code, family) {
  const parts = [];
  const comments = [];
  if (family === 'py' || family === 'shell' || family === 'config') {
    comments.push('#[^\\n]*');
  } else if (family === 'sql') {
    comments.push('--[^\\n]*', '/\\*[\\s\\S]*?\\*/');
  } else if (family === 'css') {
    comments.push('/\\*[\\s\\S]*?\\*/');
  } else if (family === 'php') {
    comments.push('//[^\\n]*', '#[^\\n]*', '/\\*[\\s\\S]*?\\*/');
  } else if (family !== 'json') {
    comments.push('//[^\\n]*', '/\\*[\\s\\S]*?\\*/');
  }

  if (comments.length) parts.push(`(?<cmt>${comments.join('|')})`);
  if (family === 'py') {
    parts.push(`(?<str>"""[\\s\\S]*?"""|'''[\\s\\S]*?'''|"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*')`);
  } else if (family === 'js') {
    parts.push(`(?<str>\`(?:\\\\.|[^\`\\\\])*\`|"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*')`);
  } else if (family === 'json') {
    parts.push(`(?<key>"(?:\\\\.|[^"\\\\\\n])*"(?=\\s*:))`);
    parts.push(`(?<str>"(?:\\\\.|[^"\\\\\\n])*")`);
  } else {
    parts.push(`(?<str>"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*')`);
  }

  if (family === 'config') {
    parts.push(`(?<key>^[ \\t]*[A-Za-z0-9_.-]+(?=\\s*[:=]))`);
  }
  if (KEYWORDS[family]) {
    parts.push(`(?<kw>${KEYWORDS[family].source})`);
  }
  if (family === 'php') {
    parts.push(`(?<var>\\$[A-Za-z_][A-Za-z0-9_]*)`);
  }
  parts.push(`(?<num>\\b(?:0x[0-9a-fA-F]+|\\d+(?:\\.\\d+)?)\\b)`);
  if (family !== 'json' && family !== 'config' && family !== 'css') {
    parts.push(`(?<fn>\\b[A-Za-z_][A-Za-z0-9_]*(?=\\s*\\())`);
  }

  const flags = family === 'config' ? 'gm' : family === 'sql' ? 'gi' : 'g';
  const re = new RegExp(parts.join('|'), flags);
  let out = '';
  let last = 0;

  for (const m of code.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) out += esc(code.slice(last, idx));
    const g = m.groups || {};
    const val = esc(m[0]);
    if (g.cmt) out += `<span class="tok-cmt">${val}</span>`;
    else if (g.key) out += `<span class="tok-key">${val}</span>`;
    else if (g.str) out += `<span class="tok-str">${val}</span>`;
    else if (g.kw) out += `<span class="tok-kw">${val}</span>`;
    else if (g.num) out += `<span class="tok-num">${val}</span>`;
    else if (g.var) out += `<span class="tok-fn">${val}</span>`;
    else if (g.fn) out += `<span class="tok-fn">${val}</span>`;
    else out += val;
    last = idx + m[0].length;
  }

  if (last < code.length) out += esc(code.slice(last));
  return out;
}

function tokenizeMarkup(code) {
  const re = /(?<cmt><!--[\s\S]*?-->)|(?<tag><\/?[A-Za-z][A-Za-z0-9:_-]*|\/?>)|(?<attr>\s+[A-Za-z_:][A-Za-z0-9._:-]*(?=\s*=))|(?<str>"[^"]*"|'[^']*')/g;
  let out = '';
  let last = 0;
  for (const m of code.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) out += esc(code.slice(last, idx));
    const g = m.groups || {};
    const val = esc(m[0]);
    if (g.cmt) out += `<span class="tok-cmt">${val}</span>`;
    else if (g.tag) out += `<span class="tok-kw">${val}</span>`;
    else if (g.attr) out += `<span class="tok-key">${val}</span>`;
    else if (g.str) out += `<span class="tok-str">${val}</span>`;
    else out += val;
    last = idx + m[0].length;
  }
  if (last < code.length) out += esc(code.slice(last));
  return out;
}

function tokenizeDiff(code) {
  return code
    .split('\n')
    .map((line) => {
      const safe = esc(line);
      if (line.startsWith('+') && !line.startsWith('+++')) return `<span class="tok-add">${safe}</span>`;
      if (line.startsWith('-') && !line.startsWith('---')) return `<span class="tok-del">${safe}</span>`;
      if (line.startsWith('@@')) return `<span class="tok-kw">${safe}</span>`;
      return safe;
    })
    .join('\n');
}

export function highlightCode(rawCode, lang = 'text') {
  const code = String(rawCode || '');
  const family = LANG_ALIASES[normalizeLang(lang)];
  if (!family) return esc(code);
  try {
    if (family === 'markup') return tokenizeMarkup(code);
    if (family === 'diff') return tokenizeDiff(code);
    return tokenizeGeneric(code, family);
  } catch {
    return esc(code);
  }
}
