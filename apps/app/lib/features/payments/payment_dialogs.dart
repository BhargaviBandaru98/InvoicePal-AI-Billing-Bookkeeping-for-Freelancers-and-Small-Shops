import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api.dart';
import '../../core/session.dart';
import '../../core/settings.dart' show languageName;
import '../../domain/numbers.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../invoices/invoice_common.dart';

/// Payment modes, plus the adjustment (no money received) as one more choice (FR-5.2, D15).
enum _Way { cash, upi, bank, other, adjustment }

String _wayName(AppLocalizations l, _Way way) => switch (way) {
  _Way.cash => l.modeCash,
  _Way.upi => l.modeUpi,
  _Way.bank => l.modeBank,
  _Way.other => l.modeOther,
  _Way.adjustment => l.modeAdjustment,
};

PaymentMode? _modeOf(_Way way) => switch (way) {
  _Way.cash => PaymentMode.cash,
  _Way.upi => PaymentMode.upi,
  _Way.bank => PaymentMode.bank,
  _Way.other => PaymentMode.other,
  _Way.adjustment => null,
};

/// Money and a date are typed the same way in the payment and udhaar dialogs.
class _MoneyAndDate extends StatelessWidget {
  const _MoneyAndDate({required this.amount, required this.amountError, required this.date, required this.onDate});
  final TextEditingController amount;
  final String? amountError;
  final DateTime date;
  final ValueChanged<DateTime> onDate;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final today = DateTime.now();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: amount,
          autofocus: true,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: InputDecoration(labelText: l.amountLabel, errorText: amountError),
        ),
        const SizedBox(height: Space.md),
        Align(
          alignment: Alignment.centerLeft,
          child: OutlinedButton.icon(
            icon: const Icon(Icons.event),
            label: Text('${l.entryDate}: ${showDate(isoDate(date))}'),
            // Never after today (the API checks the same in India time).
            onPressed: () async {
              final picked = await showDatePicker(
                context: context,
                initialDate: date,
                firstDate: DateTime(today.year - 5),
                lastDate: today,
              );
              if (picked != null) onDate(picked);
            },
          ),
        ),
      ],
    );
  }
}

/// Records a payment or adjustment against a bill ([invoiceId]) or for a customer ([customerId]).
/// [suggestedPaise] fills the amount: what is left on the bill, or what the customer owes.
/// Pops the entry when saved.
class PaymentDialog extends ConsumerStatefulWidget {
  const PaymentDialog({super.key, this.invoiceId, this.customerId, required this.suggestedPaise});
  final String? invoiceId;
  final String? customerId;
  final int suggestedPaise;

  @override
  ConsumerState<PaymentDialog> createState() => _PaymentDialogState();
}

class _PaymentDialogState extends ConsumerState<PaymentDialog> {
  // One key per payment the owner enters: a retried Save never records the money twice.
  final _key = newIdempotencyKey();
  late final _amount = TextEditingController(text: widget.suggestedPaise > 0 ? rupeesInput(widget.suggestedPaise) : '');
  final _note = TextEditingController();
  DateTime _date = DateTime.now();
  _Way _way = _Way.cash;
  String? _amountError;
  bool _busy = false;

  @override
  void dispose() {
    _amount.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final l = AppLocalizations.of(context);
    final paise = parseRupees(_amount.text.trim());
    if (paise == null || paise <= 0) {
      setState(() => _amountError = l.amountNeeded);
      return;
    }
    setState(() {
      _amountError = null;
      _busy = true;
    });
    final note = _note.text.trim();
    try {
      final entry = await ref
          .read(paymentApiProvider)
          .record(
            _key,
            PaymentCreate(
              (b) => b
                ..customerId = widget.customerId
                ..invoiceId = widget.invoiceId
                ..kind = _way == _Way.adjustment ? PaymentCreateKindEnum.adjustment : PaymentCreateKindEnum.payment
                ..amountPaise = paise
                ..date = isoDate(_date)
                ..mode = _modeOf(_way)
                ..note = note.isEmpty ? null : note,
            ),
          );
      if (!mounted) return;
      showToast(context, l.paymentSaved);
      ref.read(ledgerChangesProvider.notifier).changed();
      Navigator.of(context).pop(entry);
    } on ApiError catch (e) {
      if (!mounted) return;
      if (e.fields.containsKey('amountPaise')) {
        setState(() => _amountError = l.amountTooMuch);
      } else {
        showToast(context, l.saveFailed);
      }
    } catch (_) {
      if (mounted) showToast(context, l.saveFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(l.recordPayment),
      content: SizedBox(
        width: 420,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _MoneyAndDate(
                amount: _amount,
                amountError: _amountError,
                date: _date,
                onDate: (d) => setState(() => _date = d),
              ),
              const SizedBox(height: Space.md),
              Wrap(
                spacing: Space.sm,
                runSpacing: Space.sm,
                children: [
                  for (final way in _Way.values)
                    ChoiceChip(
                      label: Text(_wayName(l, way)),
                      selected: _way == way,
                      onSelected: (_) => setState(() => _way = way),
                    ),
                ],
              ),
              const SizedBox(height: Space.md),
              AppTextField(controller: _note, label: l.noteOptional, maxLength: 200),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(l.closeDialog)),
        FilledButton(onPressed: _busy ? null : _save, child: Text(l.save)),
      ],
    );
  }
}

