import Groq, { RateLimitError } from 'groq-sdk';
import { ProviderLimited, retryAfterMs, type ModelAdapter } from '../model.js';

/** Groq (D3): JSON mode; the schema is in the instructions and our zod check decides. */
export function groqAdapter(apiKey: string): ModelAdapter {
  const client = new Groq({ apiKey, maxRetries: 0 });
  return {
    async call({ model, instructions, input, signal }) {
      try {
        const reply = await client.chat.completions.create(
          {
            model,
            messages: [
              { role: 'system', content: instructions },
              { role: 'user', content: input },
            ],
            response_format: { type: 'json_object' },
            temperature: 0,
          },
          { signal },
        );
        return { text: reply.choices[0]?.message.content ?? '', tokens: reply.usage?.total_tokens ?? null };
      } catch (err) {
        if (err instanceof RateLimitError) throw new ProviderLimited(retryAfterMs(err.headers.get('retry-after')));
        throw err;
      }
    },
  };
}
