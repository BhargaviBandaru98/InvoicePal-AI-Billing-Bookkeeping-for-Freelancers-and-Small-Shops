import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api.dart';
import '../../core/files.dart';
import '../../core/session.dart';
import '../../core/settings.dart' show languageName;
import '../../domain/invoice_maths.dart' as maths;
import '../../domain/measures.dart';
import '../../domain/numbers.dart';
import '../../domain/units.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../capture/review.dart';
import '../expenses/expense_form.dart' show expenseModeName;
import '../masters/master_list.dart' show TagLabel;
import '../payments/payment_dialogs.dart';
import '../reminders/reminder_log.dart';
import 'invoice_common.dart';

/// Screen IDs `invoices.new` (no [id]) and `invoices.detail`. A draft opens in the editor
/// (FR-1.5); an issued or cancelled bill opens read-only (FR-2.9). Confirm turns the editor into
/// the issued bill in place. A draft the Ledger agent made shows what to check (FR-1.4, D21).
class InvoiceScreen extends ConsumerStatefulWidget {
  const InvoiceScreen({super.key, this.id});
  final String? id;

  @override
  ConsumerState<InvoiceScreen> createState() => _InvoiceScreenState();
}

class _InvoiceScreenState extends ConsumerState<InvoiceScreen> {
  Invoice? _invoice;
  Capture? _capture;
  late bool _loading = widget.id != null;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    if (widget.id != null) _load();
  }

  /// A payment, udhaar or void (here, on the ledger or in another tab) can change this bill's status and paid
  /// amount: fetch it again without the loading skeleton.
  Future<void> _refresh() async {
    final shown = _invoice;
    if (shown == null || shown.status == InvoiceStatus.draft) return;
    try {
      final invoice = await ref.read(invoiceApiProvider).get(shown.id);
      if (mounted) setState(() => _invoice = invoice);
    } catch (_) {
      if (mounted) showToast(context, AppLocalizations.of(context).loadFailed);
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _failed = false;
    });
    try {
      final invoice = await ref.read(invoiceApiProvider).get(widget.id!);
      Capture? capture;
      if (invoice.status == InvoiceStatus.draft && invoice.captureId != null) {
        try {
          capture = await ref.read(captureApiProvider).get(invoice.captureId!);
        } catch (_) {
          // The draft still opens; only the highlights are missing.
        }
      }
      if (mounted) {
        setState(() {
          _invoice = invoice;
          _capture = capture;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(ledgerChangesProvider, (_, _) => _refresh());
    final l = AppLocalizations.of(context);
    final phone = screenSizeOf(context) == ScreenSize.phone;
    final invoice = _invoice;
    final Widget body;
    if (_loading) {
      body = const Column(
        children: [
          Skeleton(),
          SizedBox(height: Space.md),
          Skeleton(),
          SizedBox(height: Space.md),
          Skeleton(),
        ],
      );
    } else if (_failed) {
      body = EmptyState(
        icon: Icons.cloud_off_outlined,
        title: l.loadFailed,
        body: '',
        action: TextButton(onPressed: _load, child: Text(l.tryAgain)),
      );
    } else if (invoice == null || invoice.status == InvoiceStatus.draft) {
      body = _Editor(draft: invoice, capture: _capture, onChanged: (i) => setState(() => _invoice = i));
    } else {
      body = _Detail(invoice: invoice, onChanged: (i) => setState(() => _invoice = i));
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

/// Back to the bills list, also when the page was opened from a link.
void _back(BuildContext context) => context.canPop() ? context.pop() : context.go('/app/invoices');

Widget _header(BuildContext context, String title, List<Widget> extra) {
  final t = Theme.of(context).textTheme;
  final phone = screenSizeOf(context) == ScreenSize.phone;
  return Wrap(
    crossAxisAlignment: WrapCrossAlignment.center,
    spacing: Space.sm,
    runSpacing: Space.sm,
    children: [
      IconButton(
        onPressed: () => _back(context),
        icon: const BackButtonIcon(),
        tooltip: AppLocalizations.of(context).back,
      ),
      Text(title, style: phone ? t.headlineSmall : t.headlineMedium),
      ...extra,
    ],
  );
}

String _discountText(Discount? d) => switch (d) {
  null => '',
  Discount(kind: DiscountKindEnum.percent) => formatGstRate(d.value),
  _ => rupeesInput(d.value),
};

/// "10" → ₹10 off; "5%" → 5% off; empty → none. Null result means the text is not valid.
({maths.LineDiscount? discount})? _parseDiscount(String text) {
  final t = text.trim();
  if (t.isEmpty) return (discount: null);
  if (t.endsWith('%')) {
    final rate = parseGstRate(t.substring(0, t.length - 1).trim());
    return rate == null || rate > 10000 ? null : (discount: (kind: maths.DiscountKind.percent, value: rate));
  }
  final paise = parseRupees(t);
  return paise == null ? null : (discount: (kind: maths.DiscountKind.amount, value: paise));
}

/// One bill line being edited. Name, unit, HSN and GST rate come from the item; qty, rate and discount are typed.
class _Line {
  _Line({
    required this.itemId,
    required this.name,
    required this.hsnSac,
    required this.unit,
    required this.rateIncludesTax,
    required this.gstRate,
    required int qty,
    required int ratePaise,
    required Discount? discount,
    Unit? typedUnit,
  }) : typedUnit = typedUnit ?? unit,
       qty = TextEditingController(text: formatQuantity(quantityIn(qty, unit, typedUnit ?? unit)!)),
       rate = TextEditingController(text: rupeesInput(ratePaise)),
       discount = TextEditingController(text: _discountText(discount));

  _Line.fromItem(Item i)
    : this(
        itemId: i.id,
        name: i.name,
        hsnSac: i.hsnSac,
        unit: i.unit,
        rateIncludesTax: i.rateIncludesTax,
        gstRate: i.gstRate,
        qty: 1000,
        ratePaise: i.ratePaise,
        discount: null,
      );

  _Line.fromInvoice(InvoiceLine l)
    : this(
        itemId: l.itemId,
        name: l.name,
        hsnSac: l.hsnSac,
        unit: l.unit,
        rateIncludesTax: l.rateIncludesTax,
        gstRate: l.gstRate,
        qty: l.qty,
        ratePaise: l.ratePaise,
        discount: l.discount,
        // "200 g" reads better than "0.2 kg".
        typedUnit: l.qty < 1000 ? measureOf(l.unit)?.small : null,
      );

  final String? itemId;
  final String name;
  final String? hsnSac;
  final Unit unit;
  final bool rateIncludesTax;
  final int gstRate;
  /// For a weight or volume: the unit the quantity is typed in, and what the price is for. Saved in [unit].
  Unit typedUnit;
  late PriceFor priceFor = measureOf(unit)?.small == unit ? PriceFor.small : PriceFor.big;
  final TextEditingController qty;
  final TextEditingController rate;
  final TextEditingController discount;

  /// What to check on this line, from the capture it was drafted from (D21).
  List<CaptureFlag> flags = const [];

  /// The typed quantity in [unit]; null while it is not valid.
  int? get quantity {
    final typed = parseQuantity(qty.text);
    return typed == null ? null : quantityIn(typed, typedUnit, unit);
  }

  /// The typed values, or null while any of them is not valid.
  maths.LineInput? get input {
    final q = quantity, r = parseRupees(rate.text), d = _parseDiscount(discount.text);
    if (q == null || q == 0 || r == null || d == null) return null;
    final ratePaise = measureOf(unit) == null ? r : priceIn(r, priceFor, unit, q);
    return (qty: q, ratePaise: ratePaise, rateIncludesTax: rateIncludesTax, gstRate: gstRate, discount: d.discount);
  }

  void dispose() {
    qty.dispose();
    rate.dispose();
    discount.dispose();
  }
}

class _Editor extends ConsumerStatefulWidget {
  const _Editor({required this.draft, required this.onChanged, this.capture});
  final Invoice? draft;

  /// The capture the Ledger agent drafted this bill from, with what to check.
  final Capture? capture;
  final ValueChanged<Invoice> onChanged;

  @override
  ConsumerState<_Editor> createState() => _EditorState();
}

class _EditorState extends ConsumerState<_Editor> {
  final _form = GlobalKey<FormState>();
  late String? _id = widget.draft?.id;
  // Made once for this new bill, so a retried Save never makes a second draft.
  final _key = newIdempotencyKey();
  late String? _customerId = widget.draft?.customerId;
  late String? _customerName = widget.draft?.customer?.name;
  late StateCode? _customerState = widget.draft?.customer?.stateCode;
  late String _dueDate = widget.draft?.dueDate ?? isoDate(DateTime.now().add(const Duration(days: defaultDueDays)));
  late final _notes = TextEditingController(text: widget.draft?.notes);
  late final List<_Line> _lines = () {
    final drafted = widget.draft?.lines ?? <InvoiceLine>[];
    final flags = lineFlags(widget.capture, [...drafted]);
    return [for (final (i, l) in drafted.indexed) _watch(_Line.fromInvoice(l)..flags = flags[i])];
  }();
  // The customer's flags clear when the owner chooses one; a total that differs stays until the bill is issued.
  late List<CaptureFlag> _customerFlags = customerFlags(widget.capture, widget.draft?.customerId);
  late final List<CaptureFlag> _billFlags = [
    ...?widget.capture?.flags.where((f) => f.line == null && f.code == CaptureFlagCodeEnum.totalDiffers),
  ];
  Map<String, String> _serverErrors = {};
  String? _issueError;
  bool _busy = false;

  _Line _watch(_Line line) {
    for (final c in [line.qty, line.rate, line.discount]) {
      c.addListener(_changed);
    }
    return line;
  }

  void _changed() => setState(() {});

  @override
  void dispose() {
    for (final line in _lines) {
      line.dispose();
    }
    _notes.dispose();
    super.dispose();
  }

  InvoiceDraft _draft() => InvoiceDraft(
    (b) => b
      ..customerId = _customerId
      ..dueDate = _dueDate
      ..notes = _notes.text.trim().isEmpty ? null : _notes.text.trim()
      ..lines.replace([
        for (final line in _lines)
          InvoiceLineInput((x) {
            final input = line.input!;
            final d = input.discount;
            x
              ..itemId = line.itemId
              ..name = line.name
              ..hsnSac = line.hsnSac
              ..unit = line.unit
              ..qty = input.qty
              ..ratePaise = input.ratePaise
              ..rateIncludesTax = line.rateIncludesTax
              ..gstRate = line.gstRate
              ..discount = d == null
                  ? null
                  : (DiscountBuilder()
                      ..kind = d.kind == maths.DiscountKind.amount ? DiscountKindEnum.amount : DiscountKindEnum.percent
                      ..value = d.value);
          }),
      ]),
  );

  Future<Invoice?> _save() async {
    setState(() {
      _serverErrors = const {};
      _issueError = null;
    });
    if (!_form.currentState!.validate()) return null;
    final l = AppLocalizations.of(context);
    final api = ref.read(invoiceApiProvider);
    setState(() => _busy = true);
    try {
      final id = _id;
      final saved = id == null ? await api.create(_key, _draft()) : await api.save(id, _draft());
      _id = saved.id;
      widget.onChanged(saved);
      return saved;
    } on ApiError catch (e) {
      if (!mounted) return null;
      setState(() => _serverErrors = e.fields);
      _form.currentState!.validate();
      showToast(context, l.saveFailed);
      return null;
    } catch (_) {
      if (mounted) showToast(context, l.saveFailed);
      return null;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _saveDraft() async {
    if (await _save() != null && mounted) showToast(context, AppLocalizations.of(context).saved);
  }

  Future<void> _issue() async {
    final l = AppLocalizations.of(context);
    if (_lines.isEmpty) {
      setState(() => _issueError = l.errNoLines);
      return;
    }
    if (!_form.currentState!.validate()) return;
    // Paid now, or udhaar; udhaar needs a customer to remind (D40).
    final payment = await showDialog<_Payment>(
      context: context,
      builder: (_) => _IssueDialog(walkIn: _customerId == null),
    );
    if (payment == null || !mounted) return;
    final saved = await _save();
    if (saved == null || !mounted) return;
    setState(() => _busy = true);
    try {
      final issued = await ref.read(invoiceApiProvider).issue(saved.id, paidNow: payment.paidNow);
      if (!mounted) return;
      showToast(context, l.issuedToast(issued.number ?? ''));
      widget.onChanged(issued);
      ref.read(ledgerChangesProvider.notifier).changed();
    } on ApiError catch (e) {
      if (!mounted) return;
      setState(
        () => _issueError = e.fields.containsKey('customerWhatsapp')
            ? l.udhaarNeedsNumber
            : e.fields.containsKey('customerId') && _customerId == null
            ? l.udhaarNeedsCustomer
            : e.fields.containsKey('dueDate')
            ? l.errDuePast
            : e.fields.containsKey('lines')
            ? l.errNoLines
            : l.saveFailed,
      );
    } catch (_) {
      if (mounted) showToast(context, l.saveFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _chooseCustomer() async {
    final choice = await pickCustomer(context);
    if (choice == null) return;
    setState(() {
      _customerId = choice.customer?.id;
      _customerName = choice.customer?.name;
      _customerState = choice.customer?.stateCode;
      _customerFlags = const [];
    });
  }

  /// Puts a chosen item on a flagged line, keeping the quantity, discount and any price said.
  Future<void> _replaceItem(int i) async {
    final item = await pickItem(context);
    if (item == null || !mounted) return;
    final old = _lines[i];
    final next = _Line.fromItem(item)
      ..qty.text = old.qty.text
      ..discount.text = old.discount.text
      ..flags = [...old.flags.where((f) => !itemFlagCodes.contains(f.code))];
    final hasPrice = (parseRupees(old.rate.text) ?? 0) > 0;
    if (hasPrice) next.rate.text = old.rate.text;
    if (measureOf(next.unit) case final measure? when measure == measureOf(old.unit)) {
      next.typedUnit = old.typedUnit;
      if (hasPrice) next.priceFor = old.priceFor;
    }
    setState(() {
      _lines[i] = _watch(next);
      _serverErrors = const {};
    });
    old.dispose();
  }

  Future<void> _addLine() async {
    final item = await pickItem(context);
    if (item != null) setState(() => _lines.add(_watch(_Line.fromItem(item))));
  }

  Future<void> _chooseDueDate() async {
    final today = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: DateTime.parse(_dueDate).isBefore(today) ? today : DateTime.parse(_dueDate),
      firstDate: DateTime(today.year, today.month, today.day),
      lastDate: today.add(const Duration(days: 366)),
    );
    if (picked != null) setState(() => _dueDate = isoDate(picked));
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final business = currentBusiness(ref);
    if (business == null) return const SizedBox.shrink();
    final supply = supplyFor(business, _customerState ?? business.stateCode);
    final amounts = <maths.LineAmounts?>[
      for (final line in _lines)
        if (line.input case final input?) _tryAmounts(input, supply) else null,
    ];
    final totals = maths.invoiceTotals(amounts.nonNulls);
    String? server(String path) => _serverErrors.containsKey(path) ? l.errCheckField : null;

    return Form(
      key: _form,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _header(context, _id == null ? l.newBill : l.draftBill, [TagLabel(docTypeName(l, business.gstType))]),
          const SizedBox(height: Space.lg),
          if (widget.capture case final capture?) ...[
            CaptureSummary(
              capture: capture,
              billFlags: _billFlags,
              anyFlags: _customerFlags.isNotEmpty || _billFlags.isNotEmpty || _lines.any((x) => x.flags.isNotEmpty),
            ),
            const SizedBox(height: Space.lg),
          ],
          Text(l.billTo, style: t.titleMedium),
          const SizedBox(height: Space.sm),
          Card(
            shape: _customerFlags.isEmpty ? null : flaggedShape(context),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                ListTile(
                  leading: Icon(_customerId == null ? Icons.storefront_outlined : Icons.person_outline),
                  title: Text(_customerName ?? l.walkIn),
                  subtitle: Text(_customerState == null ? l.walkInHint : stateLabel(context, _customerState!)),
                  // The whole row opens the picker; a button here took the full row width in Telugu at 360 px.
                  onTap: _busy ? null : _chooseCustomer,
                  trailing: Tooltip(message: l.chooseCustomer, child: const Icon(Icons.edit_outlined)),
                ),
                if (_customerFlags.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(Space.lg, 0, Space.lg, Space.md),
                    child: FlagNotes(_customerFlags),
                  ),
              ],
            ),
          ),
          if (server('customerId') case final error?)
            Text(error, style: t.bodySmall?.copyWith(color: Theme.of(context).colorScheme.error)),
          const SizedBox(height: Space.lg),
          Text(l.itemsHeading, style: t.titleMedium),
          const SizedBox(height: Space.sm),
          if (_lines.isEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: Space.sm),
              child: Text(l.noLines),
            ),
          for (final (i, line) in _lines.indexed) ...[
            _lineCard(context, i, line, amounts[i], server),
            const SizedBox(height: Space.sm),
          ],
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton.icon(
              onPressed: _busy ? null : _addLine,
              icon: const Icon(Icons.add),
              label: Text(l.addLine),
            ),
          ),
          const SizedBox(height: Space.lg),
          Wrap(
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: Space.md,
            children: [
              Text(l.dueDate, style: t.titleMedium),
              OutlinedButton.icon(
                onPressed: _busy ? null : _chooseDueDate,
                icon: const Icon(Icons.event_outlined),
                label: Text(showDate(_dueDate)),
              ),
            ],
          ),
          const SizedBox(height: Space.lg),
          AppTextField(controller: _notes, label: l.notesOptional, maxLength: 500),
          const SizedBox(height: Space.lg),
          TotalsCard(totals: totals, taxed: supply.chargesGst, interState: supply.interState),
          if (_issueError case final error?) ...[
            const SizedBox(height: Space.md),
            Text(error, style: t.bodyMedium?.copyWith(color: Theme.of(context).colorScheme.error)),
          ],
          const SizedBox(height: Space.lg),
          Wrap(
            alignment: WrapAlignment.end,
            spacing: Space.md,
            runSpacing: Space.sm,
            children: [
              OutlinedButton(onPressed: _busy ? null : _saveDraft, child: Text(l.saveDraft)),
              FilledButton(onPressed: _busy ? null : _issue, child: Text(l.issueBill)),
            ],
          ),
        ],
      ),
    );
  }

  static maths.LineAmounts? _tryAmounts(maths.LineInput input, maths.Supply supply) {
    try {
      return maths.lineAmounts(input, supply);
    } on maths.InvoiceMathsError {
      return null;
    }
  }

  Widget _lineCard(
    BuildContext context,
    int i,
    _Line line,
    maths.LineAmounts? amounts,
    String? Function(String) server,
  ) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final measure = measureOf(line.unit);
    /// Beside a field: the unit typed in, or what the price is for.
    Widget choice<T>(String label, T selected, Map<T, String> options, ValueChanged<T> onChanged) => Semantics(
      label: label,
      child: DropdownButton<T>(
        value: selected,
        items: [for (final MapEntry(:key, :value) in options.entries) DropdownMenuItem(value: key, child: Text(value))],
        onChanged: _busy ? null : (v) => setState(() => onChanged(v as T)),
      ),
    );
    Widget beside(Widget field, Widget choice) =>
        Row(mainAxisSize: MainAxisSize.min, spacing: Space.sm, children: [Flexible(child: field), choice]);
    Widget field(
      TextEditingController c,
      String label,
      String? Function(String) check,
      String path, {
      double width = 140,
    }) => SizedBox(
      width: width,
      child: TextFormField(
        controller: c,
        decoration: InputDecoration(labelText: label),
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        validator: (v) => check(v ?? '') ?? server('lines.$i.$path'),
      ),
    );
    return Card(
      shape: line.flags.isEmpty ? null : flaggedShape(context),
      child: Padding(
        padding: const EdgeInsets.all(Space.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(child: Text(line.name, style: t.titleSmall)),
                Text(amounts == null ? '—' : formatRupees(amounts.totalPaise), style: t.titleSmall),
                IconButton(
                  tooltip: l.removeLine,
                  icon: const Icon(Icons.close),
                  onPressed: _busy
                      ? null
                      : () => setState(() {
                          _lines.removeAt(i).dispose();
                          _serverErrors = const {};
                        }),
                ),
              ],
            ),
            if (chargesGst(currentBusiness(ref)))
              Text(
                'GST ${formatGstRate(line.gstRate)}${line.rateIncludesTax ? ' · ${l.rateIncludesTax}' : ''}',
                style: t.bodySmall,
              ),
            const SizedBox(height: Space.sm),
            Wrap(
              spacing: Space.sm,
              runSpacing: Space.sm,
              children: [
                if (field(
                      line.qty,
                      l.qtyIn(unitName(l, line.typedUnit)),
                      (_) => (line.quantity ?? 0) == 0 ? l.errQuantity : null,
                      'qty',
                    )
                    case final qty)
                  measure == null
                      ? qty
                      : beside(
                          qty,
                          choice(l.unitLabel, line.typedUnit, {
                            for (final u in [measure.big, measure.small]) u: unitName(l, u),
                          }, (u) => line.typedUnit = u),
                        ),
                if (field(line.rate, l.rateRupees, (v) => parseRupees(v) == null ? l.errAmount : null, 'ratePaise')
                    case final rate)
                  measure == null
                      ? rate
                      : beside(
                          rate,
                          choice(l.priceForLabel, line.priceFor, {
                            PriceFor.big: '/ ${unitName(l, measure.big)}',
                            PriceFor.small: '/ ${unitName(l, measure.small)}',
                            PriceFor.total: l.grandTotal,
                          }, (p) => line.priceFor = p),
                        ),
                field(
                  line.discount,
                  l.discountOptional,
                  (v) {
                    if (_parseDiscount(v) == null) return l.errDiscount;
                    // A discount larger than the line: the line total shows a dash and the API refuses it.
                    return line.input != null && amounts == null ? l.errDiscount : null;
                  },
                  'discount',
                  width: 200,
                ), // wide enough for the label in all three languages
              ],
            ),
            // The bill shows the price of one unit: say what it comes to when another was typed.
            if (measure != null && line.priceFor != (line.unit == measure.big ? PriceFor.big : PriceFor.small))
              if (line.input case final input?)
                Padding(
                  padding: const EdgeInsets.only(top: Space.sm),
                  child: Text(
                    '= ${l.pricePerUnit(formatRupees(input.ratePaise), unitName(l, line.unit))}',
                    style: t.bodySmall,
                  ),
                ),
            if (line.flags.isNotEmpty) FlagNotes(line.flags),
            if (line.flags.any((f) => itemFlagCodes.contains(f.code)))
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  onPressed: _busy ? null : () => _replaceItem(i),
                  icon: const Icon(Icons.swap_horiz),
                  label: Text(l.chooseItem),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _Detail extends ConsumerStatefulWidget {
  const _Detail({required this.invoice, required this.onChanged});
  final Invoice invoice;
  final ValueChanged<Invoice> onChanged;

  @override
  ConsumerState<_Detail> createState() => _DetailState();
}

class _DetailState extends ConsumerState<_Detail> {
  bool _busy = false;

  /// Payments and adjustments recorded against this bill (D15); null while loading or if loading failed.
  List<LedgerEntry>? _payments;

  @override
  void initState() {
    super.initState();
    _loadPayments();
  }

  Future<void> _loadPayments() async {
    try {
      final payments = await ref.read(paymentApiProvider).invoicePayments(widget.invoice.id);
      if (mounted) setState(() => _payments = payments);
    } catch (_) {
      // The bill still shows its paid amount; the list is only missing.
    }
  }

  /// The screen fetches the bill again on every money change (ledgerChangesProvider); the list follows it.
  Future<void> _recordPayment() async {
    final invoice = widget.invoice;
    await showDialog<LedgerEntry>(
      context: context,
      builder: (_) =>
          PaymentDialog(invoiceId: invoice.id, suggestedPaise: invoice.totals.totalPaise - invoice.paidPaise),
    );
  }

  Future<void> _cancel() async {
    final l = AppLocalizations.of(context);
    final invoice = widget.invoice;
    // The dialog owns its text field, so the field is not disposed while the dialog is still closing.
    final answer = await showDialog<({String? reason})>(
      context: context,
      builder: (_) => _CancelDialog(number: invoice.number ?? ''),
    );
    if (answer == null || !mounted) return;
    setState(() => _busy = true);
    try {
      final cancelled = await ref.read(invoiceApiProvider).cancel(invoice.id, answer.reason);
      if (!mounted) return;
      showToast(context, l.cancelledToast);
      widget.onChanged(cancelled);
      ref.read(ledgerChangesProvider.notifier).changed();
    } on ApiError catch (e) {
      if (mounted) showToast(context, e.code == 'has_payments' ? l.hasPaymentsError : l.saveFailed);
    } catch (_) {
      if (mounted) showToast(context, l.saveFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(ledgerChangesProvider, (_, _) => _loadPayments());
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final invoice = widget.invoice;
    final customer = invoice.customer;
    final taxed = invoice.docType == DocType.taxInvoice;
    Widget fact(String label, String value) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Text.rich(
        TextSpan(
          children: [
            TextSpan(text: '$label: ', style: t.bodySmall),
            TextSpan(text: value, style: t.bodyMedium),
          ],
        ),
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _header(context, invoice.number ?? l.draftBill, [
          StatusBadge(badgeFor(invoice, isoDate(DateTime.now()))),
          TagLabel(docTypeName(l, taxed ? GstType.regular : invoice.seller?.gstType ?? GstType.unregistered)),
        ]),
        const SizedBox(height: Space.lg),
        AppCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (invoice.invoiceDate case final date?) fact(l.billDate, showDate(date)),
              fact(l.dueDate, showDate(invoice.dueDate)),
              if (taxed) fact(l.placeOfSupply, stateLabel(context, invoice.placeOfSupply)),
              const SizedBox(height: Space.sm),
              Text(l.billTo, style: t.titleSmall),
              Text(customer?.name ?? l.walkIn, style: t.bodyLarge),
              if (customer?.gstin case final gstin?) Text('GSTIN $gstin', style: t.bodyMedium),
              if (customer?.address case final a?)
                Text([a.line1, ?a.line2, a.city, a.pincode].join(', '), style: t.bodyMedium),
            ],
          ),
        ),
        const SizedBox(height: Space.lg),
        Text(l.itemsHeading, style: t.titleMedium),
        const SizedBox(height: Space.sm),
        AppCard(
          padding: EdgeInsets.zero,
          child: Column(
            children: [
              for (final (i, line) in invoice.lines.indexed) ...[
                if (i > 0) const Divider(height: 1),
                ListTile(
                  title: Text(line.name),
                  subtitle: Text(
                    [
                      '${formatQuantity(line.qty)} ${unitName(l, line.unit)} × ${formatRupees(line.ratePaise)}',
                      if (line.discountPaise > 0) '-${formatRupees(line.discountPaise)}',
                      if (taxed) 'GST ${formatGstRate(line.gstRate)}',
                      if (line.hsnSac case final hsn?) 'HSN $hsn',
                    ].join(' · '),
                  ),
                  trailing: Text(formatRupees(line.totalPaise), style: t.titleSmall),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: Space.lg),
        TotalsCard(
          totals: totalsOf(invoice.totals),
          taxed: taxed,
          interState: invoice.interState,
        ),
        if (invoice.paidPaise > 0 && invoice.status != InvoiceStatus.cancelled) ...[
          const SizedBox(height: Space.md),
          Text(
            [
              l.paidSoFar(formatRupees(invoice.paidPaise)),
              l.leftToPay(formatRupees(invoice.totals.totalPaise - invoice.paidPaise)),
            ].join(' · '),
            style: t.titleSmall,
          ),
        ],
        if (invoice.notes case final notes?) ...[const SizedBox(height: Space.md), Text(notes)],
        if (invoice.status == InvoiceStatus.cancelled) ...[
          const SizedBox(height: Space.md),
          if (invoice.cancelledAt case final at?)
            Text(l.cancelledOn(showDate(isoDate(at.toLocal()))), style: t.bodyMedium),
          if (invoice.cancelReason case final reason?) Text(l.reasonLabel(reason), style: t.bodyMedium),
        ],
        if (invoice.status != InvoiceStatus.draft && invoice.status != InvoiceStatus.cancelled) ...[
          const SizedBox(height: Space.lg),
          Wrap(
            alignment: WrapAlignment.end,
            spacing: Space.sm,
            runSpacing: Space.sm,
            children: [
              if (invoice.status == InvoiceStatus.issued)
                OutlinedButton.icon(
                  onPressed: _busy ? null : _cancel,
                  icon: const Icon(Icons.block),
                  label: Text(l.cancelBill),
                ),
              OutlinedButton.icon(
                onPressed: _busy
                    ? null
                    : () => showDialog<void>(
                        context: context,
                        builder: (_) => _ShareDialog(invoice: invoice),
                      ),
                icon: const Icon(Icons.share),
                label: Text(l.shareBill),
              ),
              if (invoice.status != InvoiceStatus.paid)
                FilledButton.icon(
                  onPressed: _busy ? null : _recordPayment,
                  icon: const Icon(Icons.payments_outlined),
                  label: Text(l.recordPayment),
                ),
            ],
          ),
        ],
        if (invoice.status != InvoiceStatus.draft) ReminderLog(invoiceId: invoice.id),
        if (_payments case final payments? when payments.isNotEmpty) ...[
          const SizedBox(height: Space.lg),
          Text(l.paymentsHeading, style: t.titleMedium),
          const SizedBox(height: Space.sm),
          AppCard(
            padding: EdgeInsets.zero,
            child: Column(
              children: [
                for (final (i, entry) in payments.indexed) ...[
                  if (i > 0) const Divider(height: 1),
                  LedgerEntryTile(entry: entry, onVoid: () => voidLedgerEntry(context, ref, entry)),
                ],
              ],
            ),
          ),
        ],
      ],
    );
  }
}

/// Share (FR-2.8): pick the language, then open WhatsApp or copy the customer's link. The link is fetched
/// when the dialog opens and when the language changes, so the WhatsApp button opens it straight from the
/// tap (a browser blocks a new tab opened after waiting on the network).
class _ShareDialog extends ConsumerStatefulWidget {
  const _ShareDialog({required this.invoice});
  final Invoice invoice;

  @override
  ConsumerState<_ShareDialog> createState() => _ShareDialogState();
}

/// How often the dialog asks, every two seconds, whether the PDF is there.
const _pdfTries = 30;

class _ShareDialogState extends ConsumerState<_ShareDialog> {
  late Language _language = widget.invoice.language ?? Language.en;
  ShareLink? _link;
  bool _failed = false;
  bool _sending = false;
  int _asked = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final asked = ++_asked;
    setState(() {
      _link = null;
      _failed = false;
    });
    try {
      final link = await ref.read(invoiceApiProvider).share(widget.invoice.id, _language);
      if (mounted && asked == _asked) setState(() => _link = link);
    } catch (_) {
      if (mounted && asked == _asked) setState(() => _failed = true);
    }
  }

  Future<void> _sendPdf(ShareLink link, Future<void> Function(Uint8List, String, String) send) async {
    final l = AppLocalizations.of(context);
    setState(() => _sending = true);
    try {
      Uint8List? bytes;
      for (var i = 0; i < _pdfTries && bytes == null; i++) {
        if (i > 0) await Future<void>.delayed(const Duration(seconds: 2));
        if (!mounted) return;
        bytes = await ref.read(invoiceApiProvider).pdf(link);
      }
      if (bytes == null) throw const ApiError('network');
      await send(bytes, '${(widget.invoice.number ?? 'bill').replaceAll('/', '-')}.pdf', link.message);
    } catch (_) {
      if (mounted) showToast(context, l.sendPdfFailed);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final link = _link;
    return AlertDialog(
      title: Text(l.shareTitle(widget.invoice.number ?? '')),
      content: SizedBox(
        width: 420,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l.shareLanguage, style: t.titleSmall),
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
            if (link != null)
              SelectableText(link.message, style: t.bodyMedium)
            else if (_failed)
              Text(l.shareFailed, style: t.bodyMedium)
            else
              const LinearProgressIndicator(),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(l.closeDialog)),
        if (_failed) TextButton(onPressed: _load, child: Text(l.tryAgain)),
        TextButton.icon(
          onPressed: link == null
              ? null
              : () async {
                  await Clipboard.setData(ClipboardData(text: link.url));
                  if (context.mounted) showToast(context, l.linkCopied);
                },
          icon: const Icon(Icons.link),
          label: Text(l.copyLink),
        ),
        if (ref.watch(sharePdfProvider) case final send?)
          TextButton.icon(
            onPressed: link == null || _sending ? null : () => _sendPdf(link, send),
            icon: _sending
                ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.picture_as_pdf_outlined),
            label: Text(l.sendPdf),
          ),
        FilledButton.icon(
          onPressed: link == null ? null : () => launchUrl(Uri.parse(link.whatsappUrl)),
          icon: const Icon(Icons.chat),
          label: Text(l.openWhatsApp),
        ),
      ],
    );
  }
}

/// Asks before cancelling. Returns null for "Keep bill", or the reason (null when left empty).
class _CancelDialog extends StatefulWidget {
  const _CancelDialog({required this.number});
  final String number;

  @override
  State<_CancelDialog> createState() => _CancelDialogState();
}

class _CancelDialogState extends State<_CancelDialog> {
  final _reason = TextEditingController();

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(l.cancelTitle(widget.number)),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(l.cancelBody),
            const SizedBox(height: Space.md),
            AppTextField(controller: _reason, label: l.cancelReason, maxLength: 200),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(l.keepBill)),
        FilledButton(
          onPressed: () =>
              Navigator.of(context).pop((reason: _reason.text.trim().isEmpty ? null : _reason.text.trim())),
          child: Text(l.cancelBill),
        ),
      ],
    );
  }
}