/// Credit given without a bill, with a note (FR-5.3). Pops the entry when saved.
class UdhaarDialog extends ConsumerStatefulWidget {
  const UdhaarDialog({super.key, required this.customerId});
  final String customerId;

  @override
  ConsumerState<UdhaarDialog> createState() => _UdhaarDialogState();
}

class _UdhaarDialogState extends ConsumerState<UdhaarDialog> {
  final _key = newIdempotencyKey();
  final _amount = TextEditingController();
  final _note = TextEditingController();
  DateTime _date = DateTime.now();
  String? _amountError;
  String? _noteError;
  bool _busy = false;

  @override
  void dispose() {
    _amount.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final l = AppLocalizations.of(context);
    final paise = parseRupees(_amount.text.trim());
    final note = _note.text.trim();
    setState(() {
      _amountError = paise == null || paise <= 0 ? l.amountNeeded : null;
      _noteError = note.isEmpty ? l.noteNeeded : null;
    });
    if (paise == null || paise <= 0 || note.isEmpty) return;
    setState(() => _busy = true);
    try {
      final entry = await ref
          .read(paymentApiProvider)
          .addUdhaar(
            widget.customerId,
            _key,
            UdhaarCreate(
              (b) => b
                ..amountPaise = paise
                ..date = isoDate(_date)
                ..note = note,
            ),
          );
      if (!mounted) return;
      showToast(context, l.udhaarSaved);
      ref.read(ledgerChangesProvider.notifier).changed();
      Navigator.of(context).pop(entry);
    } catch (_) {
      if (mounted) showToast(context, l.saveFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(l.addUdhaar),
      content: SizedBox(
        width: 420,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _MoneyAndDate(
                amount: _amount,
                amountError: _amountError,
                date: _date,
                onDate: (d) => setState(() => _date = d),
              ),
              const SizedBox(height: Space.md),
              TextField(
                controller: _note,
                maxLength: 200,
                decoration: InputDecoration(labelText: l.udhaarNote, errorText: _noteError),
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(l.closeDialog)),
        FilledButton(onPressed: _busy ? null : _save, child: Text(l.save)),
      ],
    );
  }
}

/// Asks for the reason, then voids the entry. Returns true when voided.
Future<bool> voidLedgerEntry(BuildContext context, WidgetRef ref, LedgerEntry entry) async {
  final l = AppLocalizations.of(context);
  final reason = await showDialog<String>(context: context, builder: (_) => const _VoidDialog());
  if (reason == null || !context.mounted) return false;
  try {
    await ref.read(paymentApiProvider).voidEntry(entry.id, reason);
    ref.read(ledgerChangesProvider.notifier).changed();
    if (context.mounted) showToast(context, l.voidedToast);
    return true;
  } catch (_) {
    if (context.mounted) showToast(context, l.saveFailed);
    return false;
  }
}

class _VoidDialog extends StatefulWidget {
  const _VoidDialog();

  @override
  State<_VoidDialog> createState() => _VoidDialogState();
}

class _VoidDialogState extends State<_VoidDialog> {
  final _reason = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(l.voidTitle),
      content: SizedBox(
        width: 420,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(l.voidBody),
            const SizedBox(height: Space.md),
            TextField(
              controller: _reason,
              maxLength: 200,
              decoration: InputDecoration(labelText: l.voidReason, errorText: _error),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(l.keepEntry)),
        FilledButton(
          onPressed: () {
            final reason = _reason.text.trim();
            if (reason.isEmpty) {
              setState(() => _error = l.reasonNeeded);
              return;
            }
            Navigator.of(context).pop(reason);
          },
          child: Text(l.voidEntry),
        ),
      ],
    );
  }
}

