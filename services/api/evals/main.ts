// The agent eval (D24): drafts every test bill with our parser alone and with each AI provider, and compares the
// drafts with the expected ones, per language.
//   npm run eval:agents                    from the recorded replies, as CI does: no key, no network
// It fails when a bar below is missed or a model's reply is missing.
//   npm run eval:agents -- --ask groq      first asks the model for the replies that are missing (free quota, .env key)
import { ProviderLimited } from '../src/ai/model.js';
import { PROVIDER_NAMES, providersFromEnv, type Provider, type ProviderName } from '../src/ai/providers.js';
import { CALL_TIMEOUT_MS, failureReason } from '../src/ai/router.js';
import { loadEnv } from '../src/config/env.js';
import { BILLS, type Bill } from './bills.js';
import { runBill } from './pipeline.js';
import { Recordings, type Request } from './recordings.js';
import { scoreBill, type Score } from './score.js';

/**
 * The bars (D24), for each language on its own. "Silent" is a wrong field the owner is not told to check.
 * No model looks again at a bill our parser is sure of, so it has to be right.
 */
const BARS = {
  sure: { right: 0.98, silent: 0 },
  /** Every bill, as an owner gets it: our parser, then this provider for the rest. */
  withProvider: { right: 0.95, silent: 0.01 },
};

const print = (line = '') => process.stdout.write(`${line}\n`);
const LANGUAGES = ['en', 'hi', 'te'] as const;

const asked = process.argv.includes('--ask') ? (process.argv[process.argv.indexOf('--ask') + 1] ?? '').split(',') : [];
const toAsk = PROVIDER_NAMES.filter((name) => asked.includes(name));
if (asked.length !== toAsk.length) throw new Error(`--ask takes ${PROVIDER_NAMES.join(', ')}, separated by commas`);
if (toAsk.length > 0) process.loadEnvFile(new URL('../../../.env', import.meta.url));

// Every provider with its default model, so CI and every machine measure the same one; keys only to ask.
const providers = providersFromEnv(
  loadEnv({
    ...{ MONGODB_URI: 'unused', REDIS_URL: 'unused', FIREBASE_PROJECT_ID: 'unused' },
    GROQ_API_KEY: process.env['GROQ_API_KEY'] || 'unused',
    OPENROUTER_API_KEY: process.env['OPENROUTER_API_KEY'] || 'unused',
    GEMINI_API_KEY: process.env['GEMINI_API_KEY'] || 'unused',
  }),
);
const recordings = new Map(providers.map((p) => [p.name, new Recordings(p.name, p.model)]));
// Left-over names go to the first provider that does not use our data, as the router does (D21).
const matcher = providers.find((p) => !p.trainsOnData)!;

type Result = { bill: Bill; score: Score; sure: boolean; askedAi: boolean; flagged: boolean };
type Missing = { provider: Provider; request: Request };

async function draftAll(reader: Provider | null): Promise<{ results: Result[]; missing: Missing[] }> {
  const results: Result[] = [];
  const missing: Missing[] = [];
  for (const bill of BILLS) {
    let gap: Missing | null = null;
    const adapterFor = (provider: Provider) => recordings.get(provider.name)!.adapter((request) => (gap ??= { provider, request }));
    const { drafted, sure, askedAi } = await runBill(bill, reader && { read: reader, match: matcher, adapterFor });
    if (gap) missing.push(gap);
    const flagged = drafted.customerFlagged || drafted.totalFlagged || drafted.lines.some((l) => l.flagged);
    results.push({ bill, score: scoreBill(bill, drafted), sure, askedAi, flagged });
  }
  return { results, missing };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Longer than this and the free quota is used up for now; run again later for the rest. */
const LONGEST_WAIT_MS = 120_000;

/** Asks for one reply, within the provider's calls a minute; false when the provider will not answer now. */
async function ask({ provider, request }: Missing): Promise<boolean> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    await wait(60_000 / provider.perMinute);
    const timeout = AbortSignal.timeout(CALL_TIMEOUT_MS);
    const started = Date.now();
    try {
      const reply = await provider.adapter.call({ ...request, signal: timeout });
      recordings.get(provider.name)!.save(request, { ...reply, ms: Date.now() - started });
      return true;
    } catch (err) {
      const retryAfter = err instanceof ProviderLimited ? (err.retryAfterMs ?? 60_000) : 5_000;
      print(`  ${provider.name}: ${failureReason(err, timeout.aborted)} after ${Date.now() - started} ms, try ${attempt}`);
      if (retryAfter > LONGEST_WAIT_MS) return false;
      await wait(retryAfter);
    }
  }
  return false;
}

