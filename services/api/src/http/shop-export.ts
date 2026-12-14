import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Router, type Response } from 'express';
import type { BusinessRecord } from '../data/accounts.js';
import type { CaptureStore } from '../data/captures.js';
import type { ExpenseStore } from '../data/expenses.js';
import type { InvoiceStore } from '../data/invoices.js';
import type { LedgerStore } from '../data/ledger.js';
import type { MasterStore, Page } from '../data/masters.js';
import type { FileStore } from '../files/store.js';
import { zip, type ZipFile } from '../files/zip.js';
import { csv, type Cell } from '../render/csv.js';
import { isPrintable, renderInvoice } from '../render/invoice.js';
import {
  BILL_HEADINGS,
  billRow,
  customersCsv,
  expensesCsv,
  itemsCsv,
  ledgerCsv,
  LINE_HEADINGS,
  lineRows,
  shopCsv,
} from '../render/shop-export.js';
import { requireUser, type AccountDeps } from './accounts.js';
import { sendError } from './errors.js';
import { requireBusiness, type WithBusiness } from './masters.js';

export type ShopExportDeps = Pick<AccountDeps, 'verifier' | 'store' | 'rateLimit'> & {
  masters: MasterStore;
  invoices: InvoiceStore;
  ledger: LedgerStore;
  expenses: ExpenseStore;
  captures: CaptureStore;
  files: FileStore;
  now?: () => Date;
};

/** The whole shop is read each time. */
const EXPORT_LIMIT = 5;
const EXPORT_WINDOW_SECONDS = 60 * 60;
const PAGE = 200;

/** Every record of a paged list, once each: one added meanwhile moves the others to the next page. */
async function* all<T extends { id: string }>(read: (offset: number) => Promise<Page<T>>): AsyncGenerator<T> {
  const seen = new Set<string>();
  for (let offset: number | null = 0; offset !== null; ) {
    const page: Page<T> = await read(offset);
    for (const row of page.data) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      yield row;
    }
    offset = page.nextOffset;
  }
}

async function list<T>(rows: AsyncIterable<T>): Promise<T[]> {
  const result: T[] = [];
  for await (const row of rows) result.push(row);
  return result;
}

/** The files of the shop's own copy of its data (D36). */
async function* shopFiles(deps: ShopExportDeps, business: BusinessRecord): AsyncGenerator<ZipFile> {
  const { id } = business;
  const text = (name: string, body: string): ZipFile => ({ name, data: Buffer.from(body, 'utf8') });
  const paged = { includeArchived: true, limit: PAGE };

  yield text('shop.csv', shopCsv(business));
  const customers = await list(all((offset) => deps.masters.listCustomers(id, { ...paged, offset })));
  yield text('customers.csv', customersCsv(customers));
  yield text('items.csv', itemsCsv(await list(all((offset) => deps.masters.listItems(id, { ...paged, offset })))));

  const bills: Cell[][] = [BILL_HEADINGS];
  const lines: Cell[][] = [LINE_HEADINGS];
  for await (const bill of all((offset) => deps.invoices.list(id, { limit: PAGE, offset }))) {
    bills.push(billRow(bill));
    lines.push(...lineRows(bill));
    if (!isPrintable(bill)) continue;
    const html = renderInvoice(bill, bill.language ?? business.language, { kind: 'copy' });
    yield text(`bills/${bill.number.replace(/[^A-Za-z0-9-]+/g, '-')}.html`, html);
  }
  yield text('bills.csv', csv(bills));
  yield text('bill-items.csv', csv(lines));

  const names = new Map(customers.map((c) => [c.id, c.name]));
  yield text('payments-and-udhaar.csv', ledgerCsv(await deps.ledger.entries(id), names));

  const expenses = await deps.expenses.between(id, '0000-01-01', '9999-12-31');
  const photos = new Map<string, string>();
  for (const expense of expenses) {
    const key = expense.captureId ? (await deps.captures.get(id, expense.captureId))?.fileKey : null;
    const data = key ? await deps.files.get(key) : null;
    if (!key || !data) continue;
    const name = `purchase-bills/${expense.date}-${expense.id}${key.slice(key.lastIndexOf('.'))}`;
    photos.set(expense.id, name);
    yield { name, data };
  }
  yield text('expenses.csv', expensesCsv(expenses, photos));
}

/** `GET /business/export`: everything the shop recorded, as one ZIP file (D36). */
export function shopExportRoutes(deps: ShopExportDeps): Router {
  const router = Router();
  const now = deps.now ?? (() => new Date());

  router.get(
    '/business/export',
    requireUser(deps),
    requireBusiness(deps),
    async (req, res: Response<unknown, WithBusiness>) => {
      const { business } = res.locals;
      const wait = await deps.rateLimit(`export:${business.id}`, EXPORT_LIMIT, EXPORT_WINDOW_SECONDS);
      if (wait > 0) {
        res.setHeader('retry-after', String(wait));
        return sendError(res, 429, 'rate_limited', 'Too many downloads; try again later', req.id);
      }
      res.type('application/octet-stream');
      try {
        await pipeline(Readable.from(zip(shopFiles(deps, business), now())), res);
      } catch (err) {
        // Part of the file may be sent already, so there is no error answer: the connection is cut and the download fails.
        req.log.error({ err }, 'export stopped');
        res.destroy();
      }
    },
  );

  return router;
}
