import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import 'core/router.dart';
import 'core/settings.dart';
import 'l10n/app_localizations.dart';
import 'ui/theme.dart';

class InvoicePalApp extends ConsumerStatefulWidget {
  const InvoicePalApp({super.key, this.initialLocation = '/app'});
  final String initialLocation;

  @override
  ConsumerState<InvoicePalApp> createState() => _InvoicePalAppState();
}

class _InvoicePalAppState extends ConsumerState<InvoicePalApp> {
  late final GoRouter _router = createRouter(initialLocation: widget.initialLocation);
  final _light = buildTheme(Brightness.light);
  final _dark = buildTheme(Brightness.dark);

  @override
  void dispose() {
    _router.dispose();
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
