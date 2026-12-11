import Groq, { RateLimitError, toFile } from 'groq-sdk';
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

/** Groq Whisper (D4): the language is found by the model, as notes mix Hindi, Telugu and English. */
export function groqSpeechAdapter(apiKey: string): SpeechAdapter {
  const client = new Groq({ apiKey, maxRetries: 0 });
  return {
    async transcribe({ model, bytes, contentType, fileName, signal }) {
      try {
        const file = await toFile(bytes, fileName, { type: contentType });
        const reply = await client.audio.transcriptions.create({ model, file, response_format: 'json', temperature: 0 }, { signal });
        return { text: reply.text };
      } catch (err) {
        throw limited(err);
      }
    },
  };
}
