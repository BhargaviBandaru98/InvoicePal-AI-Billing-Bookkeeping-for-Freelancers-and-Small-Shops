import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { groqSpeechAdapter } from '../../src/ai/adapters/groq.js';
import { mask } from '../../src/ai/mask.js';
import { ProviderLimited, retryAfterMs, type ModelCall } from '../../src/ai/model.js';
import type { Provider, ProviderName } from '../../src/ai/providers.js';
import { createAiRouter, type FailedCall, type RouteCall } from '../../src/ai/router.js';
import { memoryProviderQuota } from '../fakes.js';

const names = { customerNames: ['Ravi Kumar', 'Lakshmi Stores', 'Rice Traders'], itemNames: ['Sona Masoori Rice', 'Toor Dal'] };

describe('masking (D19)', () => {
  it('always hides phone numbers, in Latin or Indian digits', () => {
    const m = mask('Ravi 98765 43210 ko 2 kg rice, call +91-9876543210 or ९८७६५४३२१०', { ...names, names: false });
    expect(m.text).toBe('Ravi [P1] ko 2 kg rice, call [P2] or [P3]');
    expect(m.restore('[P2]')).toBe('+91-9876543210');
  });

  it('hides customer names and GSTINs for a provider that may use our data, and puts them back', () => {
    const m = mask('Ravi Kumar ko 2 kg rice 120, GSTIN 36AABCU9603R1ZM', { ...names, names: true });
    expect(m.text).toBe('[C1] ko 2 kg rice 120, GSTIN [G1]');
    expect(m.restore('{"party":"[C1]","notes":"[G1] [C9]"}')).toBe('{"party":"Ravi Kumar","notes":"36AABCU9603R1ZM [C9]"}');
  });

  it('finds a name with a case ending or in another script, but never an item word', () => {
    const m = mask('రవికి 3 కిలో rice; Raviko 1 toor dal; Lakshmi ki 2 rice', { ...names, names: true });
    // "rice" is part of the customer "Rice Traders" but also an item, so it stays.
    expect(m.text).toBe('[C1] 3 కిలో rice; [C2] 1 toor dal; [C3] ki 2 rice');
    expect(m.restore('[C1]')).toBe('రవికి');
  });

  it('reads a Retry-After header in seconds', () => {
    expect(retryAfterMs('7')).toBe(7_000);
    expect(retryAfterMs('0.5')).toBe(500);
    expect(retryAfterMs(null)).toBeNull();
    expect(retryAfterMs('Wed, 21 Oct 2026 07:28:00 GMT')).toBeNull();
  });
});

const Reply = z.object({ name: z.string(), quantity: z.number() });
type Seen = { provider: ProviderName; input: string };

function provider(name: ProviderName, reply: (call: ModelCall) => Promise<string>, over: Partial<Provider> = {}): Provider {
  return {
    name,
    model: `${name}-model`,
    perMinute: 30,
    perDay: 100,
    trainsOnData: false,
    visionModel: null,
    adapter: { call: async (call) => ({ text: await reply(call), tokens: 42 }) },
    ...over,
  };
}

const routeCall = (signal = new AbortController().signal): RouteCall => ({
  instructions: 'read it',
  input: 'Ravi Kumar ko 2 kg rice, 9876543210',
  jsonSchema: {},
  mask: names,
  signal,
});

function setup(providers: Provider[]) {
  const quota = memoryProviderQuota();
  let now = Date.parse('2026-12-12T10:00:00Z');
  const router = createAiRouter({ providers, quota, clock: () => now });
  const failed: FailedCall[] = [];
  const route = () => router.route(Reply, routeCall(), async (call) => void failed.push(call));
  return { router, quota, failed, route, tick: (ms: number) => (now += ms) };
}

