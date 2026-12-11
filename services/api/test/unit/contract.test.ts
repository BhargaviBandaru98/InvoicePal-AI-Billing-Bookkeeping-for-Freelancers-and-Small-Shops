// Keeps the server and packages/contract/openapi.yaml in step: every documented path must exist
// and answer with one of its documented status codes and required fields.
import { readFileSync } from 'node:fs';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { createApp } from '../../src/http/app.js';
import { fakeAccounts, memoryMasters, memoryInvoices } from '../fakes.js';

type Schema = { $ref?: string; required?: string[] };
type Operation = { responses: Record<string, { content?: { 'application/json'?: { schema: Schema } } }> };
type Contract = {
  paths: Record<string, { get?: Operation }>;
  components: { schemas: Record<string, Schema> };
};

const contract = parse(
  readFileSync(new URL('../../../../packages/contract/openapi.yaml', import.meta.url), 'utf8'),
) as Contract;

const resolve = (schema: Schema): Schema =>
  schema.$ref ? (contract.components.schemas[schema.$ref.split('/').at(-1) ?? ''] ?? {}) : schema;

const app = createApp({
  accounts: fakeAccounts(), masters: memoryMasters(), invoices: memoryInvoices(),
  logger: pino({ level: 'silent' }),
  version: 'test',
  checks: [{ name: 'mongo', check: async () => {} }],
});

describe('API matches openapi.yaml', () => {
  for (const [path, item] of Object.entries(contract.paths)) {
    if (!item.get) continue;
    const operation = item.get;
    it(`GET ${path}`, async () => {
      const res = await request(app).get(`/v1${path}`);
      const documented = operation.responses[String(res.status)];
      expect(documented, `status ${res.status} is not documented`).toBeDefined();
      const schema = documented?.content?.['application/json']?.schema;
      for (const field of schema ? (resolve(schema).required ?? []) : []) {
        expect(res.body).toHaveProperty(field);
      }
    });
  }
});
