import type { z } from 'zod';
import { mask, type MaskOptions } from './mask.js';
import { ProviderLimited } from './model.js';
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
  /** The step's own deadline; when it fires the whole route stops. */
  signal: AbortSignal;
};

/** A provider call that did not give a good reply, for the agentRuns record. */
export type FailedCall = { provider: ProviderName; model: string; durationMs: number; error: string };

export type RouteResult<T> =
  | { kind: 'ok'; output: T; provider: ProviderName; model: string; tokens: number | null }
  /** Every provider that is not off is out of quota or cooling down; the earliest time one is free again. */
  | { kind: 'busy'; until: number }
  | { kind: 'failed'; error: string };

export interface AiRouter {
  /** False when no provider has a key. */
  readonly available: boolean;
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

export function createAiRouter(options: {
  providers: readonly Provider[];
  quota: ProviderQuota;
  clock?: () => number;
  callTimeoutMs?: number;
}): AiRouter {
  const { providers, quota } = options;
  const clock = options.clock ?? Date.now;
  const callTimeoutMs = options.callTimeoutMs ?? CALL_TIMEOUT_MS;

  return {
    available: providers.length > 0,

    async route(schema, call, onFailedCall) {
      let until = Infinity;
      let lastError = 'no provider';
      for (const provider of providers) {
        const now = clock();
        const wait = await quota.waitMs(provider, now);
        if (wait === 'off') continue;
        if (wait > 0) {
          until = Math.min(until, now + wait);
          continue;
        }
        // The step's time is up: no further provider is counted or called.
        call.signal.throwIfAborted();
        await quota.take(provider.name, now);
        const masked = mask(call.input, { ...call.mask, names: provider.trainsOnData });
        const timeout = AbortSignal.timeout(callTimeoutMs);
        const started = clock();
        try {
          const reply = await provider.adapter.call({
            model: provider.model,
            instructions: call.instructions,
            input: masked.text,
            jsonSchema: call.jsonSchema,
            signal: AbortSignal.any([call.signal, timeout]),
          });
          const output = schema.parse(restoreAll(JSON.parse(reply.text), masked.restore));
          await quota.succeeded(provider.name);
          return { kind: 'ok', output, provider: provider.name, model: provider.model, tokens: reply.tokens };
        } catch (err) {
          // The step's time is up: stop here, the runner records it.
          if (call.signal.aborted) throw err;
          lastError = `${provider.name}: ${failureReason(err, timeout.aborted)}`;
          if (err instanceof ProviderLimited) {
            const ms = err.retryAfterMs ?? DEFAULT_COOL_DOWN_MS;
            await quota.coolDown(provider.name, ms);
            until = Math.min(until, clock() + ms);
          } else {
            await quota.failed(provider.name);
          }
          await onFailedCall({ provider: provider.name, model: provider.model, durationMs: clock() - started, error: lastError });
        }
      }
      return until < Infinity ? { kind: 'busy', until } : { kind: 'failed', error: lastError };
    },
  };
}
