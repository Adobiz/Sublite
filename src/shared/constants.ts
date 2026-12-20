import type {
  AsrProviderPreset,
  LlmProviderPreset,
  Md3SeedColor,
  SubliteSettings,
  SummaryPresetId,
} from './types';

export interface ProviderPresetMeta {
  label: string;
  baseUrl: string;
  defaultModel: string;
  needsKey: boolean;
  hint: string;
}

export const ASR_PRESETS: Record<AsrProviderPreset, ProviderPresetMeta> = {
  groq: {
    label: 'Groq Whisper（极速 / 含精确时间戳）',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'whisper-large-v3-turbo',
    needsKey: true,
    hint: '免费额度高，10分钟音频通常3-8秒出完整时间戳字幕',
  },
  siliconflow: {
    label: '硅基流动 SenseVoice（国内直连）',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'FunAudioLLM/SenseVoiceSmall',
    needsKey: true,
    hint: '国内网络直连速度快，中文识别精准（按句估算时间戳）',
  },
  openai: {
    label: 'OpenAI / 兼容 Whisper 接口',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'whisper-1',
    needsKey: true,
    hint: '兼容任何 OpenAI /v1/audio/transcriptions 接口',
  },
  local: {
    label: '本地 Companion / 自定义端点',
    baseUrl: 'http://127.0.0.1:18765/transcribe',
    defaultModel: 'faster-whisper',
    needsKey: false,
    hint: '直接发送视频 URL 给本地服务（适合 YouTube 无字幕或超长视频）',
  },
};

export const LLM_PRESETS: Record<LlmProviderPreset, ProviderPresetMeta> = {
  deepseek: {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    needsKey: true,
    hint: '性价比极高，国内直连',
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    needsKey: true,
    hint: '通用稳定',
  },
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.0-flash-001',
    needsKey: true,
    hint: '聚合多模型，推荐 Gemini Flash / Claude Haiku',
  },
  'opencode-go': {
    label: 'OpenCode Go',
    baseUrl: 'https://opencode.ai/inference/go/v1',
    defaultModel: 'deepseek-v4.1-flash',
    needsKey: true,
    hint: 'OpenCode Go 官方 API，会自动携带 x-opencode-session；Base URL 使用 API 地址，不要填控制台页面',
  },
  gemini: {
    label: 'Google Gemini (OpenAI 兼容)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    needsKey: true,
    hint: '超长上下文，适合长视频总结',
  },
  ollama: {
    label: 'Ollama（本地模型）',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    needsKey: false,
    hint: '完全本地免费运行，需开启 OLLAMA_ORIGINS=*',
  },
  custom: {
    label: '自定义 OpenAI 兼容接口',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    needsKey: true,
    hint: '支持任意 OpenAI Chat Completions 兼容端点',
  },
};

export const DEFAULT_SETTINGS: SubliteSettings = {
  asr: {
    preset: 'groq',
    baseUrl: ASR_PRESETS.groq.baseUrl,
    apiKey: '',
    model: ASR_PRESETS.groq.defaultModel,
    language: '',
  },
  llm: {
    preset: 'deepseek',
    baseUrl: LLM_PRESETS.deepseek.baseUrl,
    apiKey: '',
    model: LLM_PRESETS.deepseek.defaultModel,
    temperature: '',
    providerOptions: '',
    customHeaders: '',
  },
  asrProfiles: [],
  llmProfiles: [],
  autoPolishAsr: false,
  autoSummarizeOnOpen: false,
  enableAnimations: true,
  uiStyle: 'minimal',
  md3Seed: 'indigo',
  summaryLanguage: '简体中文',
  maxCacheEntries: 100,
};

export const MD3_SEED_OPTIONS: Array<{
  id: Md3SeedColor;
  label: string;
  swatch: string;
  swatchSecondary: string;
}> = [
  { id: 'indigo', label: '靛蓝', swatch: '#4F46E5', swatchSecondary: '#E0E7FF' },
  { id: 'sage', label: '鼠尾草', swatch: '#2E6B4E', swatchSecondary: '#D1F2DF' },
  { id: 'ocean', label: '海雾青', swatch: '#00677F', swatchSecondary: '#C4EEF9' },
  { id: 'terracotta', label: '暖陶土', swatch: '#9A4522', swatchSecondary: '#FFDBCE' },
  { id: 'rose', label: '莓果红', swatch: '#984061', swatchSecondary: '#FFD9E2' },
];

export const SUMMARY_PRESETS: Array<{ id: SummaryPresetId; label: string; shortLabel: string }> = [
  { id: 'summary', label: '核心摘要', shortLabel: '摘要' },
  { id: 'outline', label: '时间线大纲', shortLabel: '大纲' },
  { id: 'keypoints', label: '关键要点', shortLabel: '要点' },
];

export const MAX_DIRECT_AUDIO_BYTES = 24 * 1024 * 1024; // 24 MB (safe under 25 MB Whisper limit)
export const STORAGE_KEY_SETTINGS = 'sublite_settings_v1';
export const STORAGE_KEY_META = 'sublite_meta_v1';
export const STORAGE_KEY_USAGE = 'sublite_usage_v1';
