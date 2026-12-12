import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../ui/tokens.dart';

/// "1 day before", "On the due date", "3 days after".
String reminderDayLabel(AppLocalizations l, int daysFromDue) => daysFromDue == 0
    ? l.reminderOnDue
    : daysFromDue < 0
    ? l.reminderBefore(-daysFromDue)
    : l.reminderAfter(daysFromDue);

/// Chooses the days reminders go out on. [onChanged] null turns it off.
class ReminderDays extends StatelessWidget {
  const ReminderDays({super.key, required this.days, required this.onChanged});
  final List<int> days;
  final ValueChanged<List<int>>? onChanged;

  static const _offered = [-3, -1, 0, 3, 7, 15, 30];

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final change = onChanged;
    return Wrap(
      spacing: Space.sm,
      runSpacing: Space.sm,
      children: [
        for (final day in {..._offered, ...days}.toList()..sort())
          FilterChip(
            label: Text(reminderDayLabel(l, day)),
            selected: days.contains(day),
            onSelected: change == null ? null : (on) => change([...days.where((d) => d != day), if (on) day]..sort()),
          ),
      ],
    );
  }
}
