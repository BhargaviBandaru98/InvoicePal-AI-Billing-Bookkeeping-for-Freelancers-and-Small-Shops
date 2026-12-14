import { cert, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

/** Removes a person's sign-in at Firebase, with the name and email kept there (D36); one already gone is fine. */
export type RemoveSignIn = (uid: string) => Promise<void>;

/** Needs the project's service account key, except with the local emulator. */
export function createSignInRemover(projectId: string, serviceAccountFile: string | undefined): RemoveSignIn {
  const credential = serviceAccountFile ? { credential: cert(serviceAccountFile) } : {};
  const auth = getAuth(initializeApp({ projectId, ...credential }, 'sign-ins'));
  return async (uid) => {
    try {
      await auth.deleteUser(uid);
    } catch (err) {
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'auth/user-not-found') return;
      throw err;
    }
  };
}
