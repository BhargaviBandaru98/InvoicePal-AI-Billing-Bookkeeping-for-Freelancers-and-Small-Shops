import type { SpeechCall } from './model.js';
import type { SpeechProvider } from './providers.js';
import type { ProviderQuota } from './quota.js';
import { tryInOrder, type Busy, type Failed, type FailedCall } from './router.js';

// Speech-to-text (D4, D20) with the same fallback, quotas and records as the AI router. Audio cannot be masked, so
// only providers that do not use our data are listed.

export type SpeechResult = { kind: 'ok'; text: string; provider: string; model: string } | Busy | Failed;

export interface SpeechRouter {
  readonly available: boolean;
  transcribe(
    note: Omit<SpeechCall, 'model' | 'signal'>,
    signal: AbortSignal,
    onFailedCall: (call: FailedCall) => Promise<void>,
  ): Promise<SpeechResult>;
}

/** A two-minute note takes Whisper a few seconds; this leaves room for a slow day. */
export const SPEECH_CALL_TIMEOUT_MS = 40_000;

export function createSpeechRouter(options: {
  providers: readonly SpeechProvider[];
  quota: ProviderQuota;
  clock?: () => number;
  callTimeoutMs?: number;
}): SpeechRouter {
  const attempts = options.providers.map((p) => ({
    provider: p.name,
    model: p.model,
    // Its own counters: speech limits are separate from the provider's chat limits.
    quota: { name: `${p.name}-speech`, perMinute: p.perMinute, perDay: p.perDay },
    adapter: p.adapter,
  }));
  const fallback = {
    quota: options.quota,
    clock: options.clock ?? Date.now,
    callTimeoutMs: options.callTimeoutMs ?? SPEECH_CALL_TIMEOUT_MS,
  };
  return {
    available: attempts.length > 0,
    async transcribe(note, signal, onFailedCall) {
      const result = await tryInOrder(
        attempts,
        fallback,
        signal,
        (attempt, callSignal) => attempt.adapter.transcribe({ model: attempt.model, ...note, signal: callSignal }),
        onFailedCall,
      );
      if (result.kind !== 'ok') return result;
      return { kind: 'ok', text: result.value.text.trim(), provider: result.attempt.provider, model: result.attempt.model };
    },
  };
}
