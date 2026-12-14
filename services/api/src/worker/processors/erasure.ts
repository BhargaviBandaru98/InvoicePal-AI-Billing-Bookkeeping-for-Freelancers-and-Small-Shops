import type { RemoveSignIn } from '../../auth/sign-ins.js';
import type { ErasureStore } from '../../data/erasure.js';
import { indiaDate } from '../../domain/invoice.js';
import type { FileStore } from '../../files/store.js';

export type ErasureDeps = {
  store: ErasureStore;
  files: Pick<FileStore, 'removeAll'>;
  /** Null while the service account key is not set up; the sign-in then stays at Firebase. */
  removeSignIn: RemoveSignIn | null;
  /** Told about each account or bill that could not be deleted; the rest go on. */
  onFailed: (err: unknown, what: { userId: string } | { invoiceId: string }) => void;
  now?: () => Date;
};

export type ErasureResult = { accounts: number; bills: number };

/** Everything stored for a business is in these folders: bill PDFs, captures and report PDFs. */
const FOLDERS = ['invoices', 'captures', 'reports'] as const;

/** Every night (D36): deletes the accounts whose day has come, and bills past the years their shop keeps them. */
export async function erase({ store, files, removeSignIn, onFailed, now }: ErasureDeps): Promise<ErasureResult> {
  const today = indiaDate(now?.() ?? new Date());
  const done: ErasureResult = { accounts: 0, bills: 0 };
  let failed = 0;

  for (const { userId, uid, businessId } of await store.accountsDue(today)) {
    try {
      if (businessId) {
        await store.eraseRecords(businessId);
        for (const folder of FOLDERS) await files.removeAll(`${folder}/${businessId}/`);
        await store.eraseBusiness(businessId);
        // Nothing can be added any more; this catches what was being saved meanwhile.
        await store.eraseRecords(businessId);
      }
      await removeSignIn?.(uid);
      await store.eraseUser(userId);
      done.accounts++;
    } catch (err) {
      failed++;
      onFailed(err, { userId });
    }
  }

  for (const { businessId, invoiceId, captureFileKey } of await store.oldBills(today)) {
    try {
      await files.removeAll(`invoices/${businessId}/${invoiceId}/`);
      if (captureFileKey) await files.removeAll(captureFileKey);
      await store.eraseBill(businessId, invoiceId);
      done.bills++;
    } catch (err) {
      failed++;
      onFailed(err, { invoiceId });
    }
  }

  // The job fails, so it is tried again; what is deleted already is not found a second time.
  if (failed > 0) throw new Error(`${failed} could not be deleted`);
  return done;
}
