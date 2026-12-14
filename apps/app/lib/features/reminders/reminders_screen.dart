import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api.dart';
import '../../core/session.dart';
import '../../domain/numbers.dart';
import '../../domain/reminders.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../invoices/invoice_common.dart';

/// The clock and the way to open WhatsApp. Widget tests replace both.
final nowProvider = Provider<DateTime Function()>((_) => DateTime.now);
final openLinkProvider = Provider<Future<bool> Function(Uri)>(
  (_) =>
      (url) => launchUrl(url),
);

/// Screen ID `reminders.list`: the payment reminders to send now (FR-4.2, D25). One tap opens WhatsApp with the
/// message ready and records it as sent.
class RemindersScreen extends ConsumerStatefulWidget {
  const RemindersScreen({super.key});

  @override
  ConsumerState<RemindersScreen> createState() => _RemindersScreenState();
}

class _RemindersScreenState extends ConsumerState<RemindersScreen> {
  List<DueReminder>? _due;
  bool _failed = false;

  /// The bill whose reminder is being recorded.
  String? _busy;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _failed = false);
    try {
      final due = await ref.read(reminderApiProvider).due();
      if (mounted) setState(() => _due = due.data.toList());
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  Future<void> _send(DueReminder reminder) async {
    if (!isReminderTime(ref.read(nowProvider)())) {
      setState(() {}); // 8 pm passed while the list was open.
      return;
    }
    // Before any wait: a browser blocks a new tab opened after waiting.
    final opening = ref.read(openLinkProvider)(Uri.parse(reminder.whatsappUrl));
    setState(() => _busy = reminder.invoiceId);
    final opened = await opening.catchError((_) => false);
    if (!mounted) return;
    if (!opened) {
      setState(() => _busy = null);
      showToast(context, AppLocalizations.of(context).whatsappNotOpened);
      return;
    }
    await _record(reminder, ReminderRecord.sent);
  }

  Future<void> _record(DueReminder reminder, ReminderRecord status) async {
    final l = AppLocalizations.of(context);
    setState(() => _busy = reminder.invoiceId);
    try {
      await ref.read(reminderApiProvider).record(reminder.invoiceId, reminder.daysFromDue, status);
      if (!mounted) return;
      setState(() => _due = [...?_due?.where((r) => r.invoiceId != reminder.invoiceId)]);
      showToast(context, status == ReminderRecord.sent ? l.reminderSentToast : l.reminderSkippedToast);
      ref.read(remindersChangedProvider.notifier).changed();
    } on ApiError catch (e) {
      if (!mounted) return;
      showToast(context, e.code == 'quiet_hours' ? l.reminderHours : l.saveFailed);
      // Paid or changed in the meantime: show what is due now.
      if (e.code == 'invalid_state') await _load();
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    // Payments, cancelled bills and changed schedules change what is due.
    ref.listen(ledgerChangesProvider, (_, _) => _load());
    ref.listen(remindersChangedProvider, (_, _) => _load());
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final phone = screenSizeOf(context) == ScreenSize.phone;
    final open = isReminderTime(ref.watch(nowProvider)());
    final due = _due;
    return SingleChildScrollView(
      padding: EdgeInsets.all(phone ? Space.lg : Space.xxl - 4),
      child: Align(
        alignment: Alignment.topLeft,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 860),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  IconButton(
                    onPressed: () => context.canPop() ? context.pop() : context.go('/app'),
                    icon: const BackButtonIcon(),
                    tooltip: l.back,
                  ),
                  const SizedBox(width: Space.sm),
                  Expanded(child: Text(l.remindersTitle, style: phone ? t.headlineSmall : t.headlineMedium)),
                ],
              ),
              const SizedBox(height: Space.lg),
              if (_failed)
                EmptyState(
                  icon: Icons.cloud_off_outlined,
                  title: l.loadFailed,
                  body: '',
                  action: TextButton(onPressed: _load, child: Text(l.tryAgain)),
                )
              else if (due == null)
                const Skeleton()
              else if (due.isEmpty)
                EmptyState(icon: Icons.notifications_none, title: l.noRemindersTitle, body: l.noRemindersBody)
              else ...[
                Text(open ? l.remindersHint : l.reminderHours, style: t.bodyMedium),
                for (final reminder in due) ...[
                  const SizedBox(height: Space.md),
                  _DueCard(
                    key: ValueKey(reminder.invoiceId),
                    reminder: reminder,
                    onSend: open && _busy == null ? () => _send(reminder) : null,
                    onSkip: _busy == null ? () => _record(reminder, ReminderRecord.skipped) : null,
                  ),
                ],
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _DueCard extends StatelessWidget {
  const _DueCard({super.key, required this.reminder, required this.onSend, required this.onSkip});
  final DueReminder reminder;
  final VoidCallback? onSend;
  final VoidCallback? onSkip;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('${reminder.customerName} · ${formatRupees(reminder.amountPaise)}', style: t.titleMedium),
          Text(
            [
              reminder.invoiceNumber,
              l.dueOn(showDate(reminder.dueDate)),
              if (!reminder.hasWhatsapp) l.reminderNoNumber,
            ].join(' · '),
            style: t.bodyMedium,
          ),
          const SizedBox(height: Space.sm),
          Wrap(
            alignment: WrapAlignment.end,
            spacing: Space.sm,
            runSpacing: Space.sm,
            children: [
              TextButton(onPressed: () => context.push('/app/invoices/${reminder.invoiceId}'), child: Text(l.openBill)),
              TextButton(onPressed: onSkip, child: Text(l.reminderSkip)),
              FilledButton.icon(onPressed: onSend, icon: const Icon(Icons.chat), label: Text(l.reminderSend)),
            ],
          ),
        ],
      ),
    );
  }
}
