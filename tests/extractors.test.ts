import { describe, expect, it } from 'vitest';
import {
  normalizeProtocolUrl,
  parseBilibiliSubtitleJson,
  parseBilibiliUrl,
} from '../src/extractors/bilibili';
import { detectPlatform, getVideoKeyFromUrl } from '../src/extractors/index';
import {
  parseYouTubeJson3,
  parseYouTubeVideoId,
  parseYouTubeVtt,
  parseYouTubeXml,
} from '../src/extractors/youtube';

describe('extractors', () => {
  it('detects Bilibili & YouTube URLs and builds stable cache keys', () => {
    expect(detectPlatform('https://www.bilibili.com/video/BV1xx411c7mD?p=2')).toBe('bilibili');
    expect(getVideoKeyFromUrl('https://www.bilibili.com/video/BV1xx411c7mD?p=2')).toBe(
      'bilibili:BV1xx411c7mD_p2',
    );
    expect(detectPlatform('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s')).toBe('youtube');
    expect(getVideoKeyFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s')).toBe(
      'youtube:dQw4w9WgXcQ',
    );
    expect(detectPlatform('https://example.com')).toBeNull();
  });

  it('parses Bilibili URLs and subtitle JSON', () => {
    expect(parseBilibiliUrl('https://www.bilibili.com/video/BV1ab411c7XY/?p=3')).toEqual({
      bvid: 'BV1ab411c7XY',
      aid: undefined,
      page: 3,
    });
    expect(normalizeProtocolUrl('//aisubtitle.hdslb.com/bfs/subtitle/test.json')).toBe(
      'https://aisubtitle.hdslb.com/bfs/subtitle/test.json',
    );

    const cues = parseBilibiliSubtitleJson({
      body: [
        { from: 1.2, to: 3.4, content: '你好 B 站' },
        { from: 4.0, to: 6.5, content: 'Sublite 测试' },
      ],
    });
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ start: 1.2, end: 3.4, text: '你好 B 站' });
  });

  it('parses YouTube json3 and XML captions', () => {
    expect(parseYouTubeVideoId('https://www.youtube.com/watch?v=abc_123-XYZ')).toBe('abc_123-XYZ');
    expect(parseYouTubeVideoId('https://www.youtube.com/shorts/short999')).toBe('short999');

    const json3 = parseYouTubeJson3({
      events: [
        { tStartMs: 1500, dDurationMs: 2000, segs: [{ utf8: 'Hello ' }, { utf8: 'world' }] },
        { tStartMs: 4000, dDurationMs: 1500, segs: [{ utf8: '\n' }] },
      ],
    });
    expect(json3).toEqual([{ start: 1.5, end: 3.5, text: 'Hello world' }]);

    const xml = parseYouTubeXml(
      '<transcript><text start="0.5" dur="2.0">Tom &amp; Jerry</text><text start="3.0" dur="1.5">Line 2</text></transcript>',
    );
    expect(xml).toEqual([
      { start: 0.5, end: 2.5, text: 'Tom & Jerry' },
      { start: 3, end: 4.5, text: 'Line 2' },
    ]);

    const srv3 = parseYouTubeXml(
      '<timedtext><body><p t="1200" d="2500"><s>Sublite </s><s>srv3</s></p></body></timedtext>',
    );
    expect(srv3).toEqual([{ start: 1.2, end: 3.7, text: 'Sublite srv3' }]);

    const vtt = parseYouTubeVtt(
      'WEBVTT\n\n00:00:01.000 --> 00:00:03.500\nHello <c>YouTube</c>\n\n00:01:02.000 --> 00:01:05.000\nSecond line',
    );
    expect(vtt).toEqual([
      { start: 1, end: 3.5, text: 'Hello YouTube' },
      { start: 62, end: 65, text: 'Second line' },
    ]);
  });
});
