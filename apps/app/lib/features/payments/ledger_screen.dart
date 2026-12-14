import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/session.dart';
import '../../domain/numbers.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../invoices/invoice_common.dart';
import '../masters/customers_screen.dart' show CustomerForm;
import 'payment_dialogs.dart';

/// "Owes ₹436.00", "Advance ₹78.00" or "Nothing due" (FR-5.4).
String balanceText(AppLocalizations l, int balancePaise) => balancePaise > 0
    ? l.balanceDue(formatRupees(balancePaise))
    : balancePaise < 0
    ? l.balanceAdvance(formatRupees(-balancePaise))
    : l.balanceClear;

/// Screen ID `customers.ledger`: one customer's udhaar ledger (FR-5.1 to FR-5.4, D15).
class LedgerScreen extends ConsumerStatefulWidget {
  const LedgerScreen({super.key, required this.customerId});
  final String customerId;

  @override
  ConsumerState<LedgerScreen> createState() => _LedgerScreenState();
}

class _LedgerScreenState extends ConsumerState<LedgerScreen> {
  Customer? _customer;
  Ledger? _ledger;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _failed = false);
    try {
      final results = await Future.wait([
        ref.read(masterApiProvider).getCustomer(widget.customerId),
        ref.read(paymentApiProvider).ledger(widget.customerId),
      ]);
      if (!mounted) return;
      setState(() {
        _customer = results[0] as Customer;
        _ledger = results[1] as Ledger;
      });
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    // Payments, udhaar and voids, here or on a bill, change the balance.
    ref.listen(ledgerChangesProvider, (_, _) => _load());
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final c = AppColors.of(context);
    final phone = screenSizeOf(context) == ScreenSize.phone;
    final customer = _customer;
    final ledger = _ledger;
    final Widget body;
    if (_failed) {
      body = EmptyState(
        icon: Icons.cloud_off_outlined,
        title: l.loadFailed,
        body: '',
        action: TextButton(onPressed: _load, child: Text(l.tryAgain)),
      );
    } else if (customer == null || ledger == null) {
      body = const Column(
        children: [
          Skeleton(),
          SizedBox(height: Space.md),
          Skeleton(),
        ],
      );
    } else {
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: Space.sm,
            children: [
              IconButton(
                onPressed: () => context.canPop() ? context.pop() : context.go('/app/customers'),
                icon: const BackButtonIcon(),
                tooltip: l.back,
              ),
              Text(customer.name, style: phone ? t.headlineSmall : t.headlineMedium),
              TextButton.icon(
                icon: const Icon(Icons.edit_outlined),
                label: Text(l.editCustomer),
                onPressed: () async {
                  final saved = await showAppSheet<bool>(context, builder: (_) => CustomerForm(customer: customer));
                  if (saved != true || !context.mounted) return;
                  showToast(context, l.saved);
                  await _load();
                },
              ),
            ],
          ),
          const SizedBox(height: Space.lg),
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  balanceText(l, ledger.balancePaise),
                  style: t.headlineSmall?.copyWith(color: ledger.balancePaise > 0 ? c.due : c.paid),
                ),
                if (ledger.oldestUnpaidDate case final date?) Text(l.unpaidSince(showDate(date)), style: t.bodyMedium),
              ],
            ),
          ),
          const SizedBox(height: Space.md),
          Wrap(
            alignment: WrapAlignment.end,
            spacing: Space.sm,
            runSpacing: Space.sm,
            children: [
              OutlinedButton.icon(
                icon: const Icon(Icons.add),
                label: Text(l.addUdhaar),
                onPressed: () => showDialog<LedgerEntry>(
                  context: context,
                  builder: (_) => UdhaarDialog(customerId: customer.id),
                ),
              ),
              if (ledger.balancePaise > 0)
                OutlinedButton.icon(
                  icon: const Icon(Icons.share),
                  label: Text(l.shareStatement),
                  onPressed: () => showDialog<void>(
                    context: context,
                    builder: (_) => StatementDialog(customer: customer),
                  ),
                ),
              FilledButton.icon(
                icon: const Icon(Icons.payments_outlined),
                label: Text(l.recordPayment),
                onPressed: () => showDialog<LedgerEntry>(
                  context: context,
                  builder: (_) => PaymentDialog(
                    customerId: customer.id,
                    suggestedPaise: ledger.balancePaise > 0 ? ledger.balancePaise : 0,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: Space.lg),
          Text(l.ledgerHeading, style: t.titleMedium),
          const SizedBox(height: Space.sm),
          AppCard(
            padding: EdgeInsets.zero,
            child: ledger.entries.isEmpty
                ? EmptyState(icon: Icons.menu_book_outlined, title: l.noLedgerEntries, body: '')
                : Column(
                    children: [
                      for (final (i, entry) in ledger.entries.indexed) ...[
                        if (i > 0) const Divider(height: 1),
                        LedgerEntryTile(
                          entry: entry,
                          onOpenBill: () => context.push('/app/invoices/${entry.invoiceId}'),
                          onVoid: () => voidLedgerEntry(context, ref, entry),
                        ),
                      ],
                    ],
                  ),
          ),
        ],
      );
    }
    return SingleChildScrollView(
      padding: EdgeInsets.all(phone ? Space.lg : Space.xxl - 4),
      child: Align(
        alignment: Alignment.topLeft,
        child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 860), child: body),
      ),
    );
  }
}
