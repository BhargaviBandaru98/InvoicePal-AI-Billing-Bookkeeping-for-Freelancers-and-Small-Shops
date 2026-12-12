import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/push.dart';
import '../../core/session.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../invoices/invoice_common.dart' show currentBusiness;
import '../setup/shop_fields.dart' show wholeBusiness;
import 'owner_notifications.dart';
import 'reminder_days.dart';

/// Settings: the shop's reminder schedule (FR-4.1). Every change is saved at once, like the other settings.
class ReminderSettings extends ConsumerStatefulWidget {
  const ReminderSettings({super.key});

  @override
  ConsumerState<ReminderSettings> createState() => _ReminderSettingsState();
}

class _ReminderSettingsState extends ConsumerState<ReminderSettings> {
  bool _saving = false;

  Future<void> _save(Business business, ReminderSchedule schedule) async {
    final l = AppLocalizations.of(context);
    if (schedule.daysFromDue.isEmpty) return showToast(context, l.reminderPickDay);
    final session = ref.read(sessionProvider.notifier);
    final reminders = ref.read(remindersChangedProvider.notifier);
    setState(() => _saving = true);
    try {
      final change = wholeBusiness(business).rebuild((b) => b.reminderDefaults.replace(schedule));
      session.businessChanged(await ref.read(accountApiProvider).updateBusiness(change));
      reminders.changed();
      if (mounted) showToast(context, l.settingsSaved);
    } catch (_) {
      if (mounted) showToast(context, l.saveFailed);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _notify(bool on) async {
    final l = AppLocalizations.of(context);
    final notifications = ref.read(ownerNotificationsProvider.notifier);
    setState(() => _saving = true);
    try {
      if (!on) {
        await notifications.turnOff();
      } else if (!await notifications.turnOn()) {
        if (mounted) showToast(context, l.notifyNotAllowed);
        return;
      }
      if (mounted) showToast(context, l.settingsSaved);
    } catch (_) {
      if (mounted) showToast(context, l.saveFailed);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final business = currentBusiness(ref);
    if (business == null) return const SizedBox.shrink();
    final schedule = business.reminderDefaults;
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: schedule.enabled,
            onChanged: _saving ? null : (v) => _save(business, schedule.rebuild((b) => b.enabled = v)),
            title: Text(l.remindersLabel, style: t.titleLarge),
            subtitle: Text(l.remindersSettingsHelp),
          ),
          if (schedule.enabled) ...[
            const SizedBox(height: Space.sm),
            ReminderDays(
              days: schedule.daysFromDue.toList(),
              onChanged: _saving ? null : (days) => _save(business, schedule.rebuild((b) => b.daysFromDue.replace(days))),
            ),
            if (ref.watch(pushServiceProvider) != null) ...[
              const SizedBox(height: Space.sm),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: ref.watch(ownerNotificationsProvider).value ?? false,
                onChanged: _saving ? null : _notify,
                title: Text(l.notifyLabel),
                subtitle: Text(l.notifyHelp),
              ),
            ],
          ],
        ],
      ),
    );
  }
}
