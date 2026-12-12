import type { Env } from '../config/env.js';
import { geminiAdapter } from './adapters/gemini.js';
import { groqAdapter } from './adapters/groq.js';
import { openRouterAdapter } from './adapters/openrouter.js';
import type { ModelAdapter } from './model.js';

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
  adapter: ModelAdapter;
};

/**
 * The free tiers as read in December 2026 (D19), set at the low end where reports differ: Groq is reported at 30 a
 * minute and 1,000 a day per model, with a cut to 100 a day announced; OpenRouter's free models at 20 a minute and 50
 * a day; Gemini's free Flash at 5 a minute and 20 a day. Cloudflare Workers AI (D3) has no adapter until it has a key.
 */
const DEFAULTS: Record<ProviderName, Omit<Provider, 'name' | 'adapter'>> = {
  groq: { model: 'openai/gpt-oss-120b', perMinute: 30, perDay: 100, trainsOnData: false },
  openrouter: { model: 'openai/gpt-oss-120b:free', perMinute: 20, perDay: 50, trainsOnData: false },
  gemini: { model: 'gemini-flash-latest', perMinute: 5, perDay: 20, trainsOnData: true },
};

/** Providers with a key, in the order D3 tries them; none when no key is set. */
export function providersFromEnv(env: Env): Provider[] {
  const make = (name: ProviderName, key: string | undefined, model: string | undefined, adapter: (key: string) => ModelAdapter) =>
    key ? [{ name, ...DEFAULTS[name], model: model ?? DEFAULTS[name].model, adapter: adapter(key) }] : [];
  return [
    ...make('groq', env.GROQ_API_KEY, env.GROQ_MODEL, groqAdapter),
    ...make('openrouter', env.OPENROUTER_API_KEY, env.OPENROUTER_MODEL, openRouterAdapter),
    ...make('gemini', env.GEMINI_API_KEY, env.GEMINI_MODEL, geminiAdapter),
  ];
}
