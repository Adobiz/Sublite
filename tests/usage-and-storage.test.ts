import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/shared/constants';
import { getModelBrandTheme } from '../src/shared/model-colors';
import { mergeSettings, stripSettingsSecrets } from '../src/shared/storage';
import {
  estimateMessagesTokens,
  estimateTextTokens,
  formatDurationCompact,
  formatLocalDateKey,
  formatTokenCount,
  getDailyUsageSeries,
  normalizeUsageStore,
} from '../src/shared/usage';

describe('usage & storage persistence helpers', () => {
  it('requires explicit opt-in to summarize on AI tab entry', () => {
    expect(mergeSettings(undefined).autoSummarizeOnOpen).toBe(false);
    expect(mergeSettings({ summaryLanguage: '中文' }).autoSummarizeOnOpen).toBe(false);
    expect(mergeSettings({ autoSummarizeOnOpen: true }).autoSummarizeOnOpen).toBe(true);
  });

  it('estimates CJK and Latin token counts reasonably', () => {
    expect(estimateTextTokens('')).toBe(0);
    expect(estimateTextTokens('hello world')).toBeGreaterThanOrEqual(3);
    expect(estimateTextTokens('欢迎使用 Sublite 轻量字幕插件')).toBeGreaterThanOrEqual(10);
    expect(
      estimateMessagesTokens([
        { role: 'system', content: '你是助手' },
        { role: 'user', content: '总结一下视频内容' },
      ]),
    ).toBeGreaterThan(15);
  });

  it('formats token counts and audio durations cleanly', () => {
    expect(formatTokenCount(420)).toBe('420');
    expect(formatTokenCount(1250)).toBe('1.3K');
    expect(formatTokenCount(125000)).toBe('125K');
    expect(formatTokenCount(1_250_000)).toBe('1.25M');

    expect(formatDurationCompact(45)).toBe('45 秒');
    expect(formatDurationCompact(125)).toBe('2 分 5 秒');
    expect(formatDurationCompact(3660)).toBe('1 小时 1 分');
  });

  it('strips API keys cleanly when sanitizing settings for host-site mirror', () => {
    const modeWithHeaders = mergeSettings({
      ...DEFAULT_SETTINGS,
      asr: { ...DEFAULT_SETTINGS.asr, apiKey: 'gsk_secret_123', model: 'whisper-large-v3-turbo' },
      llm: {
        ...DEFAULT_SETTINGS.llm,
        apiKey: 'sk_secret_456',
        model: 'deepseek-chat',
        temperature: '0.7',
        providerOptions: '{"thinking":{"type":"disabled"}}',
        customHeaders: '{"Authorization":"Bearer header-secret","X-Trace":"abc"}',
      },
      asrProfiles: [
        {
          id: 'asr_1',
          name: 'Groq 极速',
          config: { ...DEFAULT_SETTINGS.asr, apiKey: 'gsk_profile_secret' },
          updatedAt: 100,
        },
      ],
      llmProfiles: [
        {
          id: 'llm_1',
          name: 'DeepSeek',
          config: {
            ...DEFAULT_SETTINGS.llm,
            apiKey: 'sk_profile_secret',
            customHeaders: 'X-Profile-Secret: value',
          },
          updatedAt: 200,
        },
      ],
      activeAsrProfileId: 'asr_1',
      activeLlmProfileId: 'llm_1',
      enableAnimations: false,
      uiStyle: 'md3',
      md3Seed: 'sage',
    });

    const sanitized = stripSettingsSecrets(modeWithHeaders);
    expect(sanitized.asr.apiKey).toBe('');
    expect(sanitized.llm.apiKey).toBe('');
    expect(sanitized.llm.customHeaders).toBe('');
    expect(sanitized.llm.temperature).toBe('0.7');
    expect(sanitized.llm.providerOptions).toBe('{"thinking":{"type":"disabled"}}');
    expect(sanitized.asrProfiles).toHaveLength(1);
    expect(sanitized.asrProfiles[0].config.apiKey).toBe('');
    expect(sanitized.llmProfiles).toHaveLength(1);
    expect(sanitized.llmProfiles[0].config.apiKey).toBe('');
    expect(sanitized.llmProfiles[0].config.customHeaders).toBe('');
    expect(modeWithHeaders.llm.customHeaders).toContain('header-secret');
    expect(sanitized.activeAsrProfileId).toBe('asr_1');
    expect(sanitized.activeLlmProfileId).toBe('llm_1');
    expect(sanitized.asr.model).toBe('whisper-large-v3-turbo');
    expect(sanitized.llm.model).toBe('deepseek-chat');
    expect(sanitized.enableAnimations).toBe(false);
    expect(sanitized.uiStyle).toBe('md3');
    expect(sanitized.md3Seed).toBe('sage');

    expect(mergeSettings(undefined).llm.customHeaders).toBe('');
    expect(mergeSettings(undefined).llm.providerOptions).toBe('');
    expect(mergeSettings(undefined).llm.temperature).toBe('');
    expect(
      mergeSettings({
        llm: {
          ...DEFAULT_SETTINGS.llm,
          customHeaders: 123 as unknown as string,
          providerOptions: 123 as unknown as string,
          temperature: 0.7 as unknown as string,
        },
      }).llm,
    ).toMatchObject({ customHeaders: '', providerOptions: '', temperature: '' });
    expect(
      mergeSettings({
        llmProfiles: [
          {
            id: 'llm_bad',
            name: 'Bad headers',
            config: {
              ...DEFAULT_SETTINGS.llm,
              customHeaders: null as unknown as string,
              providerOptions: [] as unknown as string,
              temperature: false as unknown as string,
            },
            updatedAt: 1,
          },
        ],
      }).llmProfiles[0].config,
    ).toMatchObject({ customHeaders: '', providerOptions: '', temperature: '' });

    const fallback = mergeSettings({ uiStyle: 'invalid' as any, md3Seed: 'unknown' as any });
    expect(fallback.uiStyle).toBe('minimal');
    expect(fallback.md3Seed).toBe('indigo');
    expect(fallback.asrProfiles).toEqual([]);
    expect(fallback.llmProfiles).toEqual([]);
  });

  it('normalizes malformed usage stores safely', () => {
    const store = normalizeUsageStore({
      updatedAt: 12345,
      byModel: {
        'llm:deepseek:deepseek-chat': {
          kind: 'llm',
          provider: 'deepseek',
          model: 'deepseek-chat',
          requests: 2,
          inputTokens: 1000,
          outputTokens: 500,
          totalTokens: 1500,
        },
      },
      recent: [{ id: '1', timestamp: 12345, kind: 'llm', action: 'summary', provider: 'deepseek', model: 'deepseek-chat', inputTokens: 500, outputTokens: 250, totalTokens: 750, estimated: false }],
    });
    expect(store.updatedAt).toBe(12345);
    expect(store.byModel['llm:deepseek:deepseek-chat'].totalTokens).toBe(1500);
    expect(store.byModel['llm:deepseek:deepseek-chat'].audioSeconds).toBe(0);
    expect(store.recent).toHaveLength(1);
  });

  it('backfills daily buckets from recent events and builds contiguous N-day chart series', () => {
    const now = new Date('2026-12-16T12:00:00').getTime();
    const yesterday = now - 86_400_000;
    const store = normalizeUsageStore({
      updatedAt: now,
      byModel: {},
      recent: [
        {
          id: 'e1',
          timestamp: now,
          kind: 'llm',
          action: 'summary',
          provider: 'deepseek',
          model: 'deepseek-chat',
          inputTokens: 1200,
          outputTokens: 400,
          totalTokens: 1600,
          estimated: false,
        },
        {
          id: 'e2',
          timestamp: yesterday,
          kind: 'asr',
          action: 'asr',
          provider: 'groq',
          model: 'whisper-large-v3-turbo',
          inputTokens: 0,
          outputTokens: 900,
          totalTokens: 900,
          estimated: true,
          audioSeconds: 185,
        },
      ],
    });

    const todayKey = formatLocalDateKey(now);
    const yesterdayKey = formatLocalDateKey(yesterday);
    expect(store.byDay[todayKey].llmTokens).toBe(1600);
    expect(store.byDay[todayKey].byModel?.['llm:deepseek:deepseek-chat']).toBe(1600);
    expect(store.byDay[yesterdayKey].asrTokens).toBe(900);
    expect(store.byDay[yesterdayKey].byModel?.['asr:groq:whisper-large-v3-turbo']).toBe(900);
    expect(store.byDay[yesterdayKey].asrAudioSeconds).toBe(185);

    const series = getDailyUsageSeries(store, 7, now);
    expect(series).toHaveLength(7);
    expect(series[6].date).toBe(todayKey);
    expect(series[6].llmTokens).toBe(1600);
    expect(series[5].date).toBe(yesterdayKey);
    expect(series[5].asrTokens).toBe(900);
    expect(series[0].llmTokens).toBe(0);
  });

  it('assigns brand colors for known models and marks unknown models as unfilled', () => {
    const deepseek = getModelBrandTheme('deepseek-chat', 'deepseek');
    expect(deepseek.known).toBe(true);
    expect(deepseek.brandId).toBe('deepseek');
    expect(deepseek.color).toBe('#2563EB');

    const glm = getModelBrandTheme('glm-4-flash', 'custom');
    expect(glm.known).toBe(true);
    expect(glm.brandId).toBe('glm');
    expect(glm.color).toBe('#64748B');

    const groqWhisper = getModelBrandTheme('whisper-large-v3-turbo', 'groq');
    expect(groqWhisper.known).toBe(true);
    expect(groqWhisper.brandId).toBe('groq');

    const unknown = getModelBrandTheme('my-private-finetune-v2', 'custom');
    expect(unknown.known).toBe(false);
  });
});
