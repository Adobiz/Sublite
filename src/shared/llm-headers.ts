const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const HEADER_VALUE_CONTROL_RE = /[\u0000-\u0008\u000A-\u001F\u007F]/;

// Fetch forbids extensions from overriding these request headers.
const FORBIDDEN_HEADERS = new Set([
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'permissions-policy',
  'referer',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
]);

const AUTH_HEADER_NAMES = new Set([
  'authorization',
  'x-api-key',
  'api-key',
  'x-goog-api-key',
  'x-auth-token',
  'x-access-token',
]);

function isForbiddenHeaderName(lowerName: string): boolean {
  return (
    FORBIDDEN_HEADERS.has(lowerName) ||
    lowerName.startsWith('proxy-') ||
    lowerName.startsWith('sec-')
  );
}

function validateHeaderName(name: string, context: string): string {
  if (!name || !HEADER_NAME_RE.test(name)) {
    throw new Error(`${context}包含无效的请求头名称`);
  }
  const lowerName = name.toLowerCase();
  if (isForbiddenHeaderName(lowerName)) {
    throw new Error(`${context}使用了浏览器禁止扩展修改的请求头「${name}」`);
  }
  return lowerName;
}

function validateHeaderValue(name: string, value: string, context: string): string {
  if (!value) {
    throw new Error(`${context}「${name}」缺少值`);
  }
  if (HEADER_VALUE_CONTROL_RE.test(value)) {
    throw new Error(`${context}「${name}」包含非法控制字符`);
  }
  return value;
}

function parseHeaderJson(trimmed: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`请求头 JSON 格式错误：${detail}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('请求头必须是一个 JSON 对象，例如 {"x-opencode-session":"..."}');
  }

  const headers: Record<string, string> = {};
  const seen = new Map<string, string>();
  for (const [name, rawValue] of Object.entries(parsed as Record<string, unknown>)) {
    const lowerName = validateHeaderName(name, '请求头');
    const previous = seen.get(lowerName);
    if (previous !== undefined) {
      throw new Error(`请求头「${name}」与「${previous}」重复`);
    }
    if (
      typeof rawValue !== 'string' &&
      typeof rawValue !== 'number' &&
      typeof rawValue !== 'boolean'
    ) {
      throw new Error(`请求头「${name}」的值必须是字符串`);
    }
    const value = validateHeaderValue(name, String(rawValue).trim(), '请求头');
    seen.set(lowerName, name);
    headers[name] = value;
  }
  return headers;
}

/**
 * Parse user-supplied LLM request headers.
 * Accepts a JSON object (e.g. {"x-opencode-session":"abc"}) or legacy
 * `Name: value` lines; blank lines and `#` comments are ignored in line mode.
 */
export function parseCustomHeaders(raw: string | undefined): Record<string, string> {
  if (!raw || !raw.trim()) return {};
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseHeaderJson(trimmed);
  }

  const headers: Record<string, string> = {};
  const seenLines = new Map<string, number>();
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;

    const colon = line.indexOf(':');
    if (colon <= 0) {
      throw new Error(`自定义请求头第 ${lineNo} 行格式错误，请使用「Header-Name: 值」`);
    }
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    const context = `自定义请求头第 ${lineNo} 行`;
    const lowerName = validateHeaderName(name, context);
    validateHeaderValue(name, value, context);
    const previousLine = seenLines.get(lowerName);
    if (previousLine !== undefined) {
      throw new Error(`${context}与第 ${previousLine} 行重复：${name}`);
    }
    seenLines.set(lowerName, lineNo);
    headers[name] = value;
  }
  return headers;
}

export function hasCustomAuthHeader(headers: Record<string, string>): boolean {
  return Object.keys(headers).some((name) => AUTH_HEADER_NAMES.has(name.toLowerCase()));
}

export function hasHeader(headers: Record<string, string>, name: string): boolean {
  const target = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === target);
}

/** Set a header while replacing any existing key that differs only by case. */
export function setHeader(headers: Record<string, string>, name: string, value: string): void {
  const target = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) delete headers[key];
  }
  headers[name] = value;
}
