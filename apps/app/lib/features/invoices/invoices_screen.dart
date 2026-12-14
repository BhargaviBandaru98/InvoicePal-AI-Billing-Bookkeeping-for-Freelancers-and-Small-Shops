import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/session.dart';
import '../../domain/numbers.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../masters/master_list.dart';
import 'invoice_common.dart';

/// Screen ID `invoices.list`: bills newest first, by status, found by number or customer.
class InvoicesScreen extends ConsumerWidget {
  const InvoicesScreen({super.key});

  /// Filter chips in order: all, drafts, issued, cancelled.
  /// One chip per status, named as the badges name them; "Due" is an issued bill with nothing paid (D15).
  static const _statuses = <InvoiceStatus?>[
    null,
    InvoiceStatus.draft,
    InvoiceStatus.issued,
    InvoiceStatus.partiallyPaid,
    InvoiceStatus.paid,
    InvoiceStatus.cancelled,
  ];

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final api = ref.watch(invoiceApiProvider);
    final today = isoDate(DateTime.now());
    // The bill page saves its own changes; coming back always reloads the list.
    Future<bool> open(String path) async {
      await context.push<void>(path);
      return true;
    }

    return MasterList<Invoice>(
      reloadKey: ref.watch(ledgerChangesProvider),
      title: l.navInvoices,
      addLabel: l.newBill,
      searchHint: l.invoicesSearch,
      emptyIcon: Icons.receipt_long_outlined,
      emptyTitle: l.noInvoicesTitle,
      emptyBody: l.noInvoicesBody,
      filters: [l.filterAll, l.statusDraft, l.statusDue, l.statusPartPaid, l.statusPaid, l.statusCancelled],
      savedToast: false,
      load: ({query, required includeArchived, required filter, required offset}) async {
        final page = await api.list(status: _statuses[filter], query: query, offset: offset);
        return (rows: page.data.toList(), nextOffset: page.nextOffset);
      },
      onAdd: () => open('/app/invoices/new'),
      onOpen: (invoice) => open('/app/invoices/${invoice.id}'),
      rowBuilder: (context, invoice) => ListTile(
        title: Text(invoice.number ?? l.draftBill),
        subtitle: Text(
          [
            invoice.customer?.name ?? l.walkIn,
            formatRupees(invoice.totals.totalPaise),
            l.dueOn(showDate(invoice.dueDate)),
          ].join(' · '),
        ),
        trailing: StatusBadge(badgeFor(invoice, today)),
      ),
    );
  }
}
