import { ApiError, GoogleGenAI } from '@google/genai';
import { ProviderLimited, type ModelAdapter } from '../model.js';

/**
 * Gemini free tier (D3): its terms let Google use what is sent, so the router sends it masked text only and tries it
 * last. JSON output checked against our schema.
 */
export function geminiAdapter(apiKey: string): ModelAdapter {
  // v1beta: the "-latest" model names and responseJsonSchema are not on v1, the SDK's default (404 on 2026-12-12).
  const client = new GoogleGenAI({ apiKey, apiVersion: 'v1beta', httpOptions: { retryOptions: { attempts: 1 } } });
  return {
    async call({ model, instructions, input, jsonSchema, signal }) {
      try {
        const reply = await client.models.generateContent({
          model,
          contents: input,
          config: {
            systemInstruction: instructions,
            responseMimeType: 'application/json',
            responseJsonSchema: jsonSchema,
            temperature: 0,
            abortSignal: signal,
          },
        });
        return { text: reply.text ?? '', tokens: reply.usageMetadata?.totalTokenCount ?? null };
      } catch (err) {
        if (err instanceof ApiError && err.status === 429) throw new ProviderLimited(null);
        throw err;
      }
    },
  };
}
