// Checks each AI provider that has a key in .env with one small made-up bill (D19): the key works, the model name
// exists and its reply passes our schema. Uses one request of each provider's free quota; prints no key.
// Usage: npm run ai:check
import { EXTRACTION_JSON_SCHEMA, extractInstructions } from '../src/agents/extractor/prompt.js';
import { Extraction } from '../src/agents/extraction.js';
import { providersFromEnv } from '../src/ai/providers.js';
import { failureReason } from '../src/ai/router.js';
import { loadEnv } from '../src/config/env.js';
import { createLogger } from '../src/logger.js';

const logger = createLogger('info', 'worker');
const providers = providersFromEnv(loadEnv());
if (providers.length === 0) {
  logger.error('no AI key in .env: set GROQ_API_KEY, OPENROUTER_API_KEY or GEMINI_API_KEY');
  process.exitCode = 1;
}

for (const provider of providers) {
  const timeout = AbortSignal.timeout(30_000);
  const started = Date.now();
  try {
    const reply = await provider.adapter.call({
      model: provider.model,
      instructions: extractInstructions('sale', null),
      input: 'Ravi ko do kilo chawal saath rupaye kilo, ek litre doodh 56',
      jsonSchema: EXTRACTION_JSON_SCHEMA,
      signal: timeout,
    });
    const extraction = Extraction.parse(JSON.parse(reply.text));
    const items = extraction.items.map((i) => `${i.quantity} ${i.unit ?? ''} ${i.name} @ ${i.rate ?? '?'}`.replace(/\s+/g, ' '));
    const ms = Date.now() - started;
    logger.info({ provider: provider.name, model: provider.model, ms, tokens: reply.tokens, party: extraction.party.name, items }, 'ok');
  } catch (err) {
    logger.error({ provider: provider.name, model: provider.model, reason: failureReason(err, timeout.aborted) }, 'FAILED');
    process.exitCode = 1;
  }
}
