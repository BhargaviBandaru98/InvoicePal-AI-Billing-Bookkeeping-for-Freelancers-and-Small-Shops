import 'package:go_router/go_router.dart';
import 'package:invoicepal_api/invoicepal_api.dart' show CaptureIntent;
import 'package:material_ui/material_ui.dart';

import '../features/auth/loading_screen.dart';
import '../features/capture/capture_screen.dart';
import '../features/auth/login_screen.dart';
import '../features/common/coming_soon_screen.dart';
import '../features/common/more_screen.dart';
import '../features/common/not_found_screen.dart';
import '../features/dashboard/dashboard_screen.dart';
import '../features/expenses/expenses_screen.dart';
import '../features/invoices/invoice_screen.dart';
import '../features/invoices/invoices_screen.dart';
import '../features/masters/customers_screen.dart';
import '../features/masters/items_screen.dart';
import '../features/payments/ledger_screen.dart';
import '../features/reminders/reminders_screen.dart';
import '../features/settings/settings_screen.dart';
import '../features/setup/setup_screen.dart';
import '../features/staff/agent_runs_screen.dart';
import '../l10n/app_localizations.dart';
import '../shell/app_shell.dart';
import '../shell/destinations.dart';
import 'session.dart';

/// Sign-in gate: signed out → /login, no business yet → /setup, otherwise the app.
/// A deep link is kept in ?from= and opened once the session is ready. Null means stay.
String? sessionRedirect(SessionState session, Uri uri) {
  const gate = {'/loading', '/login', '/setup'};
  final path = uri.path;

  String? goTo(String target) {
    if (path == target) return null;
    // From one gate page to another, keep its ?from=; otherwise remember where the user was going.
    return gate.contains(path)
        ? uri.replace(path: target).toString()
        : Uri(path: target, queryParameters: {'from': uri.toString()}).toString();
  }

  return switch (session) {
    SessionLoading() => goTo('/loading'),
    SignedOut() || SessionFailed() => goTo('/login'),
    SignedIn(:final session) when session.business == null => goTo('/setup'),
    SignedIn() => gate.contains(path) ? _safeFrom(uri.queryParameters['from']) : null,
  };
}

/// Only a path on this site (no scheme or host, not a gate page), so ?from= cannot send the user elsewhere.
String _safeFrom(String? from) {
  final uri = from == null ? null : Uri.tryParse(from);
  final ok = uri != null &&
      !uri.hasScheme &&
      !uri.hasAuthority &&
      uri.path.startsWith('/') &&
      !{'/loading', '/login', '/setup'}.contains(uri.path);
  return ok ? from! : '/app';
}

/// Flutter serves /login, /setup and /app/...; the public site (Astro) serves the rest in production.
/// Route names are the screen IDs reserved for the guide assistant.
GoRouter createRouter({
  String initialLocation = '/app',
  required SessionState Function() session,
  required Listenable refresh,
}) {
  bool isStaff() => switch (session()) {
        SignedIn(:final session) => session.staff,
        _ => false,
      };

  Widget screenFor(Destination d) => switch (d.screenId) {
        'dashboard' => const DashboardScreen(),
        'invoices.list' => const InvoicesScreen(),
        'customers.list' => const CustomersScreen(),
        'items.list' => const ItemsScreen(),
        'expenses.list' => const ExpensesScreen(),
        'settings' => const SettingsScreen(),
        'more' => const MoreScreen(),
        _ => Builder(
            builder: (context) => ComingSoonScreen(title: d.label(AppLocalizations.of(context)), icon: d.icon),
          ),
      };

  return GoRouter(
    initialLocation: initialLocation,
    refreshListenable: refresh,
    redirect: (_, state) => sessionRedirect(session(), state.uri),
    errorBuilder: (context, state) => const NotFoundScreen(),
    routes: [
      GoRoute(path: '/', redirect: (_, _) => '/app'),
      GoRoute(path: '/loading', name: 'loading', builder: (_, _) => const LoadingScreen()),
      GoRoute(path: '/login', name: 'login', builder: (_, _) => const LoginScreen()),
      GoRoute(path: '/setup', name: 'setup', builder: (_, _) => const SetupScreen()),
      StatefulShellRoute.indexedStack(
        builder: (context, state, shell) => AppShell(shell: shell),
        branches: [
          for (final d in destinations)
            StatefulShellBranch(
              routes: [
                GoRoute(
                  path: d.path,
                  name: d.screenId,
                  builder: (_, _) => screenFor(d),
                  // A bill opens inside the Invoices branch, so the sidebar stays on Invoices.
                  routes: d.screenId == 'invoices.list'
                      ? [
                          GoRoute(path: 'new', name: 'invoices.new', builder: (_, _) => const InvoiceScreen()),
                          // Speak, snap or type a bill (F1): /app/invoices/capture/voice, photo or text.
                          GoRoute(
                            path: 'capture/:how',
                            name: 'capture.new',
                            builder: (_, state) => switch (CaptureHow.values.asNameMap()[state.pathParameters['how']]) {
                              final how? => CaptureScreen(key: ValueKey(how), how: how),
                              null => const NotFoundScreen(),
                            },
                          ),
                          // Payment reminders to send now (F4).
                          GoRoute(path: 'reminders', name: 'reminders.list', builder: (_, _) => const RemindersScreen()),
                          GoRoute(
                            path: ':id',
                            name: 'invoices.detail',
                            builder: (_, state) => InvoiceScreen(key: ValueKey(state.pathParameters['id']), id: state.pathParameters['id']),
                          ),
                        ]
                      // A customer's ledger opens inside the Customers branch.
                      : d.screenId == 'customers.list'
                      ? [
                          GoRoute(
                            path: ':id',
                            name: 'customers.ledger',
                            builder: (_, state) => LedgerScreen(
                              key: ValueKey(state.pathParameters['id']),
                              customerId: state.pathParameters['id']!,
                            ),
                          ),
                        ]
                      // Items at or below their low-stock level (FR-9.2).
                      : d.screenId == 'items.list'
                      ? [
                          GoRoute(path: 'low', name: 'items.low', builder: (_, _) => const ItemsScreen(lowStock: true)),
                        ]
                      // Speak, snap or type an expense (FR-6.1, D30, D31): /app/expenses/voice, photo or text.
                      : d.screenId == 'expenses.list'
                      ? [
                          GoRoute(
                            path: ':how',
                            name: 'expenses.capture',
                            builder: (_, state) => switch (CaptureHow.values.asNameMap()[state.pathParameters['how']]) {
                              final how? => CaptureScreen(key: ValueKey(how), how: how, intent: CaptureIntent.expense),
                              null => const NotFoundScreen(),
                            },
                          ),
                        ]
                      // InvoicePal's staff only (D23); the API refuses everyone else too.
                      : d.screenId == 'settings'
                      ? [
                          GoRoute(
                            path: 'agent-runs',
                            name: 'staff.agentRuns',
                            builder: (_, _) => isStaff() ? const AgentRunsScreen() : const NotFoundScreen(),
                            routes: [
                              GoRoute(
                                path: ':id',
                                name: 'staff.agentRun',
                                builder: (_, state) => isStaff()
                                    ? AgentRunScreen(key: ValueKey(state.pathParameters['id']), id: state.pathParameters['id']!)
                                    : const NotFoundScreen(),
                              ),
                            ],
                          ),
                        ]
                      : const [],
                ),
              ],
            ),
        ],
      ),
    ],
  );
}
