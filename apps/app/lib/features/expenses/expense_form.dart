import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/api.dart';
import '../../core/session.dart';
import '../../domain/numbers.dart';
import '../../domain/units.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../invoices/invoice_common.dart';
import '../reminders/reminders_screen.dart' show nowProvider;

/// A category, and the owner's own name for one of category other (D27).
typedef CategoryChoice = (ExpenseCategory category, String? own);

String categoryName(AppLocalizations l, ExpenseCategory category, String? own) => switch (category) {
  ExpenseCategory.stockPurchase => l.categoryStock,
  ExpenseCategory.rent => l.categoryRent,
  ExpenseCategory.utilities => l.categoryUtilities,
  ExpenseCategory.salaries => l.categorySalaries,
  ExpenseCategory.transport => l.categoryTransport,
  ExpenseCategory.supplies => l.categorySupplies,
  ExpenseCategory.repairs => l.categoryRepairs,
  _ => own ?? l.categoryOther,
};

String expenseModeName(AppLocalizations l, PaymentMode mode) => switch (mode) {
  PaymentMode.cash => l.modeCash,
  PaymentMode.upi => l.modeUpi,
  PaymentMode.bank => l.modeBank,
  _ => l.modeOther,
};

/// The fixed categories of FR-6.2; Other comes last, after the owner's own.
const _fixed = [
  ExpenseCategory.stockPurchase,
  ExpenseCategory.rent,
  ExpenseCategory.utilities,
  ExpenseCategory.salaries,
  ExpenseCategory.transport,
  ExpenseCategory.supplies,
  ExpenseCategory.repairs,
];
const CategoryChoice _other = (ExpenseCategory.other, null);

/// One item a stock purchase brought in (D39), with the quantity typed in the item's own unit.
class _StockRow {
  _StockRow(this.itemId, this.name, this.unit, int? qty)
    : qty = TextEditingController(text: qty == null ? null : formatQuantity(qty));
  final String itemId;
  final String name;
  final Unit unit;
  final TextEditingController qty;
}

/// Told the date of each expense saved or deleted, so the list shows its month (D30: the form opens in two places).
class ExpenseChanged extends Notifier<String?> {
  @override
  String? build() => null;

  void on(String date) => state = date;

  /// The same date twice is two changes.
  @override
  bool updateShouldNotify(String? previous, String? next) => true;
}

final expenseChangedProvider = NotifierProvider<ExpenseChanged, String?>(ExpenseChanged.new);

/// Where the chosen category came from: the owner's choice is never replaced (FR-6.3).
enum _CategoryFrom { owner, vendor, ai }

/// Adds an expense, or changes or deletes [expense] (FR-6.1 to FR-6.3). [capture] is the photo of a purchase bill
/// (D30) or a note about the expense (D31): what was read from it fills the form for the owner to check. The expense
/// keeps the photo.
class ExpenseForm extends ConsumerStatefulWidget {
  const ExpenseForm({super.key, this.expense, this.capture});
  final Expense? expense;
  final Capture? capture;

  @override
  ConsumerState<ExpenseForm> createState() => _ExpenseFormState();
}

class _ExpenseFormState extends ConsumerState<ExpenseForm> {
  final _form = GlobalKey<FormState>();
  // One key per expense the owner enters: a retried Save never records the money twice.
  final _key = newIdempotencyKey();
  late final Expense? _expense = widget.expense;
  /// What was read; null also when the model answered but found nothing.
  late final CaptureExpense? _read = switch (widget.capture?.expense) {
    CaptureExpense(date: null, vendor: null, amountPaise: null) => null,
    final read => read,
  };
  late final String? _captureId = switch (widget.capture) {
    Capture(kind: CaptureKind.image, :final id) => id,
    _ => _expense?.captureId,
  };
  late final _amount = TextEditingController(text: _rupees(_expense?.amountPaise ?? _read?.amountPaise));
  late final _gst = TextEditingController(text: _rupees(_expense?.gstPaise ?? _read?.gstPaise));
  late final _vendor = TextEditingController(text: _expense?.vendor ?? _read?.vendor);
  final _vendorFocus = FocusNode();
  final _own = TextEditingController();
  late final _note = TextEditingController(text: _expense?.note);
  late DateTime _date = switch (_expense?.date ?? _read?.date) {
    final date? => DateTime.parse(date),
    null => ref.read(nowProvider)().toLocal(),
  };
  late PaymentMode _mode = _expense?.mode ?? _read?.mode ?? PaymentMode.cash;
  /// The AI's category, for a vendor the shop has not paid before.
  late final CategoryChoice? _suggested = switch (_read?.category) {
    final category? => (category, null),
    null => null,
  };
  late CategoryChoice? _category = _expense == null ? _suggested : (_expense.category, _expense.ownCategory);
  late _CategoryFrom _from = _expense == null ? _CategoryFrom.ai : _CategoryFrom.owner;
  late final List<_StockRow> _stock = [
    for (final l in _expense?.stockLines ?? <StockLine>[]) _StockRow(l.itemId, l.name, l.unit, l.qty),
  ];
  List<ExpenseVendor> _vendors = [];
  List<String> _ownCategories = [];
  bool _saving = false;

