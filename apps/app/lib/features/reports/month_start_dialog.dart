import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/session.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/tokens.dart';
import '../invoices/invoice_common.dart' show currentBusiness;
import '../setup/shop_fields.dart' show wholeBusiness;

/// Asks on which day the shop's month starts in the reports, and saves it (D34). Pops true when it was changed.
class MonthStartDialog extends ConsumerStatefulWidget {
  const MonthStartDialog({super.key, required this.day});
  final int day;

  @override
  ConsumerState<MonthStartDialog> createState() => _MonthStartDialogState();
}

class _MonthStartDialogState extends ConsumerState<MonthStartDialog> {
  late int _day = widget.day;
  bool _saving = false;
  bool _failed = false;

  Future<void> _save() async {
    final business = currentBusiness(ref);
    if (business == null || _day == widget.day) return Navigator.pop(context);
    final session = ref.read(sessionProvider.notifier);
    setState(() {
      _saving = true;
      _failed = false;
    });
    try {
      final change = wholeBusiness(business).rebuild((b) => b.monthStartDay = _day);
      session.businessChanged(await ref.read(accountApiProvider).updateBusiness(change));
      if (mounted) Navigator.pop(context, true);
    } catch (_) {
      if (mounted) {
        setState(() {
          _saving = false;
          _failed = true;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    return AlertDialog(
      title: Text(l.monthStartTitle),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l.monthStartHelp),
            const SizedBox(height: Space.lg),
            DropdownButtonFormField<int>(
              initialValue: _day,
              decoration: InputDecoration(labelText: l.monthStartDay),
              menuMaxHeight: 320,
              items: [for (var day = 1; day <= 28; day++) DropdownMenuItem(value: day, child: Text('$day'))],
              onChanged: _saving ? null : (day) => setState(() => _day = day ?? _day),
            ),
            const SizedBox(height: Space.md),
            Text(l.monthStartGst, style: t.bodySmall),
            if (_failed) ...[
              const SizedBox(height: Space.sm),
              Text(l.saveFailed, style: t.bodyMedium?.copyWith(color: Theme.of(context).colorScheme.error)),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: _saving ? null : () => Navigator.pop(context), child: Text(l.cancel)),
        FilledButton(onPressed: _saving ? null : _save, child: Text(l.save)),
      ],
    );
  }
}
