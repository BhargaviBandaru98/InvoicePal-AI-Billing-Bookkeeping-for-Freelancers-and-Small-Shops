import 'package:firebase_auth/firebase_auth.dart' as fb;
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';

import 'config.dart';

/// The signed-in Google account, as far as the app needs to know.
@immutable
class AuthUser {
  const AuthUser({required this.uid, this.email, this.displayName});
  final String uid;
  final String? email;
  final String? displayName;
}

/// Sign-in with Google through Firebase (decision D2). Widget tests replace it with a fake.
abstract class AuthService {
  Stream<AuthUser?> changes();
  AuthUser? get current;
  Future<void> signInWithGoogle();
  Future<void> signOut();

  /// A fresh Firebase ID token for the API; Firebase refreshes it when it is about to expire.
  Future<String?> idToken();
}

class FirebaseAuthService implements AuthService {
  FirebaseAuthService._(this._auth);
  final fb.FirebaseAuth _auth;

  /// Connects to the emulator (local) or the real project (staging, production).
  static Future<FirebaseAuthService> start() async {
    if (AppConfig.authEmulator.isNotEmpty) {
      final app = await Firebase.initializeApp(demoProjectId: AppConfig.demoProjectId);
      final auth = fb.FirebaseAuth.instanceFor(app: app);
      final [host, port] = AppConfig.authEmulator.split(':');
      await auth.useAuthEmulator(host, int.parse(port));
      return FirebaseAuthService._(auth);
    }
    if (AppConfig.firebaseProjectId.isEmpty) {
      throw StateError('No Firebase settings: pass --dart-define=AUTH_EMULATOR=localhost:9099 '
          'for local development, or the FIREBASE_* settings for a real project.');
    }
    final app = await Firebase.initializeApp(
      options: const FirebaseOptions(
        apiKey: AppConfig.firebaseApiKey,
        appId: AppConfig.firebaseAppId,
        messagingSenderId: AppConfig.firebaseSenderId,
        projectId: AppConfig.firebaseProjectId,
        authDomain: AppConfig.firebaseAuthDomain,
      ),
    );
    return FirebaseAuthService._(fb.FirebaseAuth.instanceFor(app: app));
  }

  static AuthUser? _map(fb.User? u) =>
      u == null ? null : AuthUser(uid: u.uid, email: u.email, displayName: u.displayName);

  @override
  Stream<AuthUser?> changes() => _auth.authStateChanges().map(_map);

  @override
  AuthUser? get current => _map(_auth.currentUser);

  @override
  Future<void> signInWithGoogle() async {
    final provider = fb.GoogleAuthProvider()..setCustomParameters({'prompt': 'select_account'});
    // Web opens Google's account chooser in a popup; Android and iOS use the system browser flow.
    if (kIsWeb) {
      await _auth.signInWithPopup(provider);
    } else {
      await _auth.signInWithProvider(provider);
    }
  }

  @override
  Future<void> signOut() => _auth.signOut();

  @override
  Future<String?> idToken() async => _auth.currentUser?.getIdToken();
}
