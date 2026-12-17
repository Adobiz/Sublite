import type { ComponentChildren } from 'preact';
import { parseTimestampToSeconds } from '../../shared/formatters';

interface MarkdownViewProps {
  text: string;
  onSeek: (seconds: number) => void;
}

const INLINE_TOKEN_RE = /(\[\d{1,2}:\d{2}(?::\d{2})?\]|\*\*[^*]+\*\*|`[^`]+`)/g;

function renderInline(line: string, onSeek: (seconds: number) => void): ComponentChildren[] {
  const parts = line.split(INLINE_TOKEN_RE);
  return parts.map((part, idx) => {
    if (!part) return null;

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
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }

    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={idx}>{part.slice(1, -1)}</code>;
    }

    return part;
  });
}

export function MarkdownView({ text, onSeek }: MarkdownViewProps) {
  const lines = text.split(/\r?\n/);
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
      const content = renderInline(headingMatch[2], onSeek);
      if (level === 1) blocks.push(<h1 key={`h-${idx}`}>{content}</h1>);
      else if (level === 2) blocks.push(<h2 key={`h-${idx}`}>{content}</h2>);
      else blocks.push(<h3 key={`h-${idx}`}>{content}</h3>);
      return;
    }

    const ulMatch = line.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (listItems.length > 0 && listOrdered) flushList(idx);
      listOrdered = false;
      listItems.push(<li key={`li-${idx}`}>{renderInline(ulMatch[1], onSeek)}</li>);
      return;
    }

    const olMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (olMatch) {
      if (listItems.length > 0 && !listOrdered) flushList(idx);
      listOrdered = true;
      listItems.push(<li key={`li-${idx}`}>{renderInline(olMatch[1], onSeek)}</li>);
      return;
    }

    flushList(idx);
    blocks.push(<p key={`p-${idx}`}>{renderInline(line, onSeek)}</p>);
  });

  flushList(lines.length);

  return <div class="sl-md">{blocks}</div>;
}
