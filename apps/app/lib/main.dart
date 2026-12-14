import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_web_plugins/url_strategy.dart';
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