  static String? _rupees(int? paise) => paise == null || paise == 0 ? null : rupeesInput(paise);

  @override
  void initState() {
    super.initState();
    _loadChoices();
  }

  @override
  void dispose() {
    for (final c in [_amount, _gst, _vendor, _own, _note]) {
      c.dispose();
    }
    _vendorFocus.dispose();
    super.dispose();
  }

  Future<void> _loadChoices() async {
    try {
      final choices = await ref.read(expenseApiProvider).choices();
      if (!mounted) return;
      setState(() {
        _vendors = choices.vendors.toList();
        _ownCategories = choices.ownCategories.toList();
      });
      _vendorChanged(_vendor.text);
    } catch (_) {
      // The form works without suggestions.
    }
  }

  /// Offers the vendor's last category, or else the AI's, unless the owner has chosen one.
  void _vendorChanged(String text) {
    if (_category != null && _from == _CategoryFrom.owner) return;
    final name = text.trim().toLowerCase();
    final known = _vendors.where((v) => v.name.toLowerCase() == name).firstOrNull;
    setState(() {
      _category = known == null ? _suggested : (known.category, known.ownCategory);
      _from = known == null ? _CategoryFrom.ai : _CategoryFrom.vendor;
    });
  }

  /// The chosen category; a name typed for Other is the owner's own, unless it is one of the fixed names.
  CategoryChoice _categoryToSave(AppLocalizations l, CategoryChoice chosen) {
    final own = _own.text.trim();
    if (chosen != _other || own.isEmpty) return chosen;
    for (final c in _fixed) {
      if (categoryName(l, c, null).toLowerCase() == own.toLowerCase()) return (c, null);
    }
    return (ExpenseCategory.other, own);
  }

  Future<void> _save() async {
    final l = AppLocalizations.of(context);
    final chosen = _category;
    if (!(_form.currentState?.validate() ?? false) || chosen == null) return;
    final (category, own) = _categoryToSave(l, chosen);
    final vendor = _vendor.text.trim();
    final note = _note.text.trim();
    final fields = ExpenseFields(
      (b) => b
        ..date = isoDate(_date)
        ..vendor = vendor.isEmpty ? null : vendor
        ..amountPaise = parseRupees(_amount.text)
        ..gstPaise = _gst.text.trim().isEmpty ? 0 : parseRupees(_gst.text)
        ..category = category
        ..ownCategory = own
        ..mode = _mode
        ..note = note.isEmpty ? null : note
        ..captureId = _captureId
        // Other categories bring no stock: lines left from a change of category are dropped.
        ..stockLines.replace([
          if (category == ExpenseCategory.stockPurchase)
            for (final row in _stock)
              StockLineInput(
                (s) => s
                  ..itemId = row.itemId
                  ..qty = parseQuantity(row.qty.text),
              ),
        ]),
    );
    final api = ref.read(expenseApiProvider);
    await _finish(l.saved, () async {
      final expense = _expense;
      final saved = expense == null ? await api.create(_key, fields) : await api.save(expense.id, fields);
      return saved.date;
    });
  }

  Future<void> _addStockItem() async {
    final item = await pickItem(context);
    if (item == null || !mounted || _stock.any((r) => r.itemId == item.id)) return;
    setState(() => _stock.add(_StockRow(item.id, item.name, item.unit, null)));
  }

