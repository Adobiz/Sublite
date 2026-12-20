export interface MathToken {
  source: string;
  tex?: string;
  display: boolean;
  html?: string;
  code?: boolean;
}

export type MathRenderer = (source: string, tex: string, display: boolean) => string | undefined;

const MAX_TEX_LENGTH = 4096;

function makeMathToken(
  source: string,
  tex: string,
  display: boolean,
  render?: MathRenderer,
): MathToken {
  if (!tex.trim() || tex.length > MAX_TEX_LENGTH) {
    return { source, display };
  }
  const html = render ? render(source, tex, display) : undefined;
  return html ? { source, tex, display, html } : { source, tex, display };
}

// Protect code and math before Markdown splits lines or interprets asterisks.
// Kept KaTeX-free so content scripts never bundle the ~270 KB KaTeX runtime.
export function protectMath(text: string, render?: MathRenderer) {
  const tokens: MathToken[] = [];
  const input = text.replace(/\u0000/g, '');
  const pattern = /```([^\n`]*)(?:\r?\n)?([\s\S]*?)(```|$)|`[^`\n]*`|\\\\|\\\$|\$\$|\\\[|\\\(|\$(?![\s$])/g;
  let result = '';
  let last = 0;
  for (let match; (match = pattern.exec(input)); ) {
    const open = match[0];
    let token: MathToken;
    if (open.startsWith('```')) {
      token =
        match[3] && /^(math|latex|tex)$/i.test(match[1].trim())
          ? makeMathToken(open, match[2], true, render)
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
        if (
          open === '$' &&
          (/\s/.test(input[end - 1]) || /\d/.test(input[end + 1] ?? '') || input[end + 1] === '$')
        ) {
          continue;
        }
        pattern.lastIndex = end + close.length;
        token = makeMathToken(
          input.slice(match.index, pattern.lastIndex),
          input.slice(start, end),
          display,
          render,
        );
      }
    }
    result += input.slice(last, match.index) + '\0' + tokens.push(token) + '\0';
    last = pattern.lastIndex;
  }
  return { markdown: result + input.slice(last), tokens };
}
