import { Router, type Response } from 'express';
import type { Language } from '../data/accounts.js';
import type { DeviceStore } from '../data/devices.js';
import type { InvoiceStore } from '../data/invoices.js';
import type { ReminderBill, ReminderStore } from '../data/reminders.js';
import { indiaDate } from '../domain/invoice.js';
import { dueReminder, isReminderTime, planReminders, type ReminderPlan } from '../domain/reminders.js';
import { indianDate, rupees } from '../render/format.js';
import { t } from '../render/strings.js';
import { requireUser, type AccountDeps } from './accounts.js';
import { sendError } from './errors.js';
import { invalid, recordId, requireBusiness, type WithBusiness } from './masters.js';
import { deviceSchema, reminderActionSchema, reminderChangeSchema } from './reminder-validation.js';

export type ReminderDeps = Pick<AccountDeps, 'verifier' | 'store' | 'rateLimit'> & {
  invoices: InvoiceStore;
  reminders: ReminderStore;
  /** Where the owner is notified (D26). */
  devices: DeviceStore;
  /** Address customer links start with, without a trailing slash (D14). */
  publicBaseUrl: string;
  now?: () => Date;
};

type Res = Response<unknown, WithBusiness>;

/** The list holds at most this many; more come up as these are sent or skipped. */
const LIST_MAX = 100;

/** Payment reminders (F4, D25): what to send now, each bill's schedule and log, and devices to notify (D26). */
export function reminderRoutes(deps: ReminderDeps): Router {
  const router = Router();
  const now = deps.now ?? (() => new Date());
  // Only these paths: the invoice router serves the rest of /invoices.
  router.use(['/reminders', '/devices', '/invoices/:id/reminders'], requireUser(deps), requireBusiness(deps));
  const businessId = (res: Res) => res.locals.business.id;
  const plan = (res: Res, bill: ReminderBill) =>
    planReminders(bill, res.locals.business.reminderDefaults, indiaDate(now()));
  const body = (bill: ReminderBill, { offReason, reminders }: ReminderPlan) => ({ offReason, own: bill.own, reminders });

  /** The WhatsApp text, in the customer's language, for the amount still to pay (FR-4.2, FR-4.4). */
  async function message(res: Res, bill: ReminderBill, language: Language): Promise<string> {
    const info = await deps.invoices.share(businessId(res), bill.id);
    if (!info) throw new Error('an issued bill has no link');
    const today = indiaDate(now());
    const key = bill.dueDate > today ? 'reminderBefore' : bill.dueDate === today ? 'reminderToday' : 'reminderLate';
    return t(language, key, {
      shop: res.locals.business.name,
      number: bill.number ?? '',
      amount: rupees(bill.totalPaise - bill.paidPaise),
      date: indianDate(bill.dueDate),
      url: `${deps.publicBaseUrl}/i/${info.token}${language === bill.language ? '' : `?lang=${language}`}`,
    });
  }

  router.get('/reminders', async (_req, res: Res) => {
    const bills = await deps.reminders.unpaidBills(businessId(res));
    const due = bills.flatMap((bill) => {
      const reminder = dueReminder(bill, res.locals.business.reminderDefaults, indiaDate(now()));
      return reminder && bill.customer ? [{ bill, customer: bill.customer, daysFromDue: reminder.daysFromDue }] : [];
    });
    const data = await Promise.all(
      due.slice(0, LIST_MAX).map(async ({ bill, customer, daysFromDue }) => {
        const text = await message(res, bill, customer.language);
        const to = customer.whatsapp ? `91${customer.whatsapp}` : '';
        return {
          invoiceId: bill.id,
          invoiceNumber: bill.number ?? '',
          customerName: customer.name,
          dueDate: bill.dueDate,
          daysFromDue,
          amountPaise: bill.totalPaise - bill.paidPaise,
          hasWhatsapp: customer.whatsapp !== null,
          message: text,
          whatsappUrl: `https://wa.me/${to}?text=${encodeURIComponent(text)}`,
        };
      }),
    );
    res.json({ total: due.length, data });
  });

  router.post('/devices', async (req, res: Res) => {
    const input = deviceSchema.safeParse(req.body);
    if (!input.success) return invalid(req, res, input.error);
    await deps.devices.save(businessId(res), input.data);
    res.status(204).end();
  });

  router.get('/invoices/:id/reminders', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const bill = await deps.reminders.bill(businessId(res), id);
    if (!bill) return sendError(res, 404, 'not_found', 'No such invoice', req.id);
    res.json(body(bill, plan(res, bill)));
  });

  router.put('/invoices/:id/reminders', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const input = reminderChangeSchema.safeParse(req.body);
    if (!input.success) return invalid(req, res, input.error);
    const saved = await deps.reminders.setSchedule(businessId(res), id, input.data.own);
    const bill = await deps.reminders.bill(businessId(res), id);
    if (!bill) return sendError(res, 404, 'not_found', 'No such invoice', req.id);
    if (!saved) return sendError(res, 409, 'invalid_state', 'Only an unpaid bill with a customer has reminders', req.id);
    res.json(body(bill, plan(res, bill)));
  });

  router.post('/invoices/:id/reminders', async (req, res: Res) => {
    const id = recordId(req, res);
    if (!id) return;
    const input = reminderActionSchema.safeParse(req.body);
    if (!input.success) return invalid(req, res, input.error);
    const { daysFromDue, status } = input.data;
    const bill = await deps.reminders.bill(businessId(res), id);
    if (!bill) return sendError(res, 404, 'not_found', 'No such invoice', req.id);
    const current = plan(res, bill);
    // Sent or skipped before: the first answer stands.
    if (bill.records.some((r) => r.daysFromDue === daysFromDue)) return void res.json(body(bill, current));
    if (!current.reminders.some((r) => r.daysFromDue === daysFromDue && r.status === 'due')) {
      return sendError(res, 409, 'invalid_state', 'This reminder is not due', req.id);
    }
    if (status === 'sent' && !isReminderTime(now())) {
      return sendError(res, 409, 'quiet_hours', 'Reminders are sent between 9 am and 8 pm', req.id);
    }
    await deps.reminders.record(businessId(res), id, { daysFromDue, status, at: now() });
    const after = await deps.reminders.bill(businessId(res), id);
    if (!after) return sendError(res, 404, 'not_found', 'No such invoice', req.id);
    res.json(body(after, plan(res, after)));
  });

  return router;
}
