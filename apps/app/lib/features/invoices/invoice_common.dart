import 'dart:async';
import 'dart:math';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/session.dart';
import '../../domain/invoice_maths.dart' as maths;
import '../../domain/numbers.dart';
import '../../domain/states.dart';
import '../../domain/units.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';

/// Days from today to the due date of a new bill (decided with the owner: 7, changeable per bill).
const defaultDueDays = 7;

const _keyChars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/// A new Idempotency-Key for one new bill: 32 random letters and digits.
String newIdempotencyKey() {
  final random = Random.secure();
  return List.generate(32, (_) => _keyChars[random.nextInt(_keyChars.length)]).join();
}

/// A date as YYYY-MM-DD (the device's calendar day; the API dates the bill in India on Issue).
String isoDate(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// "2026-12-18" → "18-12-2026": Indian date format in every language (FR-8.3).
String showDate(String iso) => '${iso.substring(8, 10)}-${iso.substring(5, 7)}-${iso.substring(0, 4)}';

/// "36" from StateCode.n36.
String stateCodeText(StateCode code) => code.name.substring(1);

String stateLabel(BuildContext context, StateCode code) {
  final state = indianStates.where((s) => s.code == stateCodeText(code)).firstOrNull;
  return state == null ? stateCodeText(code) : stateName(state, Localizations.localeOf(context).languageCode);
}

/// What the bill is called (D28): GST law's bill of supply is only for registered shops.
String docTypeName(AppLocalizations l, GstType gstType) => switch (gstType) {
  GstType.regular => l.docTaxInvoice,
  GstType.composition => l.docBillOfSupply,
  _ => l.docBill,
};

/// Issued bills past their due date show as overdue.
BadgeStatus badgeFor(Invoice invoice, String today) => switch (invoice.status) {
  InvoiceStatus.draft => BadgeStatus.draft,
  InvoiceStatus.cancelled => BadgeStatus.cancelled,
  InvoiceStatus.paid => BadgeStatus.paid,
  InvoiceStatus.partiallyPaid => BadgeStatus.partPaid,
  _ => invoice.dueDate.compareTo(today) < 0 ? BadgeStatus.overdue : BadgeStatus.due,
};

/// The business from the session (always there inside the app: the gate sends owners to setup first).
Business? currentBusiness(WidgetRef ref) => switch (ref.watch(sessionProvider)) {
  SignedIn(:final session) => session.business,
  _ => null,
};

/// Only a regular business sees GST in the app; the others may not charge it (D28).
bool chargesGst(Business? business) => business?.gstType == GstType.regular;

/// GST is charged only by a regular business, IGST only when the place of supply is another state.
maths.Supply supplyFor(Business business, StateCode placeOfSupply) =>
    (chargesGst: chargesGst(business), interState: placeOfSupply != business.stateCode);

/// Taxable value, CGST + SGST or IGST, round-off and total (FR-2.6); no tax rows on a bill without GST (D28).
class TotalsCard extends StatelessWidget {
  const TotalsCard({super.key, required this.totals, required this.taxed, required this.interState});
  final maths.Totals totals;
  final bool taxed;
  final bool interState;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    Widget row(String label, int paise, {bool big = false}) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        children: [
          Expanded(child: Text(label, style: big ? t.titleMedium : t.bodyMedium)),
          Text(
            formatRupees(paise),
            style: (big ? t.titleLarge : t.bodyMedium)?.copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
          ),
        ],
      ),
    );
    return AppCard(
      child: Column(
        children: [
          if (taxed) ...[
            row(l.taxableValue, totals.taxablePaise),
            if (interState)
              row('IGST', totals.igstPaise)
            else ...[
              row('CGST', totals.cgstPaise),
              row('SGST', totals.sgstPaise),
            ],
          ],
          if (totals.roundOffPaise != 0) row(l.roundOff, totals.roundOffPaise),
          if (taxed || totals.roundOffPaise != 0) const Divider(),
          row(l.grandTotal, totals.totalPaise, big: true),
        ],
      ),
    );
  }
}

/// The totals the API sent, in the shape the card takes.
maths.Totals totalsOf(InvoiceTotals t) => (
  taxablePaise: t.taxablePaise,
  cgstPaise: t.cgstPaise,
  sgstPaise: t.sgstPaise,
  igstPaise: t.igstPaise,
  subtotalPaise: t.subtotalPaise,
  roundOffPaise: t.roundOffPaise,
  totalPaise: t.totalPaise,
);