/// How the bill is paid: [paidNow] in this way, or null for udhaar.
typedef _Payment = ({PaymentMode? paidNow});

/// Confirms the Issue and asks whether the customer pays now (D40). A walk-in sale must be paid now.
class _IssueDialog extends StatefulWidget {
  const _IssueDialog({required this.walkIn});
  final bool walkIn;

  @override
  State<_IssueDialog> createState() => _IssueDialogState();
}

class _IssueDialogState extends State<_IssueDialog> {
  late bool _paid = widget.walkIn;
  PaymentMode _mode = PaymentMode.cash;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final blocked = widget.walkIn && !_paid;
    return AlertDialog(
      title: Text(l.issueTitle),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l.issueBody),
            const SizedBox(height: Space.lg),
            ChoiceChips<bool>(
              options: {true: l.paidNow, false: l.payLater},
              selected: _paid,
              onSelected: (v) => setState(() => _paid = v),
            ),
            if (_paid) ...[
              const SizedBox(height: Space.md),
              Text(l.paidHow, style: t.bodySmall),
              const SizedBox(height: Space.sm),
              ChoiceChips<PaymentMode>(
                options: {for (final m in PaymentMode.values) m: expenseModeName(l, m)},
                selected: _mode,
                onSelected: (m) => setState(() => _mode = m),
              ),
            ],
            if (blocked) ...[
              const SizedBox(height: Space.md),
              Text(l.udhaarNeedsCustomer, style: t.bodySmall?.copyWith(color: Theme.of(context).colorScheme.error)),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(l.cancel)),
        FilledButton(
          onPressed: blocked ? null : () => Navigator.of(context).pop<_Payment>((paidNow: _paid ? _mode : null)),
          child: Text(l.issueBill),
        ),
      ],
    );
  }
}