/** A reply can lead to another question (a retry, or matching names), so ask until nothing is missing. */
async function askMissing(reader: Provider): Promise<void> {
  const refused = new Set<ProviderName>();
  for (;;) {
    const open = (await draftAll(reader)).missing.filter((m) => !refused.has(m.provider.name));
    if (open.length === 0) return;
    print(`Asking for ${open.length} replies to read with ${reader.name}`);
    for (const missing of open) {
      if (!refused.has(missing.provider.name) && !(await ask(missing))) refused.add(missing.provider.name);
    }
  }
}

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const silentOf = (results: Result[]) => sum(results.map((r) => r.score.wrong.filter((w) => !w.highlighted).length));
const accuracyOf = (results: Result[]) => sum(results.map((r) => r.score.right)) / sum(results.map((r) => r.score.fields));

function row(label: string, results: Result[]): void {
  const cells = [...LANGUAGES.map((l) => results.filter((r) => r.bill.language === l)), results].map((group) =>
    (group.length === 0 ? '-' : `${(accuracyOf(group) * 100).toFixed(1)}% (${group.length})`).padStart(13),
  );
  const clean = results.filter((r) => r.score.wrong.length === 0 && !r.flagged).length;
  print(`${label.padEnd(34)}${cells.join('')}${String(silentOf(results)).padStart(9)}${`${clean}/${results.length}`.padStart(9)}`);
}

function listWrong(results: Result[]): void {
  for (const { bill, score } of results) {
    for (const w of score.wrong) {
      print(`  ${bill.id} ${w.highlighted ? '' : 'NOT HIGHLIGHTED '}${w.field}: expected ${w.expected}, got ${w.got}   "${bill.text}"`);
    }
  }
}

/** What misses a bar, in words. */
function belowBar(label: string, results: Result[], bar: { right: number; silent: number }): string[] {
  return LANGUAGES.flatMap((language) => {
    const group = results.filter((r) => r.bill.language === language);
    const right = accuracyOf(group);
    const silent = silentOf(group) / sum(group.map((r) => r.score.fields));
    const percent = (share: number) => `${(share * 100).toFixed(1)}%`;
    return [
      ...(right < bar.right ? [`${label}, ${language}: ${percent(right)} of fields right, below ${percent(bar.right)}`] : []),
      ...(silent > bar.silent ? [`${label}, ${language}: ${percent(silent)} of fields silently wrong, above ${percent(bar.silent)}`] : []),
    ];
  });
}

for (const provider of providers.filter((p) => toAsk.includes(p.name))) await askMissing(provider);

const parser = (await draftAll(null)).results;
const read = new Map<ProviderName, { results: Result[]; missing: Missing[] }>();
for (const provider of providers) read.set(provider.name, await draftAll(provider));

print('\nFields right, by language (bills)');
print(`${''.padEnd(34)}${[...LANGUAGES, 'all'].map((l) => l.padStart(13)).join('')}${'silent'.padStart(9)}${'clean'.padStart(9)}`);
row('our parser, every bill', parser);
row('our parser, bills it is sure of', parser.filter((r) => r.sure));
for (const [name, { results }] of read) {
  row(`${name}, bills it read`, results.filter((r) => r.askedAi));
  row(`every bill, parser then ${name}`, results);
}
print('silent: wrong fields the owner is not told to check. clean: bills all right with nothing to check.');

print('\nWrong in bills our parser is sure of:');
listWrong(parser.filter((r) => r.sure));
for (const [name, { results, missing }] of read) {
  print(`\nWrong in bills ${name} read${missing.length > 0 ? ` (${missing.length} bills have no reply yet)` : ''}:`);
  listWrong(results.filter((r) => r.askedAi));
}

if (toAsk.length > 0) for (const recording of recordings.values()) recording.prune();

const problems = [
  ...belowBar('our parser, bills it is sure of', parser.filter((r) => r.sure), BARS.sure),
  ...[...read].flatMap(([name, { results, missing }]) =>
    missing.length > 0
      ? [`${name}: ${missing.length} bills have no recorded reply; run: npm run eval:agents -- --ask ${name}`]
      : belowBar(`every bill, parser then ${name}`, results, BARS.withProvider),
  ),
];
print(problems.length === 0 ? '\nAll bars met.' : `\nFAILED\n${problems.map((p) => `  ${p}`).join('\n')}`);
process.exitCode = problems.length === 0 ? 0 : 1;
