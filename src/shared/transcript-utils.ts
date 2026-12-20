import { formatTimestamp } from './formatters';
import type { SubtitleCue, SummaryPresetId, VideoContext } from './types';

/** Normalize, clean, and sort cues */
export function normalizeCues(raw: SubtitleCue[]): SubtitleCue[] {
  return raw
    .map((c) => ({
      start: Math.max(0, Number(c.start) || 0),
      end: Math.max(0, Number(c.end) || 0),
      text: String(c.text ?? '')
        .replace(/\s+/g, ' ')
        .trim(),
    }))
    .filter((c) => c.text.length > 0)
    .sort((a, b) => a.start - b.start)
    .map((c, idx, arr) => {
      const nextStart = arr[idx + 1]?.start;
      const fallbackEnd = nextStart && nextStart > c.start ? nextStart : c.start + 3;
      return {
        ...c,
        end: c.end > c.start ? c.end : fallbackEnd,
      };
    });
}

/**
 * When an ASR provider (e.g. SenseVoiceSmall) returns plain text without segment timestamps,
 * split into readable sentences and distribute timestamps proportionally across duration.
 */
export function plainTextToEstimatedCues(text: string, totalDurationSec = 0): SubtitleCue[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  // Split by CJK/Latin sentence terminators or newlines while keeping punctuation
  const rawSegments = cleaned
    .split(/(?<=[。！？!?；;\n])|(?<=\.\s)/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // Merge overly short fragments and split overly long sentences
  const sentences: string[] = [];
  for (const seg of rawSegments) {
    if (seg.length > 120) {
      const subParts = seg.split(/(?<=[，,、])/).filter(Boolean);
      let acc = '';
      for (const part of subParts) {
        if ((acc + part).length > 70 && acc.length > 15) {
          sentences.push(acc.trim());
          acc = part;
        } else {
          acc += part;
        }
      }
      if (acc.trim()) sentences.push(acc.trim());
    } else if (sentences.length > 0 && sentences[sentences.length - 1].length < 6 && seg.length < 24) {
      sentences[sentences.length - 1] += (/[a-zA-Z0-9]$/.test(sentences[sentences.length - 1]) ? ' ' : '') + seg;
    } else {
      sentences.push(seg);
    }
  }

  const totalChars = sentences.reduce((sum, s) => sum + s.length, 0) || 1;
  const duration = totalDurationSec > 0 ? totalDurationSec : Math.max(sentences.length * 4, 10);

  let cursor = 0;
  return sentences.map((sentence) => {
    const slice = (sentence.length / totalChars) * duration;
    const start = Number(cursor.toFixed(2));
    cursor += slice;
    const end = Number(Math.min(duration, cursor).toFixed(2));
    return { start, end: Math.max(end, start + 0.5), text: sentence };
  });
}

/** Binary search the active cue index for a given playback time */
export function findActiveCueIndex(cues: SubtitleCue[], currentTime: number): number {
  if (cues.length === 0) return -1;
  let lo = 0;
  let hi = cues.length - 1;
  let result = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= currentTime) {
      result = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return result;
}

/** Format transcript with compact timestamps for LLM prompts, truncating safely if huge */
export function formatTranscriptForLlm(cues: SubtitleCue[], maxChars = 48000): string {
  const lines: string[] = [];
  let length = 0;
  for (const cue of cues) {
    const line = `[${formatTimestamp(cue.start)}] ${cue.text}`;
    if (length + line.length + 1 > maxChars) {
      lines.push('...(transcript truncated for length)');
      break;
    }
    lines.push(line);
    length += line.length + 1;
  }
  return lines.join('\n');
}

const MATH_FORMAT = '数学公式使用 LaTeX，行内用 $...$，独立公式用 $$...$$，请配对分隔符，公式外不要加反引号。';

export function buildSummaryMessages(
  video: VideoContext,
  cues: SubtitleCue[],
  preset: SummaryPresetId,
  language: string,
): Array<{ role: 'system' | 'user'; content: string }> {
  const transcript = formatTranscriptForLlm(cues);
  const meta = [
    `视频标题：${video.title}`,
    video.author ? `作者：${video.author}` : '',
    video.description ? `简介：${video.description.slice(0, 400)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  let taskPrompt: string;
  if (preset === 'outline') {
    taskPrompt = [
      `请用 ${language} 为视频生成按时间顺序排列的「章节时间线大纲」，严格遵守：`,
      '- 每章一行，格式为 `- [MM:SS] **章节标题**：1-2 句精炼概括`',
      '- 时间戳必须来自字幕中真实出现的时间点，方便点击跳转',
      '- 按视频实际内容划分为 4-10 个章节，紧凑无冗余',
    ].join('\n');
  } else if (preset === 'keypoints') {
    taskPrompt = [
      `请用 ${language} 提炼视频中最值得记录的干货、观点、工具、数据或金句：`,
      '- 使用分点列表，突出具体名词、参数、方法论和原话出处时间戳 [MM:SS]',
      '- 剔除寒暄、口水话和重复内容',
    ].join('\n');
  } else {
    taskPrompt = [
      `请用 ${language} 输出简洁清晰的视频总结，不要废话，格式如下：`,
      '1. **一句话结论**（1-2 句直击核心）',
      '2. **核心内容**（3-6 条要点，每条可在末尾附上对应时间戳如 [02:15]）',
      '3. **适合人群 / 行动建议**（可选，1-2 句）',
    ].join('\n');
  }

  return [
    {
      role: 'system',
      content:
        '你是 Sublite 视频字幕分析助手。回答务必精准、克制、信息密度高，严格基于提供的字幕内容，不编造视频中未提及的事实。引用时间点时统一使用 [MM:SS] 或 [H:MM:SS] 格式。' + MATH_FORMAT,
    },
    {
      role: 'user',
      content: `${meta}\n\n${taskPrompt}\n\n---\n字幕内容：\n${transcript}`,
    },
  ];
}

export function buildQaMessages(
  video: VideoContext,
  cues: SubtitleCue[],
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  question: string,
  language: string,
): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  const transcript = formatTranscriptForLlm(cues, 36000);
  return [
    {
      role: 'system',
      content: [
        `你是 Sublite 视频问答助手，请用 ${language} 简明准确地回答用户关于当前视频的问题。`,
        '严格基于字幕回答；引用相关片段时附带 [MM:SS] 时间戳。如果字幕中没有提到，请直接说明。',
        MATH_FORMAT,
        '',
        `视频标题：${video.title}`,
        video.description ? `视频简介：${video.description.slice(0, 300)}` : '',
        '',
        '字幕全文：',
        transcript,
      ]
        .filter(Boolean)
        .join('\n'),
    },
    ...history.slice(-8),
    { role: 'user', content: question },
  ];
}

/**
 * Build batch messages to polish ASR transcript using video title + description as domain context.
 * Uses numbered line format [index] text so timestamps remain 100% aligned!
 */
export function buildPolishBatchMessages(
  video: VideoContext,
  batch: Array<{ index: number; text: string }>,
): Array<{ role: 'system' | 'user'; content: string }> {
  const numbered = batch.map((item) => `[${item.index}] ${item.text}`).join('\n');
  return [
    {
      role: 'system',
      content: [
        '你是专业语音识别字幕校对助手。根据视频标题与简介的领域上下文，修正语音识别文本中的同音错字、中英专有名词拼写和标点断句。',
        '严格规则：',
        '1. 必须保留每一行开头的 [编号] 标记，行数和编号与输入完全一致，不可合并或删除行。',
        '2. 只修正识别错误和标点，不要改写原意、不要翻译、不要输出任何解释文字。',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `视频标题：${video.title}`,
        video.description ? `视频简介：${video.description.slice(0, 500)}` : '',
        '',
        '待校对字幕：',
        numbered,
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ];
}

const THINK_BLOCK_RE = /<think>[\s\S]*?<\/think>/gi;
const LINE_BREAK_RE = /\r?\n/;
const BRACKET_NUMBERED_RE =
  /^(?:[-*•]\s*)?(?:\*{1,2})?(?:\[|【)(\d+)(?:\]|】)(?:\*{1,2})?\s*(?:[:：\-—]\s*)?(.+?)\s*$/;
const PLAIN_NUMBERED_RE = /^(?:[-*•]\s*)?(\d+)\s*[.)、:：]\s*(.+?)\s*$/;

/** Parse polished numbered output back into cue text map */
export function parsePolishedBatch(output: string, validIndices?: Set<number>): Map<number, string> {
  const map = new Map<number, string>();
  // Remove reasoning blocks (e.g. DeepSeek-R1 / Qwen3 <think>...</think>) before parsing
  const cleaned = output.replace(THINK_BLOCK_RE, '');
  const lines = cleaned.split(LINE_BREAK_RE);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('```')) continue;

    // Match [12] text, 【12】 text, **[12]** text, - [12]: text, etc.
    const bracketMatch = line.match(BRACKET_NUMBERED_RE);
    if (bracketMatch) {
      const idx = Number(bracketMatch[1]);
      const text = bracketMatch[2].trim();
      if (text && (!validIndices || validIndices.has(idx))) {
        map.set(idx, text);
      }
      continue;
    }

    // Fallback: plain numbered list like "12. text" or "12) text" only when index is expected
    if (validIndices) {
      const plainMatch = line.match(PLAIN_NUMBERED_RE);
      if (plainMatch) {
        const idx = Number(plainMatch[1]);
        const text = plainMatch[2].trim();
        if (text && validIndices.has(idx) && !map.has(idx)) {
          map.set(idx, text);
        }
      }
    }
  }
  return map;
}
