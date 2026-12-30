const KATEX_CSS = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css';
const KATEX_JS = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js';

let katexLoadPromise = null;

export function ensureKatexLoaded() {
  if (window.katex && typeof window.katex.render === 'function') {
    return Promise.resolve(window.katex);
  }
  if (katexLoadPromise) return katexLoadPromise;

  katexLoadPromise = new Promise((resolve, reject) => {
    if (!document.querySelector(`link[href="${KATEX_CSS}"]`)) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = KATEX_CSS;
      link.crossOrigin = 'anonymous';
      document.head.appendChild(link);
    }

    const existing = document.querySelector(`script[src="${KATEX_JS}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(window.katex), { once: true });
      existing.addEventListener('error', () => reject(new Error('KaTeX load failed')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = KATEX_JS;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      if (window.katex) resolve(window.katex);
      else reject(new Error('KaTeX global missing'));
    };
    script.onerror = () => {
      katexLoadPromise = null;
      reject(new Error('KaTeX load failed'));
    };
    document.head.appendChild(script);
  });

  return katexLoadPromise;
}

export async function renderMathInElement(container) {
  if (!container) return;
  const targets = Array.from(container.querySelectorAll('[data-tex]:not([data-math-done="1"])'));
  if (!targets.length) return;

  let katex;
  try {
    katex = await ensureKatexLoaded();
  } catch {
    // Offline fallback: leave readable raw TeX
    return;
  }

  for (const node of targets) {
    if (!node.isConnected) continue;
    const tex = node.getAttribute('data-tex') || '';
    const displayMode = node.classList.contains('md-math-block');
    try {
      katex.render(tex, node, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false
      });
      node.setAttribute('data-math-done', '1');
    } catch {
      // Keep raw TeX if KaTeX rejects malformed expression
    }
  }
}
