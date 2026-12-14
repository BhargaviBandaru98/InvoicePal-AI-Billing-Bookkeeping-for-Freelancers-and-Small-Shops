import { cert, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';

export type PushMessage = {
  installationId: string;
  title: string;
  body: string;
  /** The app page a tap opens, e.g. /app/invoices/reminders. */
  path: string;
};

/** sent: Firebase took it. gone: the device is no longer registered. failed: anything else, worth another try. */
export type PushResult = 'sent' | 'gone' | 'failed';

/** Sends notifications to the owner's devices; tests pass a fake. */
export interface PushSender {
  /** One result per message, in the same order. */
  send(messages: PushMessage[]): Promise<PushResult[]>;
}

/** Firebase drops a message a device has not picked up by then: the rest of the sending hours, 9 am to 8 pm. */
const KEEP_SECONDS = 11 * 60 * 60;

const GONE = new Set(['messaging/installation-id-not-registered', 'messaging/registration-token-not-registered']);

/** Firebase Cloud Messaging (D26). The file is the project's service account key; reading it fails at start-up. */
export function createFirebasePushSender(
  projectId: string,
  serviceAccountFile: string,
  onFailed: (code: string) => void,
): PushSender {
  const messaging = getMessaging(initializeApp({ projectId, credential: cert(serviceAccountFile) }, 'push'));
  return {
    async send(messages) {
      const { responses } = await messaging.sendEach(
        messages.map(({ installationId, title, body, path }) => ({
          fid: installationId,
          notification: { title, body },
          data: { path },
          webpush: { headers: { TTL: String(KEEP_SECONDS) } },
        })),
      );
      return responses.map(({ success, error }) => {
        if (success) return 'sent';
        if (error && GONE.has(error.code)) return 'gone';
        // Only the code: the error itself can carry the request.
        onFailed(error?.code ?? 'unknown');
        return 'failed';
      });
    },
  };
}
