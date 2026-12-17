import { protectMath, type MathToken } from '../../shared/markdown-math';
import type { ComponentChildren } from 'preact';
import { parseTimestampToSeconds } from '../../shared/formatters';

interface MarkdownViewProps {
  text: string;
  onSeek: (seconds: number) => void;
}

const INLINE_TOKEN_RE = /(\x00\d+\x00|\[\d{1,2}:\d{2}(?::\d{2})?\]|\*\*[^*]+\*\*|`[^`]+`)/g;

function renderInline(line: string, tokens: MathToken[], onSeek: (seconds: number) => void): ComponentChildren[] {
  const parts = line.split(INLINE_TOKEN_RE);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (part.startsWith('\0')) {
      const token = tokens[Number(part.slice(1, -1)) - 1];
      if (token.code) return <code key={idx} class="sl-code-block">{token.source}</code>;
      const cls = token.display ? 'sl-math sl-math-block' : 'sl-math';
      // Only KaTeX-generated MathML reaches the HTML sink. Raw text stays escaped.
      return token.html
        ? <span key={idx} class={cls} dangerouslySetInnerHTML={{ __html: token.html }} />
        : <span key={idx} class={cls}>{token.source}</span>;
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

export function MarkdownView({ text, onSeek }: MarkdownViewProps) {
  const { markdown, tokens } = protectMath(text);
  const lines = markdown.split(/\r?\n/);
  const blocks: ComponentChildren[] = [];
  let listItems: ComponentChildren[] = [];
  let listOrdered = false;

  const flushList = (keySeed: number) => {
    if (listItems.length === 0) return;
    blocks.push(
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
      const content = renderInline(headingMatch[2], tokens, onSeek);
      if (level === 1) blocks.push(<h1 key={`h-${idx}`}>{content}</h1>);
      else if (level === 2) blocks.push(<h2 key={`h-${idx}`}>{content}</h2>);
      else blocks.push(<h3 key={`h-${idx}`}>{content}</h3>);
      return;
    }

    const ulMatch = line.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (listItems.length > 0 && listOrdered) flushList(idx);
      listOrdered = false;
      listItems.push(<li key={`li-${idx}`}>{renderInline(ulMatch[1], tokens, onSeek)}</li>);
      return;
    }

    const olMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (olMatch) {
      if (listItems.length > 0 && !listOrdered) flushList(idx);
      listOrdered = true;
      listItems.push(<li key={`li-${idx}`}>{renderInline(olMatch[1], tokens, onSeek)}</li>);
      return;
    }

    flushList(idx);
    blocks.push(<p key={`p-${idx}`}>{renderInline(line, tokens, onSeek)}</p>);
  });

  flushList(lines.length);

  return <div class="sl-md">{blocks}</div>;
}
