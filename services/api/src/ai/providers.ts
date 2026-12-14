import type { Env } from '../config/env.js';
import { geminiAdapter } from './adapters/gemini.js';
import { groqAdapter, groqSpeechAdapter } from './adapters/groq.js';
import { openRouterAdapter } from './adapters/openrouter.js';
import type { ModelAdapter, SpeechAdapter } from './model.js';

export const PROVIDER_NAMES = ['groq', 'openrouter', 'gemini'] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

/** One provider in the router's list (requirements section 7, D19). */
export type Provider = {
  name: ProviderName;
  model: string;
  /** Free-tier limits we stay under; providers change them often, so they are re-checked on each dashboard. */
  perMinute: number;
  perDay: number;
  /** Its free terms let it use what we send: masked text only, and always last. */
  trainsOnData: boolean;
  /** A model that reads photos (D20); null until one is set, as free vision models come and go. */
  visionModel: string | null;
  adapter: ModelAdapter;
};

/** A speech-to-text provider (D4); audio never goes to a provider that may use it. */
export type SpeechProvider = {
  name: ProviderName;
  model: string;
  perMinute: number;
  perDay: number;
  adapter: SpeechAdapter;
};

/**
 * The free tiers as read in December 2026 (D19), set at the low end where reports differ: Groq is reported at 30 a
 * minute and 1,000 a day per model, with a cut to 100 a day announced; OpenRouter's free models at 20 a minute and 50
 * a day; Gemini's free Flash at 5 a minute and 20 a day. Cloudflare Workers AI (D3) has no adapter until it has a key.
 */
const DEFAULTS: Record<ProviderName, Omit<Provider, 'name' | 'adapter' | 'visionModel'>> = {
  groq: { model: 'openai/gpt-oss-120b', perMinute: 30, perDay: 100, trainsOnData: false },
  // gpt-oss-120b stopped being free on OpenRouter (2026-12-12); this free model passed ai:check with dataCollection deny.
  openrouter: { model: 'meta/muse-ember-1.1:free', perMinute: 20, perDay: 50, trainsOnData: false },
  // Flash-Lite answered in under a second; Flash took 10 to 29 s on 2026-12-12, past the router's 20 s per call.
  gemini: { model: 'gemini-flash-lite-latest', perMinute: 5, perDay: 20, trainsOnData: true },
};

/** Providers with a key, in the order D3 tries them; none when no key is set. */
export function providersFromEnv(env: Env): Provider[] {
  const make = (
    name: ProviderName,
    key: string | undefined,
    model: string | undefined,
    visionModel: string | undefined,
    adapter: (key: string) => ModelAdapter,
  ): Provider[] =>
    key ? [{ name, ...DEFAULTS[name], model: model ?? DEFAULTS[name].model, visionModel: visionModel ?? null, adapter: adapter(key) }] : [];
  return [
    ...make('groq', env.GROQ_API_KEY, env.GROQ_MODEL, env.GROQ_VISION_MODEL, groqAdapter),
    ...make('openrouter', env.OPENROUTER_API_KEY, env.OPENROUTER_MODEL, env.OPENROUTER_VISION_MODEL, openRouterAdapter),
    // Gemini may use what it is sent, so it never gets a photo.
    ...make('gemini', env.GEMINI_API_KEY, env.GEMINI_MODEL, undefined, geminiAdapter),
  ];
}

/**
 * Speech-to-text (D4): Groq Whisper, reported at 20 a minute and 2,000 a day free. Cloudflare Workers AI Whisper
 * joins when it has a key.
 */
export function speechProvidersFromEnv(env: Env): SpeechProvider[] {
  return env.GROQ_API_KEY
    ? [
        {
          name: 'groq',
          model: env.GROQ_SPEECH_MODEL ?? 'whisper-large-v3-turbo',
          perMinute: 20,
          perDay: 2000,
          adapter: groqSpeechAdapter(env.GROQ_API_KEY),
        },
      ]
    : [];
}
