const PDFJS_MODULE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';

let pdfjsPromise = null;

async function ensurePdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(PDFJS_MODULE).then((mod) => {
      if (mod?.GlobalWorkerOptions) {
        mod.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
      }
      return mod;
    }).catch((err) => {
      pdfjsPromise = null;
      throw err;
    });
  }
  return pdfjsPromise;
}

export async function extractPdfText(file, { maxPages = 60, maxChars = 120_000 } = {}) {
  const pdfjs = await ensurePdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const totalPages = doc.numPages || 0;
  const limit = Math.min(totalPages, maxPages);
  const chunks = [];
  let totalLen = 0;
  let truncated = totalPages > limit;

  for (let p = 1; p <= limit; p += 1) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const text = (tc.items || [])
      .map((item) => (typeof item.str === 'string' ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!text) continue;
    const section = `--- Page ${p} ---\n${text}`;
    if (totalLen + section.length > maxChars) {
      const remaining = Math.max(0, maxChars - totalLen);
      if (remaining > 60) chunks.push(section.slice(0, remaining) + '\n[...truncated]');
      truncated = true;
      break;
    }
    chunks.push(section);
    totalLen += section.length + 2;
  }

  return {
    text: chunks.join('\n\n'),
    pagesExtracted: limit,
    totalPages,
    truncated
  };
}
