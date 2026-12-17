import katex from 'katex';

export interface MathToken {
  source: string;
  display: boolean;
  html?: string;
  code?: boolean;
}

// Keep completed formulas stable while subsequent streaming chunks arrive.
const cache = new Map<string, string>();
function typeset(source: string, tex: string, display: boolean): MathToken {
  const token = { source, display };
  if (!tex.trim() || tex.length > 4096) return token;
  let html = cache.get(source);
  if (!html) {
    try {
      html = katex.renderToString(tex, {
        output: 'mathml', displayMode: display, trust: false, throwOnError: true,
        strict: 'ignore', maxExpand: 300, maxSize: 10,
      });
      if (html.length > 65536) return token;
      if (cache.size >= 64) cache.delete(cache.keys().next().value!);
      cache.set(source, html);
    } catch {
      return token;
    }
  }
  return { ...token, html };
}

// Protect code and math before Markdown splits lines or interprets asterisks.
export function protectMath(text: string) {
  const tokens: MathToken[] = [];
  const input = text.replace(/\u0000/g, '');
  const pattern = /```([^\n`]*)(?:\r?\n)?([\s\S]*?)(```|$)|`[^`\n]*`|\\\\|\\\$|\$\$|\\\[|\\\(|\$(?![\s$])/g;
  let result = '';
  let last = 0;
  for (let match; (match = pattern.exec(input));) {
    const open = match[0];
    let token: MathToken;
    if (open.startsWith('```')) {
      token = match[3] && /^(math|latex|tex)$/i.test(match[1].trim())
        ? typeset(open, match[2], true)
        : { source: match[2], code: true, display: true };
    } else {
      if (open.startsWith('`') || open === '\\\\' || open === '\\$') continue;
      const close = open === '\\[' ? '\\]' : open === '\\(' ? '\\)' : open;
      const display = open === '$$' || open === '\\[';
      const start = pattern.lastIndex;
      let end = start;
      for (; end < input.length; end++) {
        if (open === '$' && input[end] === '\n') break;
        if (input.startsWith(close, end)) break;
        if (input[end] === '\\') end++;
      }
      if (!input.startsWith(close, end)) {
        if (open === '$') continue;
        // Incomplete streaming block: leave its contents literal until closed.
        token = { source: input.slice(match.index), display };
        pattern.lastIndex = input.length;
      } else {
        if (open === '$' && (/\s/.test(input[end - 1]) || /\d/.test(input[end + 1] ?? '') || input[end + 1] === '$')) continue;
        pattern.lastIndex = end + close.length;
        token = typeset(input.slice(match.index, pattern.lastIndex), input.slice(start, end), display);
      }
    }
    result += input.slice(last, match.index) + '\0' + tokens.push(token) + '\0';
    last = pattern.lastIndex;
  }
  return { markdown: result + input.slice(last), tokens };
}
