import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import type { ModelAdapter, ModelCall } from '../src/ai/model.js';
import type { ProviderName } from '../src/ai/providers.js';

// The models' replies, kept in the repository (D24), so the eval runs in CI with no key, no quota and the same
// result every time. A reply is found by a hash of everything that was sent: change a prompt, a schema, a test bill
// or the model, and its replies no longer fit, so the eval fails until the models are asked again.

const Recording = z.object({ input: z.string(), text: z.string(), tokens: z.number().nullable(), ms: z.number() });
const File = z.object({ provider: z.string(), model: z.string(), replies: z.record(z.string(), Recording) });

/** What was sent; the time limit is not part of it. */
export type Request = Omit<ModelCall, 'signal' | 'image'>;

const hashOf = ({ model, instructions, input, jsonSchema }: Request) =>
  createHash('sha256').update(JSON.stringify([model, instructions, input, jsonSchema])).digest('hex').slice(0, 16);

export class Recordings {
  private readonly file: z.infer<typeof File>;
  private readonly path: URL;
  private readonly used = new Set<string>();

  constructor(provider: ProviderName, model: string) {
    this.path = new URL(`./recordings/${provider}.json`, import.meta.url);
    this.file = existsSync(this.path) ? File.parse(JSON.parse(readFileSync(this.path, 'utf8'))) : { provider, model, replies: {} };
    this.file.model = model;
  }

  /** Answers from the file; `missing` is told of a request that has no reply yet, and that call fails. */
  adapter(missing: (request: Request) => void): ModelAdapter {
    return {
      call: async ({ model, instructions, input, jsonSchema }) => {
        const request = { model, instructions, input, jsonSchema };
        const hash = hashOf(request);
        const found = this.file.replies[hash];
        if (!found) {
          missing(request);
          throw new Error('no recorded reply');
        }
        this.used.add(hash);
        return { text: found.text, tokens: found.tokens };
      },
    };
  }

  save(request: Request, reply: { text: string; tokens: number | null; ms: number }): void {
    this.file.replies[hashOf(request)] = { input: request.input, ...reply };
    this.write();
  }

  /** Drops replies no test bill asks for any more. */
  prune(): void {
    for (const hash of Object.keys(this.file.replies)) if (!this.used.has(hash)) delete this.file.replies[hash];
    this.write();
  }

  private write(): void {
    writeFileSync(this.path, `${JSON.stringify(this.file, null, 2)}\n`);
  }
}
