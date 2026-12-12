import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Provided in main() once SharedPreferences has loaded.
final sharedPreferencesProvider = Provider<SharedPreferences>(
  (ref) => throw UnimplementedError('Override sharedPreferencesProvider in main()'),
);

/// The three app languages; the order is the order shown to the user.
const supportedAppLocales = [Locale('en'), Locale('hi'), Locale('te')];

/// Each language's name written in its own script, so anyone can find theirs.
String languageName(Locale locale) => switch (locale.languageCode) {
      'hi' => 'हिन्दी',
      'te' => 'తెలుగు',
      _ => 'English',
    };

@immutable
class AppSettings {
  const AppSettings({required this.themeMode, required this.locale});
  final ThemeMode themeMode;

  /// null = follow the device language when it is one of ours, otherwise English.
  final Locale? locale;
}

/// Theme and language, saved on this device. (Saving per user on the server comes with sign-in.)
class SettingsController extends Notifier<AppSettings> {
  static const _themeKey = 'settings.themeMode';
  static const _localeKey = 'settings.locale';

  SharedPreferences get _prefs => ref.read(sharedPreferencesProvider);

  @override
  AppSettings build() {
    final theme = ThemeMode.values.asNameMap()[_prefs.getString(_themeKey)] ?? ThemeMode.system;
    final code = _prefs.getString(_localeKey);
    final locale = supportedAppLocales.where((l) => l.languageCode == code).firstOrNull;
    return AppSettings(themeMode: theme, locale: locale);
  }

  Future<void> setThemeMode(ThemeMode mode) async {
    state = AppSettings(themeMode: mode, locale: state.locale);
    await _prefs.setString(_themeKey, mode.name);
  }

  Future<void> setLocale(Locale locale) async {
    state = AppSettings(themeMode: state.themeMode, locale: locale);
    await _prefs.setString(_localeKey, locale.languageCode);
  }
}

/// Whether the owner turned notifications on for this device (D26). Signing out turns them off.
class NotificationsOn extends Notifier<bool> {
  static const _key = 'settings.notifications';

  @override
  bool build() => ref.read(sharedPreferencesProvider).getBool(_key) ?? false;

  Future<void> set(bool on) async {
    state = on;
    await ref.read(sharedPreferencesProvider).setBool(_key, on);
  }
}

final notificationsOnProvider = NotifierProvider<NotificationsOn, bool>(NotificationsOn.new);

final settingsProvider = NotifierProvider<SettingsController, AppSettings>(SettingsController.new);
