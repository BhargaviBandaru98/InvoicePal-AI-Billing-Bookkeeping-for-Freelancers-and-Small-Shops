import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';

/// Stand-in for screens built in later phases (Invoices, Customers, Items, Expenses, Reports).
class ComingSoonScreen extends StatelessWidget {
  const ComingSoonScreen({super.key, required this.title, required this.icon});
  final String title;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return EmptyState(icon: icon, title: title, body: '${l.comingSoonTitle} · ${l.comingSoonBody}');
  }
}
