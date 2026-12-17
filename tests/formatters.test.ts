import { describe, expect, it } from 'vitest';
import {
  buildTimestampUrl,
  formatBytes,
  formatSrtTime,
  formatTimestamp,
  parseTimestampToSeconds,
  toMarkdown,
  toPlainText,
  toSafeFilename,
  toSrt,
} from '../src/shared/formatters';

describe('formatters', () => {
  it('formats timestamps cleanly', () => {
    expect(formatTimestamp(0)).toBe('00:00');
    expect(formatTimestamp(65.8)).toBe('01:05');
    expect(formatTimestamp(3661)).toBe('1:01:01');
  });

  it('formats SRT timestamps with milliseconds', () => {
    expect(formatSrtTime(0)).toBe('00:00:00,000');
    expect(formatSrtTime(65.25)).toBe('00:01:05,250');
    expect(formatSrtTime(3661.005)).toBe('01:01:01,005');
  });

  it('parses [MM:SS] and [H:MM:SS] tokens', () => {
    expect(parseTimestampToSeconds('[02:15]')).toBe(135);
    expect(parseTimestampToSeconds('1:02:03')).toBe(3723);
    expect(parseTimestampToSeconds('invalid')).toBeNull();
  });

  it('builds deep links for Bilibili and YouTube', () => {
    expect(
      buildTimestampUrl({ platform: 'bilibili', url: 'https://www.bilibili.com/video/BV1xx411c7mD' }, 42.9),
    ).toBe('https://www.bilibili.com/video/BV1xx411c7mD?t=42');

    expect(
      buildTimestampUrl({ platform: 'youtube', url: 'https://www.youtube.com/watch?v=abc123' }, 90),
    ).toBe('https://www.youtube.com/watch?v=abc123&t=90');
  });

  it('exports SRT, plain text, and timestamped Markdown', () => {
    const cues = [
      { start: 0, end: 2.5, text: 'Hello Sublite' },
      { start: 2.5, end: 5.0, text: 'Lightweight ASR' },
    ];
    expect(toSrt(cues)).toContain('1\n00:00:00,000 --> 00:00:02,500\nHello Sublite');
    expect(toPlainText(cues)).toBe('Hello Sublite\nLightweight ASR');

    const md = toMarkdown(
      {
        platform: 'bilibili',
        title: 'Test Video',
        url: 'https://www.bilibili.com/video/BV1test',
        author: 'Tester',
      },
      cues,
      'Quick summary',
    );
    expect(md).toContain('# Test Video');
    expect(md).toContain('## AI 总结');
    expect(md).toContain('- [00:00](https://www.bilibili.com/video/BV1test?t=0) Hello Sublite');
  });

  it('formats byte sizes and safe filenames', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(toSafeFilename('a/b:c*d?', 'srt')).toBe('a b c d.srt');
  });
});
