/**
 * Parse optional provider options JSON passed through to the chat completion body.
 * Must be a plain JSON object, e.g. {"thinking":{"type":"disabled"}}.
 */
export function parseProviderOptions(raw: string | undefined): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`提供商选项 JSON 格式错误：${detail}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('提供商选项必须是一个 JSON 对象，例如 {"thinking":{"type":"disabled"}}');
  }
  return parsed as Record<string, unknown>;
}

/** Parse optional temperature; blank uses the caller's default. */
export function parseTemperature(raw: string | undefined): number | undefined {
  if (!raw || !raw.trim()) return undefined;
  const value = Number(raw.trim());
  if (!Number.isFinite(value)) {
    throw new Error('温度必须是有效数字');
  }
  if (value < 0 || value > 2) {
    throw new Error('温度需在 0 到 2 之间');
  }
  return value;
}