  Widget _stockLines(AppLocalizations l, TextTheme t) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Text(l.stockBought, style: t.titleSmall),
      const SizedBox(height: Space.xs),
      Text(l.stockBoughtHelp, style: t.bodySmall),
      for (final row in _stock)
        Padding(
          padding: const EdgeInsets.only(top: Space.sm),
          child: Row(
            children: [
              Expanded(child: Text(row.name, style: t.bodyMedium)),
              const SizedBox(width: Space.sm),
              SizedBox(
                width: 130,
                child: TextFormField(
                  controller: row.qty,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: InputDecoration(labelText: l.qtyIn(unitName(l, row.unit))),
                  validator: (v) => (parseQuantity(v ?? '') ?? 0) > 0 ? null : l.errQuantity,
                ),
              ),
              IconButton(
                tooltip: l.removeLine,
                icon: const Icon(Icons.close),
                onPressed: () => setState(() => _stock.remove(row)),
              ),
            ],
          ),
        ),
      Align(
        alignment: AlignmentDirectional.centerStart,
        child: TextButton.icon(onPressed: _addStockItem, icon: const Icon(Icons.add), label: Text(l.addStockItem)),
      ),
    ],
  );

  Future<void> _delete(Expense expense) async {
    final l = AppLocalizations.of(context);
    final sure = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text(l.deleteExpenseTitle),
        content: Text(l.deleteExpenseBody),
        actions: [
          TextButton(onPressed: () => Navigator.of(dialog).pop(false), child: Text(l.cancel)),
          FilledButton(onPressed: () => Navigator.of(dialog).pop(true), child: Text(l.deleteExpense)),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    await _finish(l.expenseDeleted, () async {
      try {
        await ref.read(expenseApiProvider).delete(expense.id);
      } on ApiError catch (e) {
        // Already gone, e.g. deleted in another window.
        if (e.code != 'not_found') rethrow;
      }
      return expense.date;
    });
  }

  /// Runs the change, then shows [done] and closes the form; on failure the form stays open.
  Future<void> _finish(String done, Future<String> Function() change) async {
    setState(() => _saving = true);
    try {
      final date = await change();
      if (!mounted) return;
      showToast(context, done);
      ref.read(expenseChangedProvider.notifier).on(date);
      Navigator.of(context).pop();
    } catch (_) {
      if (mounted) showToast(context, AppLocalizations.of(context).saveFailed);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _pickDate() async {
    final today = ref.read(nowProvider)().toLocal();
    final picked = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(2000),
      // Never after today (the API checks the same in India time). An expense saved elsewhere may be a day ahead of
      // this device's clock.
      lastDate: _date.isAfter(today) ? _date : today,
    );
    if (picked != null) setState(() => _date = picked);
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final expense = _expense;
    final category = _category;
    final money = [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')), LengthLimitingTextInputFormatter(13)];
    const gap = SizedBox(height: Space.lg);
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SingleChildScrollView(
        child: Form(
          key: _form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(expense == null ? l.addExpense : l.editExpense, style: t.titleLarge),
              if (widget.capture case final capture?) ...[
                const SizedBox(height: Space.xs),
                Text(switch (capture) {
                  Capture(kind: CaptureKind.image) when _read == null => l.expenseNotRead,
                  Capture(kind: CaptureKind.image, sure: true) => l.expenseRead,
                  Capture(kind: CaptureKind.image) => l.expenseReadUnsure,
                  _ when _read == null => l.expenseNoteNotRead,
                  Capture(sure: true) => l.expenseNoteRead,
                  _ => l.expenseNoteUnsure,
                }, style: t.bodyMedium),
                if (capture.transcript ?? capture.text case final said?) ...[
                  const SizedBox(height: Space.xs),
                  Text(l.youSaid(said), style: t.bodyMedium),
                ],
              ],
              if (_captureId case final id?) ...[
                const SizedBox(height: Space.sm),
                Align(
                  alignment: Alignment.centerLeft,
                  child: OutlinedButton.icon(
                    onPressed: () => showDialog<void>(context: context, builder: (_) => _BillPhoto(id)),
                    icon: const Icon(Icons.image_outlined),
                    label: Text(l.seeBillPhoto),
                  ),
                ),
              ],
              gap,
              TextFormField(
                controller: _amount,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                inputFormatters: money,
                decoration: InputDecoration(labelText: l.expenseAmount),
                validator: (v) {
                  final paise = parseRupees(v ?? '');
                  if (paise == null || paise == 0) return l.amountNeeded;
                  return paise > 100000000000 ? l.errAmount : null;
                },
              ),
              gap,
              Autocomplete<ExpenseVendor>(
                textEditingController: _vendor,
                focusNode: _vendorFocus,
                displayStringForOption: (v) => v.name,
                optionsBuilder: (value) {
                  final typed = value.text.trim().toLowerCase();
                  if (typed.isEmpty) return const [];
                  return _vendors
                      .where((v) => v.name.toLowerCase().contains(typed) && v.name.toLowerCase() != typed)
                      .take(5);
                },
                onSelected: (v) => _vendorChanged(v.name),
                fieldViewBuilder: (context, controller, focus, onSubmitted) => TextFormField(
                  controller: controller,
                  focusNode: focus,
                  inputFormatters: [LengthLimitingTextInputFormatter(100)],
                  decoration: InputDecoration(labelText: l.expenseVendor),
                  onChanged: _vendorChanged,
                ),
              ),
              gap,
              FormField<CategoryChoice>(
                validator: (_) => _category == null ? l.expenseCategoryNeeded : null,
                builder: (field) => Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(l.expenseCategory, style: t.bodySmall),
                    const SizedBox(height: Space.sm),
                    ChoiceChips<CategoryChoice>(
                      options: {
                        for (final c in _fixed) (c, null): categoryName(l, c, null),
                        for (final own in _ownCategories) (ExpenseCategory.other, own): own,
                        // The expense's own category, until the list has loaded.
                        if (category case (_, final own?)) category: own,
                        _other: l.categoryOther,
                      },
                      selected: category,
                      onSelected: (choice) => setState(() {
                        _category = choice;
                        _from = _CategoryFrom.owner;
                      }),
                    ),
                    if (category != null && _from != _CategoryFrom.owner)
                      Padding(
                        padding: const EdgeInsets.only(top: Space.xs),
                        child: Text(
                          _from == _CategoryFrom.vendor ? l.expenseCategoryRemembered : l.expenseCategorySuggested,
                          style: t.bodySmall,
                        ),
                      )
                    else if (field.errorText case final error? when category == null)
                      Padding(
                        padding: const EdgeInsets.only(top: Space.xs),
                        child: Text(error, style: t.bodySmall?.copyWith(color: Theme.of(context).colorScheme.error)),
                      ),
                  ],
                ),
              ),
              if (category == _other) ...[
                gap,
                TextFormField(
                  controller: _own,
                  inputFormatters: [LengthLimitingTextInputFormatter(40)],
                  decoration: InputDecoration(
                    labelText: l.expenseOwnCategory,
                    helperText: l.expenseOwnCategoryHelp,
                    helperMaxLines: 3,
                  ),
                ),
              ],
              if (category?.$1 == ExpenseCategory.stockPurchase) ...[gap, _stockLines(l, t)],
              gap,
              Text(l.expenseMode, style: t.bodySmall),
              const SizedBox(height: Space.sm),
              ChoiceChips<PaymentMode>(
                options: {for (final m in PaymentMode.values) m: expenseModeName(l, m)},
                selected: _mode,
                onSelected: (m) => setState(() => _mode = m),
              ),
              gap,
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton.icon(
                  icon: const Icon(Icons.event),
                  label: Text('${l.entryDate}: ${showDate(isoDate(_date))}'),
                  onPressed: _pickDate,
                ),
              ),
              gap,
              TextFormField(
                controller: _gst,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                inputFormatters: money,
                decoration: InputDecoration(labelText: l.expenseGst, helperText: l.expenseGstHelp, helperMaxLines: 3),
                validator: (v) {
                  if ((v ?? '').trim().isEmpty) return null;
                  final gst = parseRupees(v!);
                  if (gst == null) return l.errAmount;
                  final amount = parseRupees(_amount.text);
                  return amount != null && gst >= amount ? l.expenseGstTooMuch : null;
                },
              ),
              gap,
              TextFormField(
                controller: _note,
                inputFormatters: [LengthLimitingTextInputFormatter(200)],
                decoration: InputDecoration(labelText: l.noteOptional),
              ),
              gap,
              Wrap(
                alignment: WrapAlignment.end,
                spacing: Space.sm,
                runSpacing: Space.sm,
                children: [
                  if (expense != null)
                    TextButton.icon(
                      onPressed: _saving ? null : () => _delete(expense),
                      icon: const Icon(Icons.delete_outline),
                      label: Text(l.deleteExpense),
                    ),
                  TextButton(onPressed: _saving ? null : () => Navigator.of(context).pop(), child: Text(l.cancel)),
                  FilledButton(
                    onPressed: _saving ? null : _save,
                    child: _saving
                        ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2))
                        : Text(l.save),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The photo kept with an expense, large enough to read and to zoom into.
class _BillPhoto extends ConsumerStatefulWidget {
  const _BillPhoto(this.captureId);
  final String captureId;

  @override
  ConsumerState<_BillPhoto> createState() => _BillPhotoState();
}

class _BillPhotoState extends ConsumerState<_BillPhoto> {
  late final _photo = ref.read(captureApiProvider).photo(widget.captureId);

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return Dialog(
      child: Padding(
        padding: const EdgeInsets.all(Space.lg),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(
              child: FutureBuilder(
                future: _photo,
                builder: (context, photo) => switch (photo) {
                  AsyncSnapshot(hasError: true) => Text(l.photoNotLoaded),
                  AsyncSnapshot(:final data?) => InteractiveViewer(
                    maxScale: 6,
                    child: Image.memory(
                      data,
                      semanticLabel: l.seeBillPhoto,
                      errorBuilder: (_, _, _) => Text(l.photoNotLoaded),
                    ),
                  ),
                  _ => const Padding(padding: EdgeInsets.all(Space.xl), child: CircularProgressIndicator()),
                },
              ),
            ),
            const SizedBox(height: Space.md),
            TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(MaterialLocalizations.of(context).closeButtonLabel)),
          ],
        ),
      ),
    );
  }
}
