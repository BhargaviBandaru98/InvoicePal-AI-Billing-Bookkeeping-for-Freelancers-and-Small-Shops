import 'package:firebase_auth/firebase_auth.dart' as fb;
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';
import 'package:google_sign_in_platform_interface/google_sign_in_platform_interface.dart';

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

  /// Android's own account chooser. Firebase's browser page loses its state in some phones' browsers ("missing initial
  /// state"). The emulator only knows the browser page.
  static final bool _chooser =
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android && AppConfig.authEmulator.isEmpty;
  static final Future<void> _chooserReady =
      GoogleSignInPlatform.instance.init(const InitParameters(serverClientId: AppConfig.googleWebClientId));

  /// Connects to the emulator (local) or the real project (staging, production).
  static Future<FirebaseAuthService> start() async {
    if (AppConfig.authEmulator.isNotEmpty) {
      // Demo-project settings for the emulator. Google sign-in on the web refuses to start without an
      // authDomain; with the emulator connected, its sign-in page is served by the emulator itself.
      const project = AppConfig.demoProjectId;
      final app = await Firebase.initializeApp(
        name: project,
        options: const FirebaseOptions(
          apiKey: 'demo-api-key',
          appId: '1:1:web:1',
          messagingSenderId: '1',
          projectId: project,
          authDomain: '$project.firebaseapp.com',
        ),
      );
      final auth = fb.FirebaseAuth.instanceFor(app: app);
      final [host, port] = AppConfig.authEmulator.split(':');
      // A phone reaches this computer's localhost through `adb reverse`, so the address is used as it is.
      await auth.useAuthEmulator(host, int.parse(port), automaticHostMapping: false);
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
    if (_chooser) {
      await _chooserReady;
      final account = await GoogleSignInPlatform.instance.authenticate(const AuthenticateParameters());
      await _auth.signInWithCredential(
        fb.GoogleAuthProvider.credential(idToken: account.authenticationTokens.idToken),
      );
      return;
    }
    final provider = fb.GoogleAuthProvider()..setCustomParameters({'prompt': 'select_account'});
    // Web opens Google's account chooser in a popup.
    if (kIsWeb) {
      try {
        await _auth.signInWithPopup(provider);
      } on fb.FirebaseAuthException catch (e) {
        // Popups are blocked in some browsers (e.g. in-app browsers of WhatsApp and Instagram):
        // fall back to a full-page redirect. Firebase restores the sign-in when the page returns.
        if (e.code != 'popup-blocked' && e.code != 'operation-not-supported-in-this-environment') rethrow;
        // With the emulator, only a debug build finds its way back from the redirect; others stay blank.
        if (AppConfig.authEmulator.isNotEmpty && !kDebugMode) rethrow;
        await _auth.signInWithRedirect(provider);
      }
    } else {
      await _auth.signInWithProvider(provider);
    }
  }

  @override
  Future<void> signOut() async {
    await _auth.signOut();
    // So that the next person is asked which account.
    if (_chooser) await GoogleSignInPlatform.instance.signOut(const SignOutParams());
  }

  @override
  Future<String?> idToken() async => _auth.currentUser?.getIdToken();
}
