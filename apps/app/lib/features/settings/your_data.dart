import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/api.dart';
import '../../core/files.dart';
import '../../core/session.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../invoices/invoice_common.dart' show isoDate, showDate;
import '../setup/shop_fields.dart' show wholeBusiness;

/// How long bills are kept (D36), for setup and Settings.
Map<KeepBills, String> keepBillsOptions(AppLocalizations l) => {
  KeepBills.eightYears: l.keepBills8,
  KeepBills.tenYears: l.keepBills10,
  KeepBills.always: l.keepBillsAlways,
};

/// The owner's own number of years (D36): what the API takes.
const _yearsMin = 8, _yearsMax = 50;

/// Settings: how long bills are kept, a copy of everything, and deleting the account (D36).
class YourData extends ConsumerStatefulWidget {
  const YourData({super.key, required this.business, required this.deletionDate});
  final Business business;
  final String? deletionDate;

  @override
  ConsumerState<YourData> createState() => _YourDataState();
}

class _YourDataState extends ConsumerState<YourData> {
  bool _saving = false;
  bool _downloading = false;

  Future<bool> _confirm(String title, List<String> body, String action) async {
    final l = AppLocalizations.of(context);
    final yes = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text(title),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            spacing: Space.md,
            children: [for (final text in body) Text(text)],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialog, false), child: Text(l.cancel)),
          FilledButton(onPressed: () => Navigator.pop(dialog, true), child: Text(action)),
        ],
      ),
    );
    return yes ?? false;
  }

  Future<void> _ownYears() async {
    final l = AppLocalizations.of(context);
    final years = await showDialog<int>(
      context: context,
      builder: (_) => NumberDialog(title: l.keepBillsOwn, min: _yearsMin, max: _yearsMax, help: l.keepBillsWhy),
    );
    // Saved with "always", so an older app that knows no own years deletes nothing.
    if (years != null && mounted) await _keep(KeepBills.always, years);
  }

  /// Years for comparing; "always" is longer than any number.
  static int _length(KeepBills choice, int? years) =>
      years ??
      switch (choice) {
        KeepBills.eightYears => 8,
        KeepBills.tenYears => 10,
        _ => 1000,
      };

  Future<void> _keep(KeepBills choice, [int? years]) async {
    final l = AppLocalizations.of(context);
    final now = widget.business;
    if (choice == now.keepBills && years == now.keepBillsYears) return;
    final label = years == null ? keepBillsOptions(l)[choice]! : l.keepBillsYears('$years');
    // A shorter time deletes bills for good, so one wrong tap must not do it.
    if (_length(choice, years) < _length(now.keepBills, now.keepBillsYears) &&
        !await _confirm(label, [l.keepBillsHelp], l.save)) {
      return;
    }
    if (!mounted) return;
    final session = ref.read(sessionProvider.notifier);
    setState(() => _saving = true);
    try {
      final change = wholeBusiness(widget.business).rebuild(
        (b) => b
          ..keepBills = choice
          ..keepBillsYears = years,
      );
      session.businessChanged(await ref.read(accountApiProvider).updateBusiness(change));
      if (mounted) showToast(context, l.settingsSaved);
    } catch (_) {
      if (mounted) showToast(context, l.saveFailed);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _download() async {
    final l = AppLocalizations.of(context);
    setState(() => _downloading = true);
    try {
      final bytes = await ref.read(accountApiProvider).exportBusiness();
      await ref.read(saveFileProvider)(bytes, 'invoicepal-${isoDate(DateTime.now())}.zip', 'application/zip');
    } on ApiError catch (e) {
      if (mounted) showToast(context, e.code == 'rate_limited' ? l.downloadDataLimit : l.downloadDataFailed);
    } finally {
      if (mounted) setState(() => _downloading = false);
    }
  }

  Future<void> _delete() async {
    final l = AppLocalizations.of(context);
    if (!await _confirm(l.deleteAccountTitle, [l.deleteAccountBody, l.deleteAccountFirst], l.deleteAccount)) return;
    if (!mounted) return;
    final session = ref.read(sessionProvider.notifier);
    setState(() => _saving = true);
    try {
      session.sessionChanged(await ref.read(accountApiProvider).requestDeletion());
    } on ApiError {
      if (mounted) showToast(context, l.saveFailed);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final c = AppColors.of(context);
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(l.yourData, style: t.titleLarge),
          const SizedBox(height: Space.lg),
          Text(l.keepBillsTitle, style: t.bodyMedium),
          const SizedBox(height: Space.sm),
          ChoiceChips<KeepBills>(
            options: keepBillsOptions(l),
            selected: widget.business.keepBillsYears == null ? widget.business.keepBills : null,
            onSelected: (v) => _saving ? null : _keep(v),
          ),
          const SizedBox(height: Space.sm),
          ChoiceChip(
            label: Text(switch (widget.business.keepBillsYears) {
              null => l.keepBillsOwn,
              final years => l.keepBillsYears('$years'),
            }),
            selected: widget.business.keepBillsYears != null,
            showCheckmark: false,
            onSelected: (_) => _saving ? null : _ownYears(),
          ),
          const SizedBox(height: Space.sm),
          Text(l.keepBillsHelp, style: t.bodySmall?.copyWith(color: c.muted)),
          const SizedBox(height: Space.xl),
          OutlinedButton.icon(
            onPressed: _downloading ? null : _download,
            icon: _downloading
                ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.download_outlined),
            label: Text(l.downloadData),
          ),
          const SizedBox(height: Space.sm),
          Text(l.downloadDataHint, style: t.bodySmall?.copyWith(color: c.muted)),
          const SizedBox(height: Space.xl),
          if (widget.deletionDate case final date?)
            DeletionNotice(date: date)
          else
            TextButton.icon(
              onPressed: _saving ? null : _delete,
              style: TextButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error),
              icon: const Icon(Icons.delete_outline),
              label: Text(l.deleteAccount),
            ),
        ],
      ),
    );
  }
}

/// The day the account is deleted, with the way back. Shown in Settings and on the Dashboard.
class DeletionNotice extends ConsumerStatefulWidget {
  const DeletionNotice({super.key, required this.date});
  final String date;

  @override
  ConsumerState<DeletionNotice> createState() => _DeletionNoticeState();
}

class _DeletionNoticeState extends ConsumerState<DeletionNotice> {
  bool _saving = false;

  Future<void> _keep() async {
    final l = AppLocalizations.of(context);
    final messenger = ScaffoldMessenger.of(context);
    final session = ref.read(sessionProvider.notifier);
    setState(() => _saving = true);
    try {
      final kept = await ref.read(accountApiProvider).cancelDeletion();
      messenger.showSnackBar(SnackBar(content: Text(l.accountKept), duration: const Duration(seconds: 3)));
      session.sessionChanged(kept);
    } on ApiError {
      if (mounted) showToast(context, l.saveFailed);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          l.deletionOn(showDate(widget.date)),
          style: t.titleMedium?.copyWith(color: Theme.of(context).colorScheme.error),
        ),
        const SizedBox(height: Space.sm),
        Text(l.deletionHint, style: t.bodyMedium),
        const SizedBox(height: Space.md),
        FilledButton(onPressed: _saving ? null : _keep, child: Text(l.keepAccount)),
      ],
    );
  }
}
