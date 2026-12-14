import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

/** Who signed in, taken from a verified Firebase ID token. */
export type Identity = { uid: string; name: string; email: string | null; emailVerified: boolean };

export interface TokenVerifier {
  /** Resolves with the identity, or rejects if the token is missing, forged or expired. */
  verify(idToken: string): Promise<Identity>;
}

/**
 * Verifies Firebase ID tokens with the Admin SDK (decision D2). Only the project ID is needed:
 * Google's public keys are fetched and cached by the SDK. When FIREBASE_AUTH_EMULATOR_HOST is set
 * (local development only, refused in production by env.ts) the SDK accepts emulator tokens.
 */
export function createFirebaseVerifier(projectId: string): TokenVerifier {
  const app = getApps()[0] ?? initializeApp({ projectId });
  const auth = getAuth(app);
  return {
    async verify(idToken) {
      const decoded = await auth.verifyIdToken(idToken);
      const name: unknown = decoded['name'];
      return {
        uid: decoded.uid,
        name: typeof name === 'string' && name.trim() ? name.trim() : (decoded.email ?? 'Owner'),
        email: decoded.email ?? null,
        emailVerified: decoded.email_verified === true,
      };
    },
  };
}
