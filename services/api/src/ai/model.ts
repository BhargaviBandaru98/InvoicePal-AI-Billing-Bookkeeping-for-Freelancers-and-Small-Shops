// What the AI router (D19) needs from each provider: one call that asks for JSON and returns the reply text. Each
// provider is one small adapter file using that provider's official SDK; the router does fallback, quotas and
// checking, so the adapters turn the SDKs' own retries off.

/** A photo of a bill, sent inline (D20). */
export type CallImage = { bytes: Uint8Array; contentType: string };

/** The photo as a data: URL, the way OpenAI-style chat APIs take an inline image. */
export const imageDataUrl = (image: CallImage) => `data:${image.contentType};base64,${Buffer.from(image.bytes).toString('base64')}`;

export type ModelCall = {
  model: string;
  /** The system instructions, including the JSON Schema the reply must match. */
  instructions: string;
  /** The user message: the owner's note, masked where the provider needs it. */
  input: string;
  /** JSON Schema of the reply, for providers that accept one. */
  jsonSchema: Record<string, unknown>;
  /** Only to providers that do not use our data and have a vision model; the router sees to it. */
  image?: CallImage;
  signal: AbortSignal;
};

export type ModelReply = { text: string; tokens: number | null };

export interface ModelAdapter {
  call(call: ModelCall): Promise<ModelReply>;
}

/** Speech-to-text (D4): one voice note in, its words out. */
export type SpeechCall = {
  model: string;
  bytes: Uint8Array;
  contentType: string;
  fileName: string;
  /** What the app is shown in; null when not known (an older app). */
  language: 'en' | 'hi' | 'te' | null;
  signal: AbortSignal;
};

export interface SpeechAdapter {
  transcribe(call: SpeechCall): Promise<{ text: string }>;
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
