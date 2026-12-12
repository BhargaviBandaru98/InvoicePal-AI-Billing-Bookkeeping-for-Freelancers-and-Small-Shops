import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/api.dart';
import '../../core/session.dart';
import '../../domain/numbers.dart';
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

/// Adds an expense, or changes or deletes [expense] (FR-6.1 to FR-6.3). Pops the date of the expense saved or deleted.
class ExpenseForm extends ConsumerStatefulWidget {
  const ExpenseForm({super.key, this.expense});
  final Expense? expense;

  @override
  ConsumerState<ExpenseForm> createState() => _ExpenseFormState();
}

class _ExpenseFormState extends ConsumerState<ExpenseForm> {
  final _form = GlobalKey<FormState>();
  // One key per expense the owner enters: a retried Save never records the money twice.
  final _key = newIdempotencyKey();
  late final Expense? _expense = widget.expense;
  late final _amount = TextEditingController(text: _expense == null ? null : rupeesInput(_expense.amountPaise));
  late final _gst = TextEditingController(
    text: _expense == null || _expense.gstPaise == 0 ? null : rupeesInput(_expense.gstPaise),
  );
  late final _vendor = TextEditingController(text: _expense?.vendor);
  final _vendorFocus = FocusNode();
  final _own = TextEditingController();
  late final _note = TextEditingController(text: _expense?.note);
  late DateTime _date = _expense == null ? ref.read(nowProvider)().toLocal() : DateTime.parse(_expense.date);
  late PaymentMode _mode = _expense?.mode ?? PaymentMode.cash;
  late CategoryChoice? _category = _expense == null ? null : (_expense.category, _expense.ownCategory);

  /// The category came from the vendor's last expense, not from the owner (FR-6.3).
  bool _remembered = false;
  List<ExpenseVendor> _vendors = [];
  List<String> _ownCategories = [];
  bool _saving = false;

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

  /// Offers the vendor's last category, unless the owner has chosen one.
  void _vendorChanged(String text) {
    if (_category != null && !_remembered) return;
    final name = text.trim().toLowerCase();
    final known = _vendors.where((v) => v.name.toLowerCase() == name).firstOrNull;
    setState(() {
      _category = known == null ? null : (known.category, known.ownCategory);
      _remembered = known != null;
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
        ..note = note.isEmpty ? null : note,
    );
    final api = ref.read(expenseApiProvider);
    await _finish(l.saved, () async {
      final expense = _expense;
      final saved = expense == null ? await api.create(_key, fields) : await api.save(expense.id, fields);
      return saved.date;
    });
  }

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
      Navigator.of(context).pop(date);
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
                        _remembered = false;
                      }),
                    ),
                    if (_remembered)
                      Padding(
                        padding: const EdgeInsets.only(top: Space.xs),
                        child: Text(l.expenseCategoryRemembered, style: t.bodySmall),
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
