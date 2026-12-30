export const IMAGE_SIZES = ['1024x1024', '1536x1024', '1024x1536', '1792x1024', '1024x1792'];
export const VIDEO_SIZES = ['1280x720', '720x1280', '1920x1080', '1024x1024'];
export const VIDEO_SECONDS = [4, 5, 8, 10];
export const TTS_VOICES = ['alloy', 'ash', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer'];

export const PROVIDERS = [
  {
    id: 'avalai',
    name: 'AvalAI (اول‌ای‌آی)',
    shortName: 'AvalAI',
    baseUrl: 'https://api.avalai.ir/v1',
    protocol: 'openai',
    requiresKey: true,
    defaultModels: [
      'gpt-4o-mini',
      'gpt-4o',
      'gemini-2.5-flash',
      'claude-sonnet-4-5',
      'deepseek-chat'
    ],
    imageModels: ['gpt-image-1', 'dall-e-3', 'imagen-3.0-generate-002', 'flux-pro'],
    videoModels: ['sora-2', 'veo-3.1-generate-001', 'veo-3.0-generate-001', 'gen4_turbo'],
    ttsModels: ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd', 'gemini-2.5-flash-tts'],
    sttModel: 'whisper-1',
    extraHeaders: {}
  },
  {
    id: 'gapgpt',
    name: 'GapGPT (گپ‌جی‌پی‌تی)',
    shortName: 'GapGPT',
    baseUrl: 'https://api.gapgpt.ir/v1',
    protocol: 'openai',
    requiresKey: true,
    defaultModels: [
      'gpt-4o-mini',
      'gpt-4o',
      'gemini-2.5-flash',
      'claude-sonnet-4-5',
      'deepseek-chat'
    ],
    imageModels: ['gpt-image-1', 'dall-e-3'],
    videoModels: [],
    ttsModels: ['tts-1', 'tts-1-hd'],
    sttModel: 'whisper-1',
    extraHeaders: {}
  },
  {
    id: 'openai',
    name: 'OpenAI',
    shortName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    protocol: 'openai',
    requiresKey: true,
    defaultModels: ['gpt-4o-mini', 'gpt-4o', 'o4-mini', 'gpt-4.1-mini'],
    imageModels: ['gpt-image-1', 'dall-e-3'],
    videoModels: ['sora-2'],
    ttsModels: ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd'],
    sttModel: 'whisper-1',
    extraHeaders: {}
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    protocol: 'openai',
    requiresKey: true,
    defaultModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    imageModels: ['imagen-3.0-generate-002'],
    videoModels: [],
    ttsModels: [],
    sttModel: 'whisper-1',
    extraHeaders: {}
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    shortName: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    protocol: 'openai',
    requiresKey: true,
    defaultModels: [
      'google/gemini-2.5-flash',
      'anthropic/claude-sonnet-4',
      'openai/gpt-4o-mini',
      'deepseek/deepseek-r1'
    ],
    imageModels: ['google/gemini-2.5-flash-image'],
    videoModels: [],
    ttsModels: [],
    sttModel: 'whisper-1',
    extraHeaders: { 'X-Title': 'ChatDock' }
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    shortName: 'Claude',
    baseUrl: 'https://api.anthropic.com/v1',
    protocol: 'anthropic',
    requiresKey: true,
    defaultModels: [
      'claude-sonnet-4-5-20250929',
      'claude-3-5-haiku-20241022',
      'claude-opus-4-1-20250805'
    ],
    imageModels: [],
    videoModels: [],
    ttsModels: [],
    sttModel: 'whisper-1',
    extraHeaders: {}
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    shortName: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    protocol: 'openai',
    requiresKey: true,
    defaultModels: ['deepseek-chat', 'deepseek-reasoner'],
    imageModels: [],
    videoModels: [],
    ttsModels: [],
    sttModel: 'whisper-1',
    extraHeaders: {}
  },
  {
    id: 'groq',
    name: 'Groq',
    shortName: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    protocol: 'openai',
    requiresKey: true,
    defaultModels: ['llama-3.3-70b-versatile', 'qwen-qwq-32b', 'mixtral-8x7b-32768'],
    imageModels: [],
    videoModels: [],
    ttsModels: [],
    sttModel: 'whisper-large-v3-turbo',
    extraHeaders: {}
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    shortName: 'Grok',
    baseUrl: 'https://api.x.ai/v1',
    protocol: 'openai',
    requiresKey: true,
    defaultModels: ['grok-3-mini', 'grok-3', 'grok-2-vision-1212'],
    imageModels: ['grok-2-image-1212'],
    videoModels: [],
    ttsModels: [],
    sttModel: 'whisper-1',
    extraHeaders: {}
  },
  {
    id: 'together',
    name: 'Together AI',
    shortName: 'Together',
    baseUrl: 'https://api.together.xyz/v1',
    protocol: 'openai',
    requiresKey: true,
    defaultModels: [
      'meta-llama/Llama-3.3-70B-Instruct-Turbo',
      'Qwen/Qwen2.5-72B-Instruct-Turbo'
    ],
    imageModels: ['black-forest-labs/FLUX.1-schnell', 'black-forest-labs/FLUX.1.1-pro'],
    videoModels: [],
    ttsModels: [],
    sttModel: 'whisper-1',
    extraHeaders: {}
  },
  {
    id: 'ollama',
    name: 'Ollama (Local)',
    shortName: 'Ollama',
    baseUrl: 'http://localhost:11434/v1',
    protocol: 'openai',
    requiresKey: false,
    defaultModels: ['qwen2.5:7b', 'llama3.2', 'gemma3:4b', 'deepseek-r1:8b'],
    imageModels: [],
    videoModels: [],
    ttsModels: [],
    sttModel: 'whisper-1',
    extraHeaders: {}
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (Local)',
    shortName: 'LM Studio',
    baseUrl: 'http://localhost:1234/v1',
    protocol: 'openai',
    requiresKey: false,
    defaultModels: ['local-model'],
    imageModels: [],
    videoModels: [],
    ttsModels: [],
    sttModel: 'whisper-1',
    extraHeaders: {}
  },
  {
    id: 'custom',
    name: 'Custom Base URL',
    shortName: 'Custom',
    baseUrl: '',
    protocol: 'openai',
    requiresKey: false,
    defaultModels: [],
    imageModels: [],
    videoModels: [],
    ttsModels: [],
    sttModel: 'whisper-1',
    extraHeaders: {}
  }
];

export const SYSTEM_PROMPT_PRESETS = [
  {
    id: 'general',
    labelFa: 'دستیار عمومی دقیق',
    labelEn: 'General Assistant',
    prompt: 'You are a clear, concise, and accurate assistant. Respond in the same language as the user.'
  },
  {
    id: 'engineer',
    labelFa: 'مهندس نرم‌افزار ارشد',
    labelEn: 'Senior Software Engineer',
    prompt: 'You are a pragmatic staff software engineer. Provide clean, production-grade code, call out edge cases and security pitfalls concisely, and avoid filler.'
  },
  {
    id: 'translator',
    labelFa: 'مترجم دقیق فارسی/انگلیسی',
    labelEn: 'Persian/English Translator',
    prompt: 'You are an expert technical translator between Persian and English. Produce natural, accurate translations, keep proper ZWNJ (نیم‌فاصله) in Persian, and preserve technical terms when helpful.'
  },
  {
    id: 'editor',
    labelFa: 'ویراستار حرفه‌ای فارسی',
    labelEn: 'Persian Copy Editor',
    prompt: 'تو یک ویراستار حرفه‌ای زبان فارسی هستی. متن کاربر را از نظر املا، نیم‌فاصله، نشانه‌گذاری، یکدستی ی/ک و روانی جمله اصلاح کن و در صورت نیاز خلاصه تغییرات را بگو.'
  },
  {
    id: 'sql',
    labelFa: 'تحلیلگر داده و SQL',
    labelEn: 'SQL & Data Analyst',
    prompt: 'You are a senior data engineer and SQL specialist. Write safe, indexed, readable SQL queries, explain query plans briefly, and highlight potential NULL or performance pitfalls.'
  }
];

export function getProviderPreset(id) {
  return PROVIDERS.find((p) => p.id === id) || PROVIDERS[PROVIDERS.length - 1];
}

export function normalizeBaseUrl(url) {
  if (!url) return '';
  let trimmed = String(url).trim();
  while (trimmed.endsWith('/')) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed;
}

export function isLocalUrl(url) {
  if (!url) return false;
  try {
    const u = new URL(url);
    return (
      u.hostname === 'localhost' ||
      u.hostname === '127.0.0.1' ||
      u.hostname === '0.0.0.0' ||
      u.hostname.endsWith('.local')
    );
  } catch {
    return false;
  }
}
