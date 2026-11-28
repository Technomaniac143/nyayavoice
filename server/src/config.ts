import { randomBytes } from 'node:crypto';
import path from 'node:path';

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 8787),
  dataDir: path.resolve(env.DATA_DIR ?? path.join(import.meta.dirname, '..', 'data')),
  tokenSecret: env.TOKEN_SECRET ?? randomBytes(32).toString('hex'),

  sarvamKey: env.SARVAM_API_KEY ?? '',
  sarvamSttModel: env.SARVAM_STT_MODEL ?? 'saaras:v4',
  // mayura:v1 tested more faithful than sarvam-translate:v1 (which added events not spoken).
  sarvamTranslateModel: env.SARVAM_TRANSLATE_MODEL ?? 'mayura:v1',
  sarvamTtsModel: env.SARVAM_TTS_MODEL ?? 'bulbul:v4-flash',
  sarvamTtsSpeaker: env.SARVAM_TTS_SPEAKER ?? '',

  llmProvider: (env.LLM_PROVIDER ?? 'gemini') as 'gemini' | 'openai' | 'anthropic',
  geminiKey: env.GEMINI_API_KEY ?? '',
  geminiModel: env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
  /** Minimum gap between Gemini calls, to stay inside free-tier rate limits. */
  geminiMinGapMs: Number(env.GEMINI_MIN_GAP_MS ?? 4000),
  openaiKey: env.OPENAI_API_KEY ?? '',
  openaiModel: env.OPENAI_MODEL ?? 'gpt-5-mini',
  anthropicKey: env.ANTHROPIC_API_KEY ?? '',
  anthropicModel: env.ANTHROPIC_MODEL ?? 'claude-haiku-5-5',

  corsOrigin: env.CORS_ORIGIN ?? 'http://localhost:5173',
};

export function llmKeyConfigured(): boolean {
  if (config.llmProvider === 'gemini') return !!config.geminiKey;
  if (config.llmProvider === 'openai') return !!config.openaiKey;
  return !!config.anthropicKey;
}

/** Demo Mode: on by default when no LLM key is set. Can be toggled at runtime by an officer. */
const demoEnv = (env.DEMO_MODE ?? 'auto').toLowerCase();
export const runtime = {
  demoMode: demoEnv === 'auto' ? !llmKeyConfigured() : demoEnv === 'true',
};

export function speechProviderName(): 'demo' | 'sarvam' | 'browser' {
  if (runtime.demoMode) return 'demo';
  return config.sarvamKey ? 'sarvam' : 'browser';
}

export function llmProviderName(): string {
  return runtime.demoMode ? 'demo' : config.llmProvider;
}
