import { memo } from 'preact/compat';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { parseTimestampToSeconds } from '../../shared/formatters';
import { protectMath, type MathToken } from '../../shared/markdown-math';

interface MarkdownViewProps {
  text: string;
  onSeek: (seconds: number) => void;
}

const INLINE_TOKEN_RE = /(\x00\d+\x00|\[\d{1,2}:\d{2}(?::\d{2})?\]|\*\*[^*]+\*\*|`[^`]+`)/g;
const MAX_CLIENT_MATH_CACHE = 128;

// Client-side LRU cache of background-rendered MathML (null = failed/invalid, don't retry)
const mathHtmlCache = new Map<string, string | null>();

function cacheMathResult(source: string, html: string | null) {
  if (mathHtmlCache.size >= MAX_CLIENT_MATH_CACHE) {
    mathHtmlCache.delete(mathHtmlCache.keys().next().value!);
  }
  mathHtmlCache.set(source, html);
}

function renderInline(
  line: string,
  tokens: MathToken[],
  onSeek: (seconds: number) => void,
): ComponentChildren[] {
  const parts = line.split(INLINE_TOKEN_RE);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith('\0')) {
      const token = tokens[Number(part.slice(1, -1)) - 1];
      if (!token) return null;
      if (token.code) return <code key={idx} class="sl-code-block">{token.source}</code>;
      const cls = token.display ? 'sl-math sl-math-block' : 'sl-math';
      const html = token.html ?? mathHtmlCache.get(token.source) ?? undefined;
      // Only KaTeX-generated MathML from background reaches the HTML sink. Raw text stays escaped.
      return html ? (
        <span key={idx} class={cls} dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <span key={idx} class={cls}>{token.source}</span>
      );
    }

    if (part.startsWith('[') && part.endsWith(']')) {
      const sec = parseTimestampToSeconds(part);
      if (sec !== null) {
        return (
          <button
            key={idx}
            type="button"
            class="sl-ts-link"
            title={`跳转到 ${part.slice(1, -1)}`}
            onClick={() => onSeek(sec)}
          >
            {part.slice(1, -1)}
          </button>
        );
      }
    }

    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{renderInline(part.slice(2, -2), tokens, onSeek)}</strong>;
    }

    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={idx}>{part.slice(1, -1)}</code>;
    }

    return part;
  });
}

export const MarkdownView = memo(function MarkdownView({ text, onSeek }: MarkdownViewProps) {
  const [mathTick, setMathTick] = useState(0);

  const parsed = useMemo(
    () =>
      protectMath(text, (source) => {
        const cached = mathHtmlCache.get(source);
        return typeof cached === 'string' ? cached : undefined;
      }),
    [text, mathTick],
  );

  // Lazily ask the background worker to typeset only uncached math tokens.
  // Non-math summaries incur zero IPC and zero KaTeX overhead.
  useEffect(() => {
    const pending: Array<{ source: string; tex: string; display: boolean }> = [];
    const seen = new Set<string>();
    for (const token of parsed.tokens) {
      if (token.code || !token.tex || token.html) continue;
      if (mathHtmlCache.has(token.source) || seen.has(token.source)) continue;
      seen.add(token.source);
      pending.push({ source: token.source, tex: token.tex, display: token.display });
    }
    if (pending.length === 0) return;

    let cancelled = false;
    chrome.runtime
      .sendMessage({ type: 'MATH_RENDER', items: pending })
      .then((res) => {
        if (cancelled) return;
        const rendered = res?.ok && res.data && typeof res.data === 'object'
          ? (res.data as Record<string, string>)
          : {};
        let updated = false;
        for (const item of pending) {
          const html = typeof rendered[item.source] === 'string' ? rendered[item.source] : null;
          cacheMathResult(item.source, html);
          if (html) updated = true;
        }
        if (updated) setMathTick((t) => t + 1);
      })
      .catch(() => {
        // Keep raw formula fallback if background is unavailable
      });

    return () => {
      cancelled = true;
    };
  }, [parsed]);

  const blocks = useMemo(() => {
    const lines = parsed.markdown.split(/\r?\n/);
    const out: ComponentChildren[] = [];
    let listItems: ComponentChildren[] = [];
    let listOrdered = false;

    const flushList = (keySeed: number) => {
      if (listItems.length === 0) return;
      out.push(
        listOrdered ? (
          <ol key={`ol-${keySeed}`}>{listItems}</ol>
        ) : (
          <ul key={`ul-${keySeed}`}>{listItems}</ul>
        ),
      );
      listItems = [];
    };

    lines.forEach((rawLine, idx) => {
      const line = rawLine.trim();
      if (!line) {
        flushList(idx);
        return;
      }

      const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
      if (headingMatch) {
        flushList(idx);
        const level = headingMatch[1].length;
        const content = renderInline(headingMatch[2], parsed.tokens, onSeek);
        if (level === 1) out.push(<h1 key={`h-${idx}`}>{content}</h1>);
        else if (level === 2) out.push(<h2 key={`h-${idx}`}>{content}</h2>);
        else out.push(<h3 key={`h-${idx}`}>{content}</h3>);
        return;
      }

      const ulMatch = line.match(/^[-*•]\s+(.+)$/);
      if (ulMatch) {
        if (listItems.length > 0 && listOrdered) flushList(idx);
        listOrdered = false;
        listItems.push(<li key={`li-${idx}`}>{renderInline(ulMatch[1], parsed.tokens, onSeek)}</li>);
        return;
      }

      const olMatch = line.match(/^\d+[.)]\s+(.+)$/);
      if (olMatch) {
        if (listItems.length > 0 && !listOrdered) flushList(idx);
        listOrdered = true;
        listItems.push(<li key={`li-${idx}`}>{renderInline(olMatch[1], parsed.tokens, onSeek)}</li>);
        return;
      }

      flushList(idx);
      out.push(<p key={`p-${idx}`}>{renderInline(line, parsed.tokens, onSeek)}</p>);
    });

    flushList(lines.length);
    return out;
  }, [parsed, onSeek]);

  return <div class="sl-md">{blocks}</div>;
});
