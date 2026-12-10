import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../features/common/coming_soon_screen.dart';
import '../features/common/more_screen.dart';
import '../features/common/not_found_screen.dart';
import '../features/dashboard/dashboard_screen.dart';
import '../features/settings/settings_screen.dart';
import '../l10n/app_localizations.dart';
import '../shell/app_shell.dart';
import '../shell/destinations.dart';

/// Flutter serves /login, /setup and /app/...; the public site (Astro) serves the rest in production.
/// Route names are the screen IDs reserved for the guide assistant.
GoRouter createRouter({String initialLocation = '/app'}) {
  Widget screenFor(Destination d) => switch (d.screenId) {
        'dashboard' => const DashboardScreen(),
        'settings' => const SettingsScreen(),
        'more' => const MoreScreen(),
        _ => Builder(
            builder: (context) => ComingSoonScreen(title: d.label(AppLocalizations.of(context)), icon: d.icon),
          ),
      };

  return GoRouter(
    initialLocation: initialLocation,
    errorBuilder: (context, state) => const NotFoundScreen(),
    routes: [
      GoRoute(path: '/', redirect: (_, _) => '/app'),
      StatefulShellRoute.indexedStack(
        builder: (context, state, shell) => AppShell(shell: shell),
        branches: [
          for (final d in destinations)
            StatefulShellBranch(
              routes: [GoRoute(path: d.path, name: d.screenId, builder: (_, _) => screenFor(d))],
            ),
        ],
      ),
    ],
  );
}