describe('the AI router (D19)', () => {
  it('has nothing to offer without a provider', async () => {
    expect(setup([]).router.available).toBe(false);
    expect(await setup([]).route()).toEqual({ kind: 'failed', error: 'no provider' });
  });

  it('asks the first provider and checks its reply against the schema', async () => {
    const seen: Seen[] = [];
    const groq = provider('groq', async (c) => (seen.push({ provider: 'groq', input: c.input }), '{"name":"rice","quantity":2}'));
    const { route, quota } = setup([groq, provider('gemini', async () => '{}')]);
    expect(await route()).toEqual({ kind: 'ok', output: { name: 'rice', quantity: 2 }, provider: 'groq', model: 'groq-model', tokens: 42 });
    // No phone number ever reaches a model; names do, for a provider that does not use our data.
    expect(seen).toEqual([{ provider: 'groq', input: 'Ravi Kumar ko 2 kg rice, [P1]' }]);
    expect(quota.calls.get('groq')).toBe(1);
    expect(quota.calls.get('gemini')).toBeUndefined();
  });

  it('moves on after a bad reply, an error or a 429, recording each failed call', async () => {
    const seen: Seen[] = [];
    const providers = [
      provider('groq', async () => '{"name":"rice"}'),
      provider('openrouter', async () => Promise.reject(new ProviderLimited(30_000))),
      provider('gemini', async (c) => (seen.push({ provider: 'gemini', input: c.input }), '{"name":"[C1] rice","quantity":2}'), {
        trainsOnData: true,
      }),
    ];
    const { route, quota, failed } = setup(providers);
    expect(await route()).toMatchObject({ kind: 'ok', provider: 'gemini', output: { name: 'Ravi Kumar rice', quantity: 2 } });
    // Gemini may use what we send: the customer's name is hidden from it and put back in the reply.
    expect(seen[0]!.input).toBe('[C1] ko 2 kg rice, [P1]');
    expect(failed.map((f) => f.error)).toEqual(['groq: reply not valid: quantity', 'openrouter: rate limited']);
    expect(quota.coolUntil.get('openrouter')).toBe(Date.parse('2026-12-12T10:00:30Z'));
  });

  it('says busy, with the earliest time, when every provider is out of quota', async () => {
    const providers = [
      provider('groq', async () => Promise.reject(new ProviderLimited(90_000))),
      provider('openrouter', async () => Promise.reject(new ProviderLimited(null))),
    ];
    const { route, tick } = setup(providers);
    expect(await route()).toEqual({ kind: 'busy', until: Date.parse('2026-12-12T10:01:00Z') });
    tick(10_000);
    // Both are still cooling down, so neither is called.
    expect(await route()).toEqual({ kind: 'busy', until: Date.parse('2026-12-12T10:01:00Z') });
  });

  it('switches a failing provider off without making anyone wait for it', async () => {
    const { route, failed } = setup([provider('groq', async () => Promise.reject(Object.assign(new Error('x'), { status: 401 })))]);
    for (let i = 0; i < 3; i++) expect(await route()).toEqual({ kind: 'failed', error: 'groq: HTTP 401' });
    expect(await route()).toEqual({ kind: 'failed', error: 'no provider' });
    expect(failed).toHaveLength(3);
  });

  it('gives a slow provider its own time-out and moves on', async () => {
    const slow = provider('groq', (c) => new Promise((_, reject) => c.signal.addEventListener('abort', () => reject(new Error('aborted')))));
    const quota = memoryProviderQuota();
    const router = createAiRouter({ providers: [slow, provider('openrouter', async () => '{"name":"rice","quantity":1}')], quota, callTimeoutMs: 20 });
    const failed: FailedCall[] = [];
    expect(await router.route(Reply, routeCall(), async (c) => void failed.push(c))).toMatchObject({ kind: 'ok', provider: 'openrouter' });
    expect(failed.map((f) => f.error)).toEqual(['groq: timed out']);
  });

  it('stops at once when the step itself runs out of time', async () => {
    const controller = new AbortController();
    const hanging = provider('groq', (c) => new Promise((_, reject) => c.signal.addEventListener('abort', () => reject(new Error('aborted')))));
    const router = createAiRouter({ providers: [hanging, provider('openrouter', async () => '{}')], quota: memoryProviderQuota() });
    const routed = router.route(Reply, routeCall(controller.signal), async () => {});
    controller.abort(new Error('step timed out'));
    await expect(routed).rejects.toThrow('step timed out');
  });
});

describe('Groq Whisper and the language of a note (D20)', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Whisper answering with each language in turn; keeps the language each request named. */
  async function hear(language: 'en' | 'hi' | 'te' | null, found: string[], avg_logprob = -0.2) {
    const asked: (string | null)[] = [];
    vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
      const named = (init.body as FormData).get('language');
      asked.push(typeof named === 'string' ? named : null);
      return Response.json({ text: `heard ${asked.length}`, language: found[asked.length - 1], segments: [{ avg_logprob }] });
    });
    const call = { model: 'whisper-test', bytes: new Uint8Array([1]), contentType: 'audio/wav', fileName: 'a.wav' };
    const { text } = await groqSpeechAdapter('test').transcribe({ ...call, language, signal: new AbortController().signal });
    return { asked, text };
  }

  it('lets an owner speak any of the three, whatever the app is in', async () => {
    for (const language of ['en', 'te', null] as const) {
      for (const found of ['English', 'Hindi', 'Telugu']) {
        expect(await hear(language, [found])).toEqual({ asked: [null], text: 'heard 1' });
      }
    }
  });

  it('hears a note again when the language found is not one of ours', async () => {
    expect(await hear('te', ['Tamil', 'Telugu'])).toEqual({ asked: [null, 'te'], text: 'heard 2' });
    expect(await hear('hi', ['Tamil', 'Hindi'])).toEqual({ asked: [null, 'hi'], text: 'heard 2' });
    expect((await hear(null, ['Tamil', 'Telugu'])).asked).toEqual([null, 'te']);
    expect((await hear('en', ['Urdu', 'Hindi'])).asked).toEqual([null, 'hi']);
  });

  it('hears an unsure note again only when the app says what may be spoken', async () => {
    expect((await hear('te', ['English', 'Telugu'], -1.4)).asked).toEqual([null, 'te']);
    expect((await hear('en', ['English'], -1.4)).asked).toEqual([null]);
  });
});
