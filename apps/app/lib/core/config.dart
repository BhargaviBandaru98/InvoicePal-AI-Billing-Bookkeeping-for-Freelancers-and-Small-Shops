/// Build-time settings, passed with --dart-define. See apps/app/README.md.
abstract final class AppConfig {
  /// The API, including /v1.
  static const apiBaseUrl = String.fromEnvironment('API_BASE_URL', defaultValue: 'http://localhost:8080/v1');

  /// host:port of the Firebase Auth emulator for local development, e.g. localhost:9099.
  /// Empty in staging and production builds.
  static const authEmulator = String.fromEnvironment('AUTH_EMULATOR');

  /// Demo project used with the emulator; needs no Firebase account.
  static const demoProjectId = String.fromEnvironment('FIREBASE_DEMO_PROJECT', defaultValue: 'demo-invoicepal');

  // The real Firebase web app config (not secret; it identifies the project). Set for staging and production.
  static const firebaseApiKey = String.fromEnvironment('FIREBASE_API_KEY');
  static const firebaseAppId = String.fromEnvironment('FIREBASE_APP_ID');
  static const firebaseSenderId = String.fromEnvironment('FIREBASE_SENDER_ID');
  static const firebaseProjectId = String.fromEnvironment('FIREBASE_PROJECT_ID');
  static const firebaseAuthDomain = String.fromEnvironment('FIREBASE_AUTH_DOMAIN');

  /// The project's web client ID (not secret), so that Firebase accepts the sign-in from Android's account chooser.
  static const googleWebClientId = String.fromEnvironment('GOOGLE_WEB_CLIENT_ID');

  /// The public half of the key for web notifications (D26): Firebase console, Project settings, Cloud Messaging,
  /// Web Push certificates. Empty means no notifications.
  static const firebaseVapidKey = String.fromEnvironment('FIREBASE_VAPID_KEY');

  /// Where the public site's terms and privacy pages live. Empty means the same site as the app.
  static const siteUrl = String.fromEnvironment('SITE_URL');
}

/// The public site's terms or privacy page in the given language (same paths as apps/site/src/i18n.ts).
Uri legalPageUrl(String page, String languageCode) {
  final path = languageCode == 'en' ? '/$page' : '/$languageCode/$page';
  return AppConfig.siteUrl.isEmpty ? Uri.base.resolve(path) : Uri.parse(AppConfig.siteUrl).resolve(path);
}
