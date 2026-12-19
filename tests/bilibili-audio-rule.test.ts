import { afterEach, describe, expect, it, vi } from 'vitest';
import wxtConfig from '../wxt.config';
import {
  BILIBILI_AUDIO_RULE_ID,
  buildBilibiliAudioHeaderRule,
  clearBilibiliAudioHeaderRule,
  withBilibiliAudioHeaderRule,
} from '../src/services/bilibili-audio-rule';

const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubChrome() {
  const updateSessionRules = vi.fn(
    async (_options: { removeRuleIds?: number[]; addRules?: unknown[] }) => {},
  );
  vi.stubGlobal('chrome', {
    runtime: { getURL: (path: string) => `chrome-extension://${EXTENSION_ID}/${path}` },
    declarativeNetRequest: { updateSessionRules },
  });
  return updateSessionRules;
}

describe('bilibili audio header DNR rule', () => {
  it('only matches extension-initiated non-tab audio XHR/fetch requests', () => {
    const rule = buildBilibiliAudioHeaderRule(EXTENSION_ID);
    expect(rule.id).toBe(BILIBILI_AUDIO_RULE_ID);
    expect(rule.action.type).toBe('modifyHeaders');
    expect(rule.action.requestHeaders).toEqual([
      { header: 'Referer', operation: 'set', value: 'https://www.bilibili.com/' },
      { header: 'Origin', operation: 'set', value: 'https://www.bilibili.com' },
    ]);
    expect(rule.condition).toEqual({
      initiatorDomains: [EXTENSION_ID],
      requestDomains: ['bilivideo.com', 'bilivideo.cn', 'hdslb.com'],
      resourceTypes: ['xmlhttprequest'],
      tabIds: [-1],
    });
    expect(rule.condition.resourceTypes).not.toContain('image');
    expect(rule.condition.resourceTypes).not.toContain('main_frame');
    expect(rule.condition.resourceTypes).not.toContain('other');
    expect(rule.condition.excludedInitiatorDomains).toBeUndefined();
  });

  it('does not register a global static header rule in the manifest', () => {
    const manifest = (wxtConfig as any).manifest({ browser: 'chrome' });
    expect(manifest.declarative_net_request).toBeUndefined();
    expect(JSON.stringify(manifest)).not.toContain('bilibili-audio.json');
  });

  it('rejects an invalid extension initiator domain', () => {
    expect(() => buildBilibiliAudioHeaderRule('sublite@sublite.app')).toThrow();
    expect(() => buildBilibiliAudioHeaderRule('')).toThrow();
  });

  it('installs the session rule only while the audio download is running, then removes it', async () => {
    const updateSessionRules = stubChrome();
    let ruleActiveDuringTask = false;
    const result = await withBilibiliAudioHeaderRule(async () => {
      ruleActiveDuringTask = updateSessionRules.mock.calls.length === 1;
      return 'done';
    });

    expect(result).toBe('done');
    expect(ruleActiveDuringTask).toBe(true);
    expect(updateSessionRules).toHaveBeenCalledTimes(2);
    expect(updateSessionRules.mock.calls[0][0]).toMatchObject({
      removeRuleIds: [BILIBILI_AUDIO_RULE_ID],
      addRules: [buildBilibiliAudioHeaderRule(EXTENSION_ID)],
    });
    expect(updateSessionRules.mock.calls[1][0]).toEqual({
      removeRuleIds: [BILIBILI_AUDIO_RULE_ID],
    });
  });

  it('removes the session rule when the download fails', async () => {
    const updateSessionRules = stubChrome();
    await expect(
      withBilibiliAudioHeaderRule(async () => {
        throw new Error('download failed');
      }),
    ).rejects.toThrow('download failed');
    expect(updateSessionRules).toHaveBeenCalledTimes(2);
    expect(updateSessionRules.mock.calls[1][0]).toEqual({
      removeRuleIds: [BILIBILI_AUDIO_RULE_ID],
    });
  });

  it('shares one rule across concurrent downloads and removes it after the last one', async () => {
    const updateSessionRules = stubChrome();
    let releaseA!: () => void;
    let releaseB!: () => void;
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const gateB = new Promise<void>((resolve) => {
      releaseB = resolve;
    });

    const taskA = withBilibiliAudioHeaderRule(async () => {
      await gateA;
      return 'a';
    });
    const taskB = withBilibiliAudioHeaderRule(async () => {
      await gateB;
      return 'b';
    });

    await Promise.resolve();
    expect(updateSessionRules).toHaveBeenCalledTimes(1);
    releaseA();
    await expect(taskA).resolves.toBe('a');
    expect(updateSessionRules).toHaveBeenCalledTimes(1);
    releaseB();
    await expect(taskB).resolves.toBe('b');
    expect(updateSessionRules).toHaveBeenCalledTimes(2);
    expect(updateSessionRules.mock.calls[1][0]).toEqual({
      removeRuleIds: [BILIBILI_AUDIO_RULE_ID],
    });
  });

  it('clears any leftover session rule on worker startup', async () => {
    const updateSessionRules = stubChrome();
    await clearBilibiliAudioHeaderRule();
    expect(updateSessionRules).toHaveBeenCalledWith({
      removeRuleIds: [BILIBILI_AUDIO_RULE_ID],
    });
  });

  it('runs the task unchanged when DNR is unavailable', async () => {
    vi.stubGlobal('chrome', {
      runtime: { getURL: () => `chrome-extension://${EXTENSION_ID}/` },
    });
    await expect(withBilibiliAudioHeaderRule(async () => 42)).resolves.toBe(42);
    await expect(clearBilibiliAudioHeaderRule()).resolves.toBeUndefined();
  });
});
