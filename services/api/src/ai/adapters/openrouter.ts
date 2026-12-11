import { OpenRouter } from '@openrouter/sdk';
import { OpenRouterError } from '@openrouter/sdk/models/errors';
import { imageDataUrl, ProviderLimited, retryAfterMs, type ModelAdapter } from '../model.js';

/**
 * OpenRouter free models (D3): dataCollection "deny" sends the request only to hosts that do not keep or train on it,
 * and fallbacks to paid hosts are off.
 */
export function openRouterAdapter(apiKey: string): ModelAdapter {
  const client = new OpenRouter({ apiKey, retryConfig: { strategy: 'none' } });
  return {
    async call({ model, instructions, input, image, signal }) {
      try {
        const reply = await client.chat.send(
          {
            chatRequest: {
              model,
              messages: [
                { role: 'system', content: instructions },
                image
                  ? {
                      role: 'user',
                      content: [
                        { type: 'text', text: input },
                        { type: 'image_url', imageUrl: { url: imageDataUrl(image) } },
                      ],
                    }
                  : { role: 'user', content: input },
              ],
              responseFormat: { type: 'json_object' },
              temperature: 0,
              provider: { dataCollection: 'deny', allowFallbacks: false },
              stream: false,
            },
          },
          { signal },
        );
        const content = reply.choices[0]?.message.content;
        return { text: typeof content === 'string' ? content : '', tokens: reply.usage?.totalTokens ?? null };
      } catch (err) {
        if (err instanceof OpenRouterError && err.statusCode === 429) {
          throw new ProviderLimited(retryAfterMs(err.headers.get('retry-after')));
        }
        throw err;
      }
    },
  };
}
