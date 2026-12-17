import type { UsageKind } from './types';

export interface ModelBrandTheme {
  /** Normalized brand identifier */
  brandId: string;
  /** Human-readable brand label */
  brandLabel: string;
  /** Whether this model matched a known brand palette (unknown models get NO area fill) */
  known: boolean;
  /** Concrete hex stroke / bar / dot color (safe in SVG gradients and CSS) */
  color: string;
  /** Soft background tint for badges (concrete rgba) */
  softBg: string;
}

interface BrandRule {
  brandId: string;
  brandLabel: string;
  color: string;
  softBg: string;
  /** Regex tested against lowercased `${model} ${provider}` */
  pattern: RegExp;
}

const BRAND_RULES: BrandRule[] = [
  {
    brandId: 'deepseek',
    brandLabel: 'DeepSeek',
    color: '#2563EB', // DeepSeek 蓝
    softBg: 'rgba(37, 99, 235, 0.14)',
    pattern: /\bdeepseek\b|deepseek[-_/]/i,
  },
  {
    brandId: 'glm',
    brandLabel: 'GLM',
    color: '#64748B', // 智谱 GLM 灰
    softBg: 'rgba(100, 116, 139, 0.16)',
    pattern: /\b(?:chat)?glm\b|glm[-_.]?\d|zhipu|bigmodel/i,
  },
  {
    brandId: 'claude',
    brandLabel: 'Claude',
    color: '#D97757', // Anthropic 暖陶橙
    softBg: 'rgba(217, 119, 87, 0.15)',
    pattern: /claude|anthropic/i,
  },
  {
    brandId: 'gemini',
    brandLabel: 'Gemini',
    color: '#4285F4', // Google Gemini 蓝
    softBg: 'rgba(66, 133, 244, 0.14)',
    pattern: /gemini|gemma|generativelanguage/i,
  },
  {
    brandId: 'qwen',
    brandLabel: 'Qwen',
    color: '#7C3AED', // 通义千问紫
    softBg: 'rgba(124, 58, 237, 0.14)',
    pattern: /qwen|qwq|tongyi|dashscope/i,
  },
  {
    brandId: 'kimi',
    brandLabel: 'Kimi',
    color: '#0EA5E9', // 月之暗面天青
    softBg: 'rgba(14, 165, 233, 0.14)',
    pattern: /kimi|moonshot/i,
  },
  {
    brandId: 'doubao',
    brandLabel: '豆包',
    color: '#06B6D4', // 字节豆包湖蓝
    softBg: 'rgba(6, 182, 212, 0.14)',
    pattern: /doubao|skylark|bytedance|volcengine/i,
  },
  {
    brandId: 'minimax',
    brandLabel: 'MiniMax',
    color: '#E11D48', // MiniMax 玫红
    softBg: 'rgba(225, 29, 72, 0.13)',
    pattern: /minimax|abab/i,
  },
  {
    brandId: 'sensevoice',
    brandLabel: 'SenseVoice',
    color: '#0D9488', // 硅基流动 / SenseVoice 碧青
    softBg: 'rgba(13, 148, 136, 0.15)',
    pattern: /sensevoice|funaudio|paraformer|cosyvoice|siliconflow/i,
  },
  {
    brandId: 'groq',
    brandLabel: 'Groq',
    color: '#F55036', // Groq 珊瑚橙
    softBg: 'rgba(245, 80, 54, 0.14)',
    pattern: /\bgroq\b/i,
  },
  {
    brandId: 'openai',
    brandLabel: 'OpenAI',
    color: '#10A37F', // OpenAI 翠绿
    softBg: 'rgba(16, 163, 127, 0.15)',
    pattern: /\bgpt[-_.]?\d|\bo[134](?:[-_]|$)|chatgpt|\bopenai\b|whisper/i,
  },
  {
    brandId: 'llama',
    brandLabel: 'Llama',
    color: '#4F46E5', // Meta Llama 靛蓝
    softBg: 'rgba(79, 70, 229, 0.14)',
    pattern: /llama|meta[-_/]/i,
  },
  {
    brandId: 'mistral',
    brandLabel: 'Mistral',
    color: '#F97316', // Mistral 琥珀橙
    softBg: 'rgba(249, 115, 22, 0.14)',
    pattern: /mistral|mixtral|codestral|pixtral/i,
  },
  {
    brandId: 'grok',
    brandLabel: 'Grok',
    color: '#52525B', // xAI 深炭灰
    softBg: 'rgba(82, 82, 91, 0.16)',
    pattern: /\bgrok\b|\bxai\b/i,
  },
  {
    brandId: 'hunyuan',
    brandLabel: '混元',
    color: '#0052D9', // 腾讯混元蓝
    softBg: 'rgba(0, 82, 217, 0.14)',
    pattern: /hunyuan/i,
  },
  {
    brandId: 'ernie',
    brandLabel: '文心',
    color: '#2932E1', // 百度文心蓝
    softBg: 'rgba(41, 50, 225, 0.14)',
    pattern: /ernie|wenxin/i,
  },
  {
    brandId: 'yi',
    brandLabel: 'Yi',
    color: '#0284C7', // 零一万物蓝
    softBg: 'rgba(2, 132, 199, 0.14)',
    pattern: /\byi[-_.]|01ai/i,
  },
  {
    brandId: 'stepfun',
    brandLabel: '阶跃',
    color: '#6366F1',
    softBg: 'rgba(99, 102, 241, 0.14)',
    pattern: /\bstep[-_.]|stepfun/i,
  },
  {
    brandId: 'baichuan',
    brandLabel: '百川',
    color: '#D97706',
    softBg: 'rgba(217, 119, 6, 0.14)',
    pattern: /baichuan/i,
  },
];

