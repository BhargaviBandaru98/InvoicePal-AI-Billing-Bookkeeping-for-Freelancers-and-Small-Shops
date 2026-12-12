// What the AI router (D19) needs from each provider: one call that asks for JSON and returns the reply text. Each
// provider is one small adapter file using that provider's official SDK; the router does fallback, quotas and
// checking, so the adapters turn the SDKs' own retries off.

export type ModelCall = {
  model: string;
  /** The system instructions, including the JSON Schema the reply must match. */
  instructions: string;
  /** The user message: the owner's note, masked where the provider needs it. */
  input: string;
  /** JSON Schema of the reply, for providers that accept one. */
  jsonSchema: Record<string, unknown>;
  signal: AbortSignal;
};

export type ModelReply = { text: string; tokens: number | null };

export interface ModelAdapter {
  call(call: ModelCall): Promise<ModelReply>;
}

/** The provider said "too many requests" (HTTP 429); retryAfterMs from its Retry-After header when it sent one. */
export class ProviderLimited extends Error {
  constructor(readonly retryAfterMs: number | null) {
    super('rate limited');
  }
}

/** Seconds in a Retry-After header, as milliseconds; null when absent or a date we do not need to read. */
export function retryAfterMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds * 1000) : null;
}
