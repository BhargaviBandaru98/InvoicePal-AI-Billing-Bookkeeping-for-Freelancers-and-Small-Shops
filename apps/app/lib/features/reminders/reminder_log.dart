import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/session.dart';
import '../../domain/reminders.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../invoices/invoice_common.dart';
import '../masters/master_list.dart' show TagLabel;
import 'reminder_days.dart';

/// The bill's reminders, planned, sent and skipped (FR-4.5), and its own schedule (FR-4.1). Shows nothing for a
/// walk-in bill, or for a closed bill that never had one.
class ReminderLog extends ConsumerStatefulWidget {
  const ReminderLog({super.key, required this.invoiceId});
  final String invoiceId;

  @override
  ConsumerState<ReminderLog> createState() => _ReminderLogState();
}

class _ReminderLogState extends ConsumerState<ReminderLog> {
  InvoiceReminders? _log;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final log = await ref.read(reminderApiProvider).ofInvoice(widget.invoiceId);
      if (mounted) setState(() => _log = log);
    } catch (_) {
      // The bill itself still shows; only its reminders are missing.
    }
  }

  Future<void> _change(InvoiceReminders log, List<int> shopDays) async {
    final changed = await showDialog<InvoiceReminders>(
      context: context,
      builder: (_) => _ScheduleDialog(invoiceId: widget.invoiceId, own: log.own, shopDays: shopDays),
    );
    if (changed == null || !mounted) return;
    setState(() => _log = changed);
    showToast(context, AppLocalizations.of(context).saved);
    ref.read(remindersChangedProvider.notifier).changed();
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(ledgerChangesProvider, (_, _) => _load());
    ref.listen(remindersChangedProvider, (_, _) => _load());
    final shopDays = currentBusiness(ref)?.reminderDefaults.daysFromDue.toList() ?? defaultReminderDays;
    final log = _log;
    if (log == null || log.offReason == ReminderOff.noCustomer) return const SizedBox.shrink();
    final closed = log.offReason == ReminderOff.paid || log.offReason == ReminderOff.cancelled;
    if (closed && log.reminders.isEmpty) return const SizedBox.shrink();
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final why = switch (log.offReason) {
      ReminderOff.customerOff => l.remindersOffCustomer,
      ReminderOff.billOff => l.remindersOffBill,
      ReminderOff.shopOff => l.remindersOffShop,
      _ => null,
    };
    return Padding(
      padding: const EdgeInsets.only(top: Space.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(child: Text(l.remindersLabel, style: t.titleMedium)),
              if (!closed && log.offReason != ReminderOff.customerOff)
                TextButton(onPressed: () => _change(log, shopDays), child: Text(l.remindersChange)),
            ],
          ),
          if (why != null) Text(why, style: t.bodyMedium),
          if (log.reminders.isNotEmpty) ...[
            const SizedBox(height: Space.sm),
            AppCard(
              padding: EdgeInsets.zero,
              child: Column(
                children: [
                  for (final (i, reminder) in log.reminders.indexed) ...[
                    if (i > 0) const Divider(height: 1),
                    _tile(context, l, reminder),
                  ],
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _tile(BuildContext context, AppLocalizations l, InvoiceReminder reminder) {
    final at = reminder.recordedAt?.toLocal();
    return ListTile(
      title: Text(reminderDayLabel(l, reminder.daysFromDue)),
      subtitle: Text(showDate(at == null ? reminder.date : isoDate(at))),
      trailing: reminder.status == ReminderStatus.due
          ? TextButton(onPressed: () => context.push('/app/invoices/reminders'), child: Text(l.reminderOpenList))
          : TagLabel(switch (reminder.status) {
              ReminderStatus.sent => l.reminderSent,
              ReminderStatus.skipped => l.reminderSkipped,
              ReminderStatus.missed => l.reminderMissed,
              _ => l.reminderPlanned,
            }),
    );
  }
}

enum _Choice { shop, own, none }

/// The shop's days, other days for this bill, or no reminders. Returns the bill's reminders once saved.
class _ScheduleDialog extends ConsumerStatefulWidget {
  const _ScheduleDialog({required this.invoiceId, required this.own, required this.shopDays});
  final String invoiceId;
  final ReminderSchedule? own;
  final List<int> shopDays;

  @override
  ConsumerState<_ScheduleDialog> createState() => _ScheduleDialogState();
}

class _ScheduleDialogState extends ConsumerState<_ScheduleDialog> {
  late _Choice _choice = switch (widget.own) {
    null => _Choice.shop,
    final own => own.enabled ? _Choice.own : _Choice.none,
  };
  late List<int> _days = widget.own?.daysFromDue.toList() ?? widget.shopDays;
  bool _saving = false;

  Future<void> _save() async {
    // "No reminders" keeps the days, and the API asks for at least one.
    final days = _days.isEmpty ? widget.shopDays : _days;
    setState(() => _saving = true);
    try {
      final log = await ref
          .read(reminderApiProvider)
          .change(
            widget.invoiceId,
            _choice == _Choice.shop
                ? null
                : ReminderSchedule(
                    (b) => b
                      ..enabled = _choice == _Choice.own
                      ..daysFromDue.replace(days),
                  ),
          );
      if (mounted) Navigator.of(context).pop(log);
    } catch (_) {
      if (!mounted) return;
      setState(() => _saving = false);
      showToast(context, AppLocalizations.of(context).saveFailed);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final noDays = _choice == _Choice.own && _days.isEmpty;
    return AlertDialog(
      title: Text(l.remindersForBill),
      content: SizedBox(
        width: 420,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              ChoiceChips<_Choice>(
                options: {
                  _Choice.shop: l.remindersAsShop,
                  _Choice.own: l.remindersOwnDays,
                  _Choice.none: l.remindersNone,
                },
                selected: _choice,
                onSelected: (v) => setState(() => _choice = v),
              ),
              if (_choice == _Choice.own) ...[
                const SizedBox(height: Space.lg),
                ReminderDays(days: _days, onChanged: (v) => setState(() => _days = v)),
                if (noDays) ...[
                  const SizedBox(height: Space.sm),
                  Text(l.reminderPickDay, style: t.bodySmall?.copyWith(color: Theme.of(context).colorScheme.error)),
                ],
              ],
            ],
          ),
        ),
      ),
      actions: [
        TextButton(onPressed: _saving ? null : () => Navigator.of(context).pop(), child: Text(l.cancel)),
        FilledButton(onPressed: _saving || noDays ? null : _save, child: Text(l.save)),
      ],
    );
  }
}