const UNKNOWN_THEME: ModelBrandTheme = {
  brandId: 'unknown',
  brandLabel: '其他模型',
  known: false,
  color: '#94A3B8',
  softBg: 'rgba(148, 163, 184, 0.14)',
};

/**
 * Resolve brand color for a given model name & provider.
 * - Matches model name first so multi-model gateways (e.g. OpenRouter / Custom / Ollama)
 *   get the true model brand color (e.g. deepseek -> blue, glm -> gray).
 * - Falls back to provider only when provider itself is a known brand (e.g. groq, deepseek, gemini, siliconflow).
 * - Unrecognized models return `known: false` so line charts render WITHOUT area fill.
 */
export function getModelBrandTheme(
  model: string,
  provider?: string,
  _kind?: UsageKind,
): ModelBrandTheme {
  const cleanModel = (model || '').trim();
  const cleanProvider = (provider || '').trim();

  // Special case: Whisper hosted on Groq gets Groq coral, otherwise OpenAI green
  if (/whisper/i.test(cleanModel) && /^groq$/i.test(cleanProvider)) {
    const groqRule = BRAND_RULES.find((r) => r.brandId === 'groq')!;
    return {
      brandId: groqRule.brandId,
      brandLabel: groqRule.brandLabel,
      known: true,
      color: groqRule.color,
      softBg: groqRule.softBg,
    };
  }

  // 1. Check model name first (highest specificity)
  if (cleanModel) {
    for (const rule of BRAND_RULES) {
      if (rule.pattern.test(cleanModel)) {
        return {
          brandId: rule.brandId,
          brandLabel: rule.brandLabel,
          known: true,
          color: rule.color,
          softBg: rule.softBg,
        };
      }
    }
  }

  // 2. Check provider only if it is not a generic aggregator/custom wrapper
  if (cleanProvider && !/^(custom|openrouter|ollama|local|unknown)$/i.test(cleanProvider)) {
    for (const rule of BRAND_RULES) {
      if (rule.pattern.test(cleanProvider)) {
        return {
          brandId: rule.brandId,
          brandLabel: rule.brandLabel,
          known: true,
          color: rule.color,
          softBg: rule.softBg,
        };
      }
    }
  }

  return UNKNOWN_THEME;
}

/** Parse a `kind:provider:model` usage bucket key safely. */
export function parseUsageBucketKey(key: string): {
  kind: UsageKind;
  provider: string;
  model: string;
} {
  const firstColon = key.indexOf(':');
  const secondColon = firstColon >= 0 ? key.indexOf(':', firstColon + 1) : -1;
  if (firstColon < 0 || secondColon < 0) {
    return { kind: 'llm', provider: '', model: key };
  }
  const kind = key.slice(0, firstColon) === 'asr' ? 'asr' : 'llm';
  const provider = key.slice(firstColon + 1, secondColon);
  const model = key.slice(secondColon + 1);
  return { kind, provider, model };
}
