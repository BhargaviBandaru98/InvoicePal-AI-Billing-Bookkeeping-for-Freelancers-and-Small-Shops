import { z } from 'zod';
import type { AccountStore } from '../../data/accounts.js';
import type { DeviceStore } from '../../data/devices.js';
import type { ReminderStore } from '../../data/reminders.js';
import { indiaDate } from '../../domain/invoice.js';
import { dueReminder, isReminderTime } from '../../domain/reminders.js';
import type { ReminderQueue } from '../../queue/queues.js';
import { t } from '../../render/strings.js';
import type { PushSender } from '../push.js';

export type ReminderJobDeps = {
  accounts: Pick<AccountStore, 'getBusiness'>;
  devices: DeviceStore;
  reminders: Pick<ReminderStore, 'unpaidBills'>;
  queue: Pick<ReminderQueue, 'notify'>;
  push: PushSender;
  now?: () => Date;
};

export type SweepResult = { businesses: number } | { skipped: 'quiet_hours' };
export type NotifyResult = { sent: number } | { skipped: 'quiet_hours' | 'no_business' | 'nothing_new' | 'no_device' };

const notifyDataSchema = z.object({ businessId: z.string() });

/** The two jobs that tell owners their reminders are waiting (FR-4.2, D26). */
export function reminderJobs(deps: ReminderJobDeps) {
  const now = deps.now ?? (() => new Date());
  return {
    /** Every morning: one job for each business with a device. */
    async sweep(): Promise<SweepResult> {
      // A worker that was down all day runs the job late, when nothing can be sent any more (FR-4.3).
      if (!isReminderTime(now())) return { skipped: 'quiet_hours' };
      const ids = await deps.devices.businessIds();
      await deps.queue.notify(ids, indiaDate(now()));
      return { businesses: ids.length };
    },

    /** Tells the owner how many reminders wait, if one of them became due today. */
    async notify(data: unknown): Promise<NotifyResult> {
      const { businessId } = notifyDataSchema.parse(data);
      if (!isReminderTime(now())) return { skipped: 'quiet_hours' };
      const business = await deps.accounts.getBusiness(businessId);
      if (!business) return { skipped: 'no_business' };
      const today = indiaDate(now());
      const due = (await deps.reminders.unpaidBills(businessId)).flatMap(
        (bill) => dueReminder(bill, business.reminderDefaults, today) ?? [],
      );
      if (!due.some((r) => r.date === today)) return { skipped: 'nothing_new' };
      const devices = await deps.devices.ofBusiness(businessId);
      if (!devices.length) return { skipped: 'no_device' };

      const results = await deps.push.send(
        devices.map(({ installationId, language }) => ({
          installationId,
          title: t(language, 'notifyTitle', { count: String(due.length) }),
          body: t(language, 'notifyBody'),
          path: '/app/invoices/reminders',
        })),
      );
      const gone = devices.filter((_, i) => results[i] === 'gone').map((d) => d.installationId);
      if (gone.length) await deps.devices.remove(businessId, gone);
      const sent = results.filter((r) => r === 'sent').length;
      // Tried again only when nobody was told, so no device hears it twice.
      if (!sent && results.includes('failed')) throw new Error('no device could be notified');
      return { sent };
    },
  };
}
