import type { z } from 'zod';
import { mask, type MaskOptions } from './mask.js';
import { ProviderLimited, type CallImage } from './model.js';
import type { Provider, ProviderName } from './providers.js';
import { DEFAULT_COOL_DOWN_MS, type ProviderQuota } from './quota.js';

// The AI router (requirements section 7, D19): every model call goes through it. It tries the providers in order,
// skips one that is out of quota or cooling down, masks the text for a provider that may use our data, and checks
// every reply against our schema; a limit, an error, a time-out or a bad reply moves it to the next provider.

export type RouteCall = {
  instructions: string;
  /** The owner's note; masked here as each provider needs. */
  input: string;
  jsonSchema: Record<string, unknown>;
  mask: Omit<MaskOptions, 'names'>;
  /** A photo of the bill (D20): only providers that do not use our data and have a vision model get it. */
  image?: CallImage;
  /**
   * Only providers that do not use our data (D21): for a task that must see customer names, such as matching them
   * to the business's lists, where masking would hide what is asked.
   */
  privateOnly?: boolean;
  /** The step's own deadline; when it fires the whole route stops. */
  signal: AbortSignal;
};

/** A provider call that did not give a good reply, for the agentRuns record. */
export type FailedCall = { provider: ProviderName; model: string; durationMs: number; error: string };

/** Every provider that is not off is out of quota or cooling down; the earliest time one is free again. */
export type Busy = { kind: 'busy'; until: number };
export type Failed = { kind: 'failed'; error: string };

export type RouteResult<T> =
  | { kind: 'ok'; output: T; provider: ProviderName; model: string; tokens: number | null }
  | Busy
  | Failed;

export interface AiRouter {
  /** False when no provider has a key. */
  readonly available: boolean;
  /** Whether any provider may read a photo: one that does not use our data, with a vision model (D20). */
  readonly readsPhotos: boolean;
  /** Whether any provider does not use our data, for privateOnly calls (D21). */
  readonly hasPrivate: boolean;
  route<T>(schema: z.ZodType<T>, call: RouteCall, onFailedCall: (call: FailedCall) => Promise<void>): Promise<RouteResult<T>>;
}

/** One provider's call may not use the whole step's time, so the next one still gets a turn. */
export const CALL_TIMEOUT_MS = 20_000;

/** A short reason with no content in it: providers' messages can quote what was sent. */
export function failureReason(err: unknown, timedOut: boolean): string {
  if (timedOut) return 'timed out';
  if (err instanceof ProviderLimited) return 'rate limited';
  if (err instanceof SyntaxError) return 'reply not valid: not JSON';
  if (typeof err === 'object' && err !== null) {
    if ('issues' in err && Array.isArray(err.issues)) {
      const paths = (err.issues as { path: unknown[] }[]).slice(0, 5).map((i) => i.path.join('.') || '(root)');
      return `reply not valid: ${paths.join(', ')}`;
    }
    const status = 'status' in err ? err.status : 'statusCode' in err ? err.statusCode : undefined;
    if (typeof status === 'number') return `HTTP ${status}`;
  }
  return 'call failed';
}

/** Puts the owner's words back into every string of a reply. */
function restoreAll(value: unknown, restore: (s: string) => string): unknown {
  if (typeof value === 'string') return restore(value);
  if (Array.isArray(value)) return value.map((v) => restoreAll(v, restore));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, restoreAll(v, restore)]));
  }
  return value;
}

/** One way to call one provider, with the counters it is limited by. */
export type Attempt = { provider: ProviderName; model: string; quota: { name: string; perMinute: number; perDay: number } };

export type FallbackOptions = { quota: ProviderQuota; clock: () => number; callTimeoutMs: number };

/**
 * The fallback every AI task shares (text, photos, speech): the first attempt that is not off, out of quota or
 * cooling down is called with its own time-out; a failure is recorded and the next one tried.
 */
export async function tryInOrder<A extends Attempt, T>(
  attempts: readonly A[],
  options: FallbackOptions,
  signal: AbortSignal,
  call: (attempt: A, signal: AbortSignal) => Promise<T>,
  onFailedCall: (call: FailedCall) => Promise<void>,
): Promise<{ kind: 'ok'; value: T; attempt: A } | Busy | Failed> {
  const { quota, clock } = options;
  let until = Infinity;
  let lastError = 'no provider';
  for (const attempt of attempts) {
    const now = clock();
    const wait = await quota.waitMs(attempt.quota, now);
    if (wait === 'off') continue;
    if (wait > 0) {
      until = Math.min(until, now + wait);
      continue;
    }
    // The step's time is up: no further provider is counted or called.
    signal.throwIfAborted();
    await quota.take(attempt.quota.name, now);
    const timeout = AbortSignal.timeout(options.callTimeoutMs);
    const started = clock();
    try {
      const value = await call(attempt, AbortSignal.any([signal, timeout]));
      await quota.succeeded(attempt.quota.name);
      return { kind: 'ok', value, attempt };
    } catch (err) {
      // The step's time is up: stop here, the runner records it.
      if (signal.aborted) throw err;
      lastError = `${attempt.provider}: ${failureReason(err, timeout.aborted)}`;
      if (err instanceof ProviderLimited) {
        const ms = err.retryAfterMs ?? DEFAULT_COOL_DOWN_MS;
        await quota.coolDown(attempt.quota.name, ms);
        until = Math.min(until, clock() + ms);
      } else {
        await quota.failed(attempt.quota.name);
      }
      await onFailedCall({ provider: attempt.provider, model: attempt.model, durationMs: clock() - started, error: lastError });
    }
  }
  return until < Infinity ? { kind: 'busy', until } : { kind: 'failed', error: lastError };
}

export function createAiRouter(options: {
  providers: readonly Provider[];
  quota: ProviderQuota;
  clock?: () => number;
  callTimeoutMs?: number;
}): AiRouter {
  const { providers } = options;
  const fallback: FallbackOptions = {
    quota: options.quota,
    clock: options.clock ?? Date.now,
    callTimeoutMs: options.callTimeoutMs ?? CALL_TIMEOUT_MS,
  };
  // An image cannot be masked, so photos go only to providers that do not use our data (requirements section 7).
  const privateProviders = providers.filter((p) => !p.trainsOnData);
  const photoReaders = privateProviders.filter((p) => p.visionModel !== null);

  return {
    available: providers.length > 0,
    readsPhotos: photoReaders.length > 0,
    hasPrivate: privateProviders.length > 0,

    async route(schema, call, onFailedCall) {
      const pool = call.image ? photoReaders : call.privateOnly ? privateProviders : providers;
      const attempts = pool.map((p) => ({
        provider: p.name,
        model: call.image ? (p.visionModel ?? p.model) : p.model,
        quota: p,
        adapter: p.adapter,
        trainsOnData: p.trainsOnData,
      }));
      const result = await tryInOrder(
        attempts,
        fallback,
        call.signal,
        async (attempt, signal) => {
          const masked = mask(call.input, { ...call.mask, names: attempt.trainsOnData });
          const reply = await attempt.adapter.call({
            model: attempt.model,
            instructions: call.instructions,
            input: masked.text,
            jsonSchema: call.jsonSchema,
            ...(call.image ? { image: call.image } : {}),
            signal,
          });
          return { output: schema.parse(restoreAll(JSON.parse(reply.text), masked.restore)), tokens: reply.tokens };
        },
        onFailedCall,
      );
      if (result.kind !== 'ok') return result;
      const { output, tokens } = result.value;
      return { kind: 'ok', output, provider: result.attempt.provider, model: result.attempt.model, tokens };
    },
  };
}
