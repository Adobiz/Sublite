import katex from 'katex';

const MAX_CACHE_ENTRIES = 128;
const MAX_TEX_LENGTH = 4096;
const MAX_HTML_LENGTH = 65536;

// LRU cache for rendered MathML strings; runs in the shared background service worker
// so content scripts never pay KaTeX's ~270 KB bundle/parse cost on video page loads.
const mathCache = new Map<string, string>();

export function renderFormulaToMathML(
  source: string,
  tex: string,
  display: boolean,
): string | undefined {
  if (!tex.trim() || tex.length > MAX_TEX_LENGTH) return undefined;
  const cached = mathCache.get(source);
  if (cached !== undefined) {
    // Refresh LRU order
    mathCache.delete(source);
    mathCache.set(source, cached);
    return cached;
  }

  try {
    const html = katex.renderToString(tex, {
      output: 'mathml',
      displayMode: display,
      trust: false,
      throwOnError: true,
      strict: 'ignore',
      maxExpand: 300,
      maxSize: 10,
    });
    if (html.length > MAX_HTML_LENGTH) return undefined;
    if (mathCache.size >= MAX_CACHE_ENTRIES) {
      mathCache.delete(mathCache.keys().next().value!);
    }
    mathCache.set(source, html);
    return html;
  } catch {
    return undefined;
  }
}

export function renderMathBatch(
  items: Array<{ source: string; tex: string; display: boolean }>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of items) {
    if (!item || typeof item.source !== 'string' || typeof item.tex !== 'string') continue;
    const html = renderFormulaToMathML(item.source, item.tex, Boolean(item.display));
    if (html) out[item.source] = html;
  }
  return out;
}