/// What a picker returns: [walkIn] when the owner chose no customer.
typedef CustomerChoice = ({Customer? customer, bool walkIn});

/// Search and choose a customer, or a walk-in sale. Null when the sheet is closed.
Future<CustomerChoice?> pickCustomer(BuildContext context) => showAppSheet<CustomerChoice>(
  context,
  builder: (sheet) => Consumer(
    builder: (context, ref, _) {
      final l = AppLocalizations.of(context);
      final api = ref.read(masterApiProvider);
      return _PickerList<Customer>(
        title: l.chooseCustomer,
        hint: l.searchCustomers,
        load: (q) async => (await api.listCustomers(query: q)).data.toList(),
        leading: ListTile(
          leading: const Icon(Icons.storefront_outlined),
          title: Text(l.walkIn),
          subtitle: Text(l.walkInHint),
          onTap: () => Navigator.of(sheet).pop((customer: null, walkIn: true)),
        ),
        row: (c) => ListTile(
          title: Text(c.name),
          subtitle: Text(stateLabel(context, c.stateCode)),
          onTap: () => Navigator.of(sheet).pop((customer: c, walkIn: false)),
        ),
      );
    },
  ),
);

/// Search and choose an item. Null when the sheet is closed.
Future<Item?> pickItem(BuildContext context) => showAppSheet<Item>(
  context,
  builder: (sheet) => Consumer(
    builder: (context, ref, _) {
      final l = AppLocalizations.of(context);
      final api = ref.read(masterApiProvider);
      return _PickerList<Item>(
        title: l.chooseItem,
        hint: l.searchItems,
        load: (q) async => (await api.listItems(query: q)).data.toList(),
        row: (i) => ListTile(
          title: Text(i.name),
          subtitle: Text(
            [
              l.pricePerUnit(formatRupees(i.ratePaise), unitName(l, i.unit)),
              if (chargesGst(currentBusiness(ref))) 'GST ${formatGstRate(i.gstRate)}',
            ].join(' · '),
          ),
          onTap: () => Navigator.of(sheet).pop(i),
        ),
      );
    },
  ),
);

class _PickerList<T> extends StatefulWidget {
  const _PickerList({required this.title, required this.hint, required this.load, required this.row, this.leading});
  final String title;
  final String hint;
  final Future<List<T>> Function(String? query) load;
  final Widget Function(T row) row;
  final Widget? leading;

  @override
  State<_PickerList<T>> createState() => _PickerListState<T>();
}

class _PickerListState<T> extends State<_PickerList<T>> {
  final _search = TextEditingController();
  Timer? _debounce;
  List<T>? _rows;
  bool _failed = false;
  int _generation = 0;

  @override
  void initState() {
    super.initState();
    _reload();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _reload() async {
    final generation = ++_generation;
    final q = _search.text.trim();
    try {
      final rows = await widget.load(q.isEmpty ? null : q);
      if (mounted && generation == _generation) {
        setState(() {
          _rows = rows;
          _failed = false;
        });
      }
    } catch (_) {
      if (mounted && generation == _generation) setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final rows = _rows;
    return SizedBox(
      height: min(MediaQuery.sizeOf(context).height * 0.75, 560),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(widget.title, style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: Space.md),
          TextField(
            controller: _search,
            autofocus: true,
            decoration: InputDecoration(prefixIcon: const Icon(Icons.search), hintText: widget.hint),
            onChanged: (_) {
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 300), _reload);
            },
          ),
          const SizedBox(height: Space.sm),
          Expanded(
            child: _failed
                ? EmptyState(
                    icon: Icons.cloud_off_outlined,
                    title: l.loadFailed,
                    body: '',
                    action: TextButton(onPressed: _reload, child: Text(l.tryAgain)),
                  )
                : rows == null
                ? const Center(child: CircularProgressIndicator())
                : ListView(
                    children: [
                      ?widget.leading,
                      for (final r in rows) widget.row(r),
                      if (rows.isEmpty && _search.text.trim().isNotEmpty)
                        Padding(padding: const EdgeInsets.all(Space.lg), child: Text(l.noMatches(_search.text.trim()))),
                    ],
                  ),
          ),
        ],
      ),
    );
  }
}
