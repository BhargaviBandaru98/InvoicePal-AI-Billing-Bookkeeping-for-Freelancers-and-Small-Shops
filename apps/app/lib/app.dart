import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import 'core/router.dart';
import 'core/session.dart';
import 'core/settings.dart';
import 'features/reminders/owner_notifications.dart';
import 'l10n/app_localizations.dart';
import 'ui/theme.dart';

class InvoicePalApp extends ConsumerStatefulWidget {
  const InvoicePalApp({super.key, this.initialLocation = '/app'});
  final String initialLocation;

  @override
  ConsumerState<InvoicePalApp> createState() => _InvoicePalAppState();
}

class _InvoicePalAppState extends ConsumerState<InvoicePalApp> {
  /// Tells the router to re-check the sign-in gate when the session changes.
  final _sessionChanged = ValueNotifier(0);
  late final GoRouter _router = createRouter(
    initialLocation: widget.initialLocation,
    session: () => ref.read(sessionProvider),
    refresh: _sessionChanged,
  );

  @override
  void initState() {
    super.initState();
    ref.listenManual(sessionProvider, (previous, next) {
      _sessionChanged.value++;
      // On a new device, use the app language the owner chose at setup (FR-8.2).
      if (previous is! SignedIn && next is SignedIn && ref.read(settingsProvider).locale == null) {
        ref.read(settingsProvider.notifier).setLocale(Locale(next.session.user.appLanguage.name));
      }
    });
    // Kept alive, so the device is saved again whenever the app opens (D26).
    ref.listenManual(ownerNotificationsProvider, (_, _) {});
  }
  final _light = buildTheme(Brightness.light);
  final _dark = buildTheme(Brightness.dark);

  @override
  void dispose() {
    _router.dispose();
    _sessionChanged.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final settings = ref.watch(settingsProvider);
    return MaterialApp.router(
      onGenerateTitle: (context) => AppLocalizations.of(context).appTitle,
      debugShowCheckedModeBanner: false,
      routerConfig: _router,
      theme: _light,
      darkTheme: _dark,
      themeMode: settings.themeMode,
      themeAnimationDuration: const Duration(milliseconds: 250),
      locale: settings.locale,
      supportedLocales: supportedAppLocales,
      // Our strings plus the built-in Material, Cupertino and widget strings for en, hi and te.
      localizationsDelegates: const [AppLocalizations.delegate, ...GlobalMaterialLocalizations.delegates],
      // Device language if it is English, Hindi or Telugu; otherwise English.
      localeResolutionCallback: (device, supported) =>
          supported.firstWhere((l) => l.languageCode == device?.languageCode, orElse: () => supported.first),
    );
  }
}
