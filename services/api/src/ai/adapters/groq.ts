import Groq, { RateLimitError, toFile } from 'groq-sdk';
import { z } from 'zod';
import { imageDataUrl, ProviderLimited, retryAfterMs, type ModelAdapter, type SpeechAdapter } from '../model.js';

const limited = (err: unknown): unknown =>
  err instanceof RateLimitError ? new ProviderLimited(retryAfterMs(err.headers.get('retry-after'))) : err;

/** Groq (D3): JSON mode; the schema is in the instructions and our zod check decides. */
export function groqAdapter(apiKey: string): ModelAdapter {
  const client = new Groq({ apiKey, maxRetries: 0 });
  return {
    async call({ model, instructions, input, image, signal }) {
      try {
        const reply = await client.chat.completions.create(
          {
            model,
            messages: [
              { role: 'system', content: instructions },
              image
                ? {
                    role: 'user',
                    content: [
                      { type: 'text', text: input },
                      { type: 'image_url', image_url: { url: imageDataUrl(image) } },
                    ],
                  }
                : { role: 'user', content: input },
            ],
            response_format: { type: 'json_object' },
            temperature: 0,
          },
          { signal },
        );
        return { text: reply.choices[0]?.message.content ?? '', tokens: reply.usage?.total_tokens ?? null };
      } catch (err) {
        throw limited(err);
      }
    },
  };
}

/** What verbose_json adds to the text, which the SDK's type leaves out: the language found ("tamil", or "ta") and how sure each part is. */
const Heard = z.object({
  text: z.string(),
  language: z.string().nullish(),
  segments: z.array(z.object({ avg_logprob: z.number() })).nullish(),
});
const OURS = new Set(['english', 'hindi', 'telugu', 'en', 'hi', 'te']);
const SOUTH_INDIAN = new Set(['tamil', 'kannada', 'malayalam', 'ta', 'kn', 'ml']);
/** Whisper's own default for a transcript that should be tried again. */
const UNSURE_BELOW = -1;

/**
 * Groq Whisper (D4, D20) finds the language itself first, as an owner with the app in Telugu may also speak English,
 * which it spoils when told "Telugu". It is heard once more in a named language when the one found is not ours
 * (Telugu heard as Tamil, Hindi as Urdu) or when Whisper is unsure and the app is in Hindi or Telugu.
 */
export function groqSpeechAdapter(apiKey: string): SpeechAdapter {
  const client = new Groq({ apiKey, maxRetries: 0 });
  return {
    async transcribe({ model, bytes, contentType, fileName, language, signal }) {
      try {
        const file = await toFile(bytes, fileName, { type: contentType });
        const hear = async (as: 'hi' | 'te' | null) =>
          Heard.parse(
            await client.audio.transcriptions.create(
              { model, file, response_format: 'verbose_json', temperature: 0, ...(as ? { language: as } : {}) },
              { signal },
            ),
          );
        const first = await hear(null);
        const found = first.language?.toLowerCase();
        const wrong = found !== undefined && !OURS.has(found);
        const unsure = first.segments?.some((s) => s.avg_logprob < UNSURE_BELOW) ?? false;
        const spoken = language === 'hi' || language === 'te' ? language : null;
        if (wrong) return { text: (await hear(spoken ?? (SOUTH_INDIAN.has(found) ? 'te' : 'hi'))).text };
        if (unsure && spoken) return { text: (await hear(spoken)).text };
        return { text: first.text };
      } catch (err) {
        throw limited(err);
      }
    },
  };
}
