import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_web_plugins/url_strategy.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app.dart';
import 'core/auth.dart';
import 'core/push.dart';
import 'core/session.dart';
import 'core/settings.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  usePathUrlStrategy(); // /app/invoices instead of /#/app/invoices
  GoogleFonts.config.allowRuntimeFetching = false; // They are in assets/fonts, so the app looks right offline.
  LicenseRegistry.addLicense(_fontLicenses);
  final prefs = await SharedPreferences.getInstance();
  final auth = await FirebaseAuthService.start();
  final push = await FirebasePushService.start();
  runApp(
    ProviderScope(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        authServiceProvider.overrideWithValue(auth),
        pushServiceProvider.overrideWithValue(push),
      ],
      child: const InvoicePalApp(),
    ),
  );
}

/// The fonts' licence asks for its text to travel with them.
Stream<LicenseEntry> _fontLicenses() async* {
  for (final font in ['notosans', 'notosansdevanagari', 'notosanstelugu', 'bricolagegrotesque']) {
    yield LicenseEntryWithLineBreaks([font], await rootBundle.loadString('assets/fonts/OFL-$font.txt'));
  }
}
