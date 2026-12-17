import { describe, expect, it } from 'vitest';
import {
  findActiveCueIndex,
  normalizeCues,
  parsePolishedBatch,
  plainTextToEstimatedCues,
} from '../src/shared/transcript-utils';

describe('transcript-utils', () => {
  it('normalizes and sorts cues', () => {
    const cues = normalizeCues([
      { start: 5, end: 0, text: '  second   line ' },
      { start: 1, end: 3, text: 'first' },
      { start: 2, end: 2.5, text: '   ' },
    ]);
    expect(cues).toEqual([
      { start: 1, end: 3, text: 'first' },
      { start: 5, end: 8, text: 'second line' },
    ]);
  });

  it('splits plain text ASR output into proportionally timed cues', () => {
    const cues = plainTextToEstimatedCues('第一句话测试内容。第二句话继续测试！第三句话结束？', 30);
    expect(cues.length).toBe(3);
    expect(cues[0].start).toBe(0);
    expect(cues[2].end).toBeCloseTo(30, 1);
    expect(cues[0].text).toBe('第一句话测试内容。');
  });

  it('binary searches active cue index accurately', () => {
    const cues = [
      { start: 0, end: 3, text: 'a' },
      { start: 3, end: 7, text: 'b' },
      { start: 10, end: 12, text: 'c' },
    ];
    expect(findActiveCueIndex(cues, 0)).toBe(0);
    expect(findActiveCueIndex(cues, 5.5)).toBe(1);
    expect(findActiveCueIndex(cues, 9.9)).toBe(1);
    expect(findActiveCueIndex(cues, 15)).toBe(2);
  });

  it('parses numbered polished output cleanly across common LLM formats', () => {
    const raw = [
      '<think>',
      '[0] 这里是思考过程里的干扰文本',
      '</think>',
      '```text',
      '[0] 大家好，今天讲 TypeScript。',
      '【1】 欢迎使用 Sublite！',
      '- **[2]**：支持中英混排和 React。',
      '3. 最后一行编号列表格式。',
      '```',
    ].join('\n');

    const map = parsePolishedBatch(raw, new Set([0, 1, 2, 3]));
    expect(map.get(0)).toBe('大家好，今天讲 TypeScript。');
    expect(map.get(1)).toBe('欢迎使用 Sublite！');
    expect(map.get(2)).toBe('支持中英混排和 React。');
    expect(map.get(3)).toBe('最后一行编号列表格式。');
  });
});