/// One ledger row: what it is, its date, the amount, and Void for a live payment or udhaar entry.
class LedgerEntryTile extends StatelessWidget {
  const LedgerEntryTile({super.key, required this.entry, this.onVoid, this.onOpenBill});
  final LedgerEntry entry;
  final VoidCallback? onVoid;
  final VoidCallback? onOpenBill;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = AppColors.of(context);
    final t = Theme.of(context).textTheme;
    final title = switch (entry.kind) {
      LedgerKind.bill => l.kindBill(entry.invoiceNumber ?? ''),
      LedgerKind.udhaar => l.kindUdhaar,
      LedgerKind.adjustment => l.modeAdjustment,
      _ => l.kindPayment,
    };
    final way = switch (entry.mode) {
      PaymentMode.cash => l.modeCash,
      PaymentMode.upi => l.modeUpi,
      PaymentMode.bank => l.modeBank,
      PaymentMode.other => l.modeOther,
      _ => null,
    };
    final owed = entry.kind == LedgerKind.bill || entry.kind == LedgerKind.udhaar;
    final details = [
      showDate(entry.date),
      ?way,
      if (owed && !entry.voided && entry.paidPaise > 0) l.paidSoFar(formatRupees(entry.paidPaise)),
      ?entry.note,
      if (entry.voided)
        switch (entry.voidReason?.trim()) {
          final reason? when reason.isNotEmpty => l.voidedReason(reason),
          // A bill cancelled without a reason.
          _ => l.statusCancelled,
        },
    ].join(' · ');
    final struck = entry.voided ? const TextStyle(decoration: TextDecoration.lineThrough) : null;
    return ListTile(
      onTap: entry.kind == LedgerKind.bill ? onOpenBill : null,
      title: Text(title, style: struck),
      subtitle: Text(details),
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            // Owed adds to the balance (+), money in takes from it (−).
            '${owed ? '+' : '−'} ${formatRupees(entry.amountPaise)}',
            style: t.titleSmall?.copyWith(
              color: entry.voided ? c.muted : (owed ? c.text : c.paid),
              decoration: entry.voided ? TextDecoration.lineThrough : null,
            ),
          ),
          if (onVoid != null && !entry.voided && entry.kind != LedgerKind.bill)
            IconButton(tooltip: l.voidEntry, onPressed: onVoid, icon: const Icon(Icons.remove_circle_outline)),
        ],
      ),
    );
  }
}

/// The statement (FR-5.4): pick the language, then open WhatsApp or copy the message. Fetched before the
/// tap, as the bill's Share dialog is, so the browser opens WhatsApp straight from the click.
class StatementDialog extends ConsumerStatefulWidget {
  const StatementDialog({super.key, required this.customer});
  final Customer customer;

  @override
  ConsumerState<StatementDialog> createState() => _StatementDialogState();
}

class _StatementDialogState extends ConsumerState<StatementDialog> {
  late Language _language = widget.customer.language;
  Statement? _statement;
  bool _failed = false;
  int _asked = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final asked = ++_asked;
    setState(() {
      _statement = null;
      _failed = false;
    });
    try {
      final statement = await ref.read(paymentApiProvider).statement(widget.customer.id, _language);
      if (mounted && asked == _asked) setState(() => _statement = statement);
    } catch (_) {
      if (mounted && asked == _asked) setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final statement = _statement;
    return AlertDialog(
      title: Text(l.statementTitle(widget.customer.name)),
      content: SizedBox(
        width: 420,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(l.language, style: t.titleSmall),
              const SizedBox(height: Space.sm),
              Wrap(
                spacing: Space.sm,
                children: [
                  for (final language in [Language.en, Language.hi, Language.te])
                    ChoiceChip(
                      label: Text(languageName(Locale(language.name))),
                      selected: _language == language,
                      onSelected: (_) {
                        if (_language == language) return;
                        _language = language;
                        _load();
                      },
                    ),
                ],
              ),
              const SizedBox(height: Space.md),
              Text(l.shareMessageLabel, style: t.titleSmall),
              const SizedBox(height: Space.sm),
              if (statement != null)
                SelectableText(statement.message, style: t.bodyMedium)
              else if (_failed)
                Text(l.shareFailed, style: t.bodyMedium)
              else
                const LinearProgressIndicator(),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(l.closeDialog)),
        if (_failed) TextButton(onPressed: _load, child: Text(l.tryAgain)),
        TextButton.icon(
          onPressed: statement == null
              ? null
              : () async {
                  await Clipboard.setData(ClipboardData(text: statement.message));
                  if (context.mounted) showToast(context, l.messageCopied);
                },
          icon: const Icon(Icons.copy),
          label: Text(l.copyMessage),
        ),
        FilledButton.icon(
          onPressed: statement == null ? null : () => launchUrl(Uri.parse(statement.whatsappUrl)),
          icon: const Icon(Icons.chat),
          label: Text(l.openWhatsApp),
        ),
      ],
    );
  }
}
