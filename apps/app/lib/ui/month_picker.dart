import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import 'tokens.dart';

/// A month with arrows to the one before and the one after, never past [latest]. [label] is shown instead of the
/// month's name.
class MonthPicker extends StatelessWidget {
  const MonthPicker({super.key, required this.month, required this.latest, required this.onChanged, this.label});
  final DateTime month;
  final DateTime latest;
  final ValueChanged<DateTime> onChanged;
  final String? label;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton(
          tooltip: l.previousMonth,
          onPressed: () => onChanged(DateTime(month.year, month.month - 1)),
          icon: const Icon(Icons.chevron_left),
        ),
        const SizedBox(width: Space.md),
        Flexible(
          child: Text(
            label ?? MaterialLocalizations.of(context).formatMonthYear(month),
            style: Theme.of(context).textTheme.titleMedium,
          ),
        ),
        const SizedBox(width: Space.md),
        IconButton(
          tooltip: l.nextMonth,
          onPressed: month.isBefore(latest) ? () => onChanged(DateTime(month.year, month.month + 1)) : null,
          icon: const Icon(Icons.chevron_right),
        ),
      ],
    );
  }
}
