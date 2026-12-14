import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';

/// One entry per shell branch, in branch order. `screenId` is the stable ID reserved for the
/// future guide assistant (requirements doc, section 5).
class Destination {
  const Destination(this.path, this.screenId, this.icon, this.selectedIcon, this.label);
  final String path;
  final String screenId;
  final IconData icon;
  final IconData selectedIcon;
  final String Function(AppLocalizations l) label;
}

final destinations = <Destination>[
  Destination('/app', 'dashboard', Icons.dashboard_outlined, Icons.dashboard, (l) => l.navDashboard),
  Destination('/app/invoices', 'invoices.list', Icons.receipt_long_outlined, Icons.receipt_long, (l) => l.navInvoices),
  Destination('/app/customers', 'customers.list', Icons.people_outline, Icons.people, (l) => l.navCustomers),
  Destination('/app/items', 'items.list', Icons.inventory_2_outlined, Icons.inventory_2, (l) => l.navItems),
  Destination('/app/expenses', 'expenses.list', Icons.account_balance_wallet_outlined, Icons.account_balance_wallet, (l) => l.navExpenses),
  Destination('/app/reports', 'reports.overview', Icons.bar_chart_outlined, Icons.bar_chart, (l) => l.navReports),
  Destination('/app/settings', 'settings', Icons.settings_outlined, Icons.settings, (l) => l.navSettings),
  Destination('/app/more', 'more', Icons.more_horiz, Icons.more_horiz, (l) => l.navMore),
];

/// Branch indexes used by the phone bottom bar; every other branch lives under More.
abstract final class Branch {
  static const dashboard = 0, invoices = 1, customers = 2, settings = 6, more = 7;
  static const sidebar = [0, 1, 2, 3, 4, 5, 6];
}
