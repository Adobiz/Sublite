import { afterEach, describe, expect, it, vi } from 'vitest';
import { LLM_PRESETS } from '../src/shared/constants';
import { hasCustomAuthHeader, parseCustomHeaders } from '../src/shared/llm-headers';
import { parseProviderOptions, parseTemperature } from '../src/shared/llm-options';
import { completeChat, streamChatCompletion } from '../src/services/llm';
import type { LlmConfig } from '../src/shared/types';

const baseConfig: LlmConfig = {
  preset: 'custom',
  baseUrl: 'https://api.example.test/v1',
  apiKey: 'sk-test',
  model: 'test-model',
  temperature: '',
  providerOptions: '',
  customHeaders: '',
};

function headersOf(call: unknown[]): Record<string, string> {
  const init = call[1] as RequestInit;
  const headers = init.headers as Record<string, string>;
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    normalized[key.toLowerCase()] = value;
  }
  return normalized;
}

function rawHeaderKeys(call: unknown[]): string[] {
  const init = call[1] as RequestInit;
  return Object.keys(init.headers as Record<string, string>);
}

function bodyOf(call: unknown[]): Record<string, any> {
  const init = call[1] as RequestInit;
  return JSON.parse(String(init.body));
}

function okJson(content = 'OK') {
  return Response.json({ choices: [{ message: { content } }] });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('custom LLM request headers', () => {
  it('parses Name: value lines with comments and values containing colons', () => {
    expect(
      parseCustomHeaders(
        '# per-session routing\n\n  x-opencode-session : abc-123  \nHTTP-Referer: https://example.com/path\nX-Title: Sublite\n',
      ),
    ).toEqual({
      'x-opencode-session': 'abc-123',
      'HTTP-Referer': 'https://example.com/path',
      'X-Title': 'Sublite',
    });
    expect(parseCustomHeaders('')).toEqual({});
  });

  it('rejects malformed, forbidden, duplicate, and control-character headers', () => {
    expect(() => parseCustomHeaders('MissingColon')).toThrow(/第 1 行格式错误/);
    expect(() => parseCustomHeaders('Bad Name: value')).toThrow(/无效的请求头名称/);
    expect(() => parseCustomHeaders('Host: evil.example')).toThrow(/禁止扩展修改/);
    expect(() => parseCustomHeaders('Sec-Fetch-Site: cross-site')).toThrow(/禁止扩展修改/);
    expect(() => parseCustomHeaders('Proxy-Connection: keep-alive')).toThrow(/禁止扩展修改/);
    expect(() => parseCustomHeaders('X-Test: \n')).toThrow(/缺少值/);
    expect(() => parseCustomHeaders('X-Test: a\rb')).toThrow(/非法控制字符/);
    expect(() => parseCustomHeaders('X-Test: a\nx-test: b')).toThrow(/重复/);
  });

  it('parses request headers in JSON object format like the provider settings UI', () => {
    expect(
      parseCustomHeaders('{\n  "x-opencode-session": "x-opencode-session",\n  "X-Custom": "yes",\n  "X-Count": 2\n}'),
    ).toEqual({
      'x-opencode-session': 'x-opencode-session',
      'X-Custom': 'yes',
      'X-Count': '2',
    });
    expect(() => parseCustomHeaders('{"x-test": }')).toThrow(/请求头 JSON 格式错误/);
    expect(() => parseCustomHeaders('["x-test"]')).toThrow(/不是|必须是一个 JSON 对象/);
    expect(() => parseCustomHeaders('{"Host": "evil"}')).toThrow(/禁止扩展修改/);
    expect(() => parseCustomHeaders('{"X-Test": {"nested": true}}')).toThrow(/值必须是字符串/);
    expect(() => parseCustomHeaders('{"X-Test": "a", "x-test": "b"}')).toThrow(/重复/);
  });

  it('validates provider options JSON and temperature range', () => {
    expect(parseProviderOptions('')).toEqual({});
    expect(parseProviderOptions('{"thinking":{"type":"disabled"}}')).toEqual({
      thinking: { type: 'disabled' },
    });
    expect(() => parseProviderOptions('{bad')).toThrow(/提供商选项 JSON 格式错误/);
    expect(() => parseProviderOptions('[]')).toThrow(/必须是一个 JSON 对象/);
    expect(() => parseProviderOptions('null')).toThrow(/必须是一个 JSON 对象/);

    expect(parseTemperature('')).toBeUndefined();
    expect(parseTemperature('0')).toBe(0);
    expect(parseTemperature(' 0.7 ')).toBe(0.7);
    expect(parseTemperature('2')).toBe(2);
    expect(() => parseTemperature('abc')).toThrow(/有效数字/);
    expect(() => parseTemperature('-0.1')).toThrow(/0 到 2/);
    expect(() => parseTemperature('2.1')).toThrow(/0 到 2/);
  });

  it('merges provider options into the request body and applies configured temperature', async () => {
    const fetchMock = vi.fn(async () => okJson());
    vi.stubGlobal('fetch', fetchMock);

    await completeChat(
      {
        ...baseConfig,
        temperature: '0.7',
        providerOptions:
          '{"thinking":{"type":"disabled"},"reasoning_effort":"low","model":"should-not-override","temperature":1.9}',
      },
      [{ role: 'user', content: 'hi' }],
    );

    const body = bodyOf(fetchMock.mock.calls[0]);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.reasoning_effort).toBe('low');
    expect(body.temperature).toBe(0.7);
    expect(body.model).toBe('test-model');
    expect(body.stream).toBe(false);
  });

  it('uses configured temperature for streamed requests and keeps fallback defaults when blank', async () => {
    mockFetchSequence([okJson(), okJson(), okJson()]);

    await streamChatCompletion(
      { ...baseConfig, temperature: '0.2' },
      [{ role: 'user', content: 'hi' }],
      () => {},
      undefined,
      { temperature: 0.1 },
    );
    expect(bodyOf(fetchMockGlobal().mock.calls[0]).temperature).toBe(0.2);

    await streamChatCompletion(
      { ...baseConfig, temperature: '' },
      [{ role: 'user', content: 'hi' }],
      () => {},
      undefined,
      { temperature: 0.1 },
    );
    expect(bodyOf(fetchMockGlobal().mock.calls[1]).temperature).toBe(0.1);

    await streamChatCompletion(
      { ...baseConfig, temperature: '' },
      [{ role: 'user', content: 'hi' }],
      () => {},
    );
    expect(bodyOf(fetchMockGlobal().mock.calls[2]).temperature).toBe(0.3);
  });

  it('rejects invalid provider options or temperature before sending a request', async () => {
    const fetchMock = vi.fn(async () => okJson());
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      completeChat({ ...baseConfig, providerOptions: '{oops' }, [{ role: 'user', content: 'hi' }]),
    ).rejects.toThrow(/提供商选项 JSON 格式错误/);
    await expect(
      completeChat({ ...baseConfig, temperature: '3' }, [{ role: 'user', content: 'hi' }]),
    ).rejects.toThrow(/0 到 2/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('turns HTML error pages into actionable Base URL guidance instead of dumping markup', async () => {
    const html =
      '<!DOCTYPE html><html lang="en" dir="ltr" data-color-scheme="dark"><head><meta charset="utf-8"></head><body>Not found</body></html>';
    const fetchMock = vi.fn(async () =>
      new Response(html, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    let message = '';
    try {
      await completeChat(
        { ...baseConfig, baseUrl: 'https://opencode.ai/console/go/v1' },
        [{ role: 'user', content: 'hi' }],
      );
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toContain('返回了网页');
    expect(message).toContain('https://opencode.ai/console/go/v1/chat/completions');
    expect(message).toContain('https://opencode.ai/inference/go/v1');
    expect(message).not.toContain('<!DOCTYPE html>');
  });

  it('also rejects HTML pages returned with HTTP 200', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response('<!DOCTYPE html><html><body>Console page</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      ),
    );

    await expect(
      completeChat(
        { ...baseConfig, baseUrl: 'https://opencode.ai/console/go/v1' },
        [{ role: 'user', content: 'hi' }],
      ),
    ).rejects.toThrow(/返回了网页/);
  });

  it('provides an OpenCode Go preset with the official API base URL', () => {
    expect(LLM_PRESETS['opencode-go'].baseUrl).toBe('https://opencode.ai/inference/go/v1');
    expect(LLM_PRESETS['opencode-go'].defaultModel).toBe('deepseek-v4.1-flash');
  });

  it('detects common auth headers supplied by the user', () => {
    expect(hasCustomAuthHeader(parseCustomHeaders('Authorization: Bearer token'))).toBe(true);
    expect(hasCustomAuthHeader(parseCustomHeaders('X-API-Key: token'))).toBe(true);
    expect(hasCustomAuthHeader(parseCustomHeaders('x-opencode-session: abc'))).toBe(false);
  });

  it('attaches custom headers to requests and overrides default headers case-insensitively', async () => {
    const fetchMock = vi.fn(async () => okJson());
    vi.stubGlobal('fetch', fetchMock);

    const reply = await completeChat(
      {
        ...baseConfig,
        customHeaders:
          'Authorization: Token custom-auth\nX-Custom: yes\ncontent-type: application/json; charset=utf-8',
      },
      [{ role: 'user', content: 'hi' }],
    );
    expect(reply).toBe('OK');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const call = fetchMock.mock.calls[0];
    const headers = headersOf(call);
    expect(headers.authorization).toBe('Token custom-auth');
    expect(headers['x-custom']).toBe('yes');
    expect(headers['content-type']).toBe('application/json; charset=utf-8');
    expect(rawHeaderKeys(call).filter((key) => key.toLowerCase() === 'authorization')).toHaveLength(1);
    expect(rawHeaderKeys(call).filter((key) => key.toLowerCase() === 'content-type')).toHaveLength(1);
  });

  it('allows an empty API key when a custom auth header is provided', async () => {
    const fetchMock = vi.fn(async () => okJson());
    vi.stubGlobal('fetch', fetchMock);

    await completeChat(
      {
        ...baseConfig,
        apiKey: '',
        customHeaders: 'Authorization: Bearer from-custom-header',
      },
      [{ role: 'user', content: 'hi' }],
    );
    expect(headersOf(fetchMock.mock.calls[0]).authorization).toBe('Bearer from-custom-header');
  });

  it('surfaces custom header parse errors before sending a request', async () => {
    const fetchMock = vi.fn(async () => okJson());
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      completeChat({ ...baseConfig, customHeaders: 'Bad Header: x' }, [{ role: 'user', content: 'hi' }]),
    ).rejects.toThrow(/无效的请求头名称/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('adds x-opencode-session for opencode.ai but keeps a user-provided one', async () => {
    mockFetchSequence([okJson(), okJson()]);

    await streamChatCompletion(
      { ...baseConfig, baseUrl: 'https://opencode.ai/zen/go/v1' },
      [{ role: 'user', content: 'hi' }],
      () => {},
      undefined,
      { sessionId: 'auto-session' },
    );
    expect(headersOf(fetchMockGlobal().mock.calls[0])['x-opencode-session']).toBe('auto-session');

    await streamChatCompletion(
      {
        ...baseConfig,
        baseUrl: 'https://opencode.ai/zen/go/v1',
        customHeaders: 'X-OpenCode-Session: user-session',
      },
      [{ role: 'user', content: 'hi' }],
      () => {},
      undefined,
      { sessionId: 'auto-session' },
    );
    const secondCall = fetchMockGlobal().mock.calls[1];
    expect(headersOf(secondCall)['x-opencode-session']).toBe('user-session');
    expect(rawHeaderKeys(secondCall).filter((key) => key.toLowerCase() === 'x-opencode-session')).toHaveLength(1);
  });

  it('retries once with x-opencode-session on compatible third-party endpoints', async () => {
    const missing = () =>
      Response.json(
        { error: { message: 'Request is missing x-opencode-session and cannot be routed efficiently.' } },
        { status: 400 },
      );
    mockFetchSequence([missing(), okJson()]);

    const reply = await streamChatCompletion(
      baseConfig,
      [{ role: 'user', content: 'hi' }],
      () => {},
      undefined,
      { sessionId: 'retry-session' },
    );
    expect(reply).toBe('OK');
    expect(fetchMockGlobal()).toHaveBeenCalledTimes(2);
    expect(headersOf(fetchMockGlobal().mock.calls[0])['x-opencode-session']).toBeUndefined();
    expect(headersOf(fetchMockGlobal().mock.calls[1])['x-opencode-session']).toBe('retry-session');
  });

  it('does not retry when the user already supplied x-opencode-session and the gateway rejects it', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json(
        { error: { message: 'Request is missing x-opencode-session and cannot be routed efficiently.' } },
        { status: 400 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      completeChat(
        { ...baseConfig, customHeaders: 'x-opencode-session: user-session' },
        [{ role: 'user', content: 'hi' }],
      ),
    ).rejects.toThrow(/已包含 x-opencode-session/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

let fetchMockRef: ReturnType<typeof vi.fn> | null = null;
function mockFetchSequence(responses: Response[]) {
  fetchMockRef = vi.fn(async () => responses.shift() ?? okJson());
  vi.stubGlobal('fetch', fetchMockRef);
}
function fetchMockGlobal(): ReturnType<typeof vi.fn> {
  if (!fetchMockRef) throw new Error('fetch mock not initialized');
  return fetchMockRef;
}
