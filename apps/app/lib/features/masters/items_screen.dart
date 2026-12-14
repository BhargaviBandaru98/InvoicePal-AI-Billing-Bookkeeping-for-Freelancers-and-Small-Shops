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
import '../invoices/invoice_common.dart' show chargesGst, currentBusiness;
import 'master_list.dart';
import 'stock_dialog.dart';

/// Screen ID `items.list` (FR-3.2, FR-3.3). With [lowStock], screen ID `items.low`: only what is running low (FR-9.2).
class ItemsScreen extends ConsumerWidget {
  const ItemsScreen({super.key, this.lowStock = false});
  final bool lowStock;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final api = ref.watch(masterApiProvider);
    final taxed = chargesGst(currentBusiness(ref));
    return MasterList<Item>(
      title: lowStock ? l.lowStock : l.navItems,
      addLabel: l.addItem,
      searchHint: l.searchItems,
      emptyIcon: Icons.inventory_2_outlined,
      emptyTitle: lowStock ? l.noLowStock : l.noItemsTitle,
      emptyBody: lowStock ? '' : taxed ? l.noItemsBody : l.noItemsBodyNoGst,
      filters: lowStock ? const [] : null,
      load: ({query, required includeArchived, required filter, required offset}) async {
        final page = await api.listItems(
          query: query,
          includeArchived: includeArchived,
          lowStock: lowStock,
          offset: offset,
        );
        return (rows: page.data.toList(), nextOffset: page.nextOffset);
      },
      onAdd: lowStock ? null : () => _openForm(context, ref, null),
      onOpen: (item) => _openForm(context, ref, item),
      rowBuilder: (context, item) {
        final unit = unitName(l, item.unit);
        final details = [
          l.pricePerUnit(formatRupees(item.ratePaise), unit),
          if (taxed) 'GST ${formatGstRate(item.gstRate)}',
          if (item.trackStock) l.inStock('${formatQuantity(item.stockQty)} $unit'),
        ].join(' · ');
        final low = item.trackStock && item.lowStockAt != null && item.stockQty <= item.lowStockAt!;
        return ListTile(
          title: Text(item.name),
          subtitle: Text(details),
          trailing: item.archived
              ? TagLabel(l.archivedBadge)
              : low
                  ? TagLabel(l.lowStock, warning: true)
                  : const Icon(Icons.chevron_right),
        );
      },
    );
  }

  Future<bool> _openForm(BuildContext context, WidgetRef ref, Item? item) async {
    final saved = await showAppSheet<bool>(context, builder: (_) => ItemForm(item: item)) ?? false;
    if (saved) ref.read(stockChangesProvider.notifier).changed();
    return saved;
  }
}

/// The GST rates offered as chips (hundredths of a percent). Slabs since 22 September 2025;
/// any other rate can be typed, because rates are data, not code (FR-2.5).
const _commonRates = [0, 500, 1800, 4000];

/// Add or edit an item. Pops true when saved. Checks mirror ItemCreate/ItemUpdate in
/// packages/contract/openapi.yaml; the API checks again.
class ItemForm extends ConsumerStatefulWidget {
  const ItemForm({super.key, this.item});
  final Item? item;

  @override
  ConsumerState<ItemForm> createState() => _ItemFormState();
}

class _ItemFormState extends ConsumerState<ItemForm> {
  final _form = GlobalKey<FormState>();
  late final Item? _item = widget.item;
  late final _name = TextEditingController(text: _item?.name);
  late final _aliases = TextEditingController(text: _item?.aliases.join(', '));
  late final _hsnSac = TextEditingController(text: _item?.hsnSac);
  late final _price = TextEditingController(text: _item == null ? null : rupeesInput(_item.ratePaise));
  late final _otherRate = TextEditingController(
    text: _item == null || _commonRates.contains(_item.gstRate) ? null : formatFixed(_item.gstRate, 2, trim: true),
  );
  final _openingStock = TextEditingController();
  late final _lowStock = TextEditingController(
    text: _item?.lowStockAt == null ? null : formatQuantity(_item!.lowStockAt!),
  );
  late Unit? _unit = _item?.unit;
  late bool _includesTax = _item?.rateIncludesTax ?? true;

  /// A common rate, or null with [_other] for a typed one. A new item has no rate until one is picked.
  late int? _rate = _item == null || !_commonRates.contains(_item.gstRate) ? null : _item.gstRate;
  late bool _other = _item != null && !_commonRates.contains(_item.gstRate);
  late bool _trackStock = _item?.trackStock ?? false;

  /// Changed by the owner while this form is open; the rest of the form is kept as typed.
  late int _stockQty = _item?.stockQty ?? 0;
  bool _stockChanged = false;
  bool _saving = false;
  Map<String, String> _serverErrors = {};

  @override
  void dispose() {
    for (final c in [_name, _aliases, _hsnSac, _price, _otherRate, _openingStock, _lowStock]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _changeStock(Item item) async {
    final changed = await showDialog<Item>(context: context, builder: (_) => StockDialog(item: item, stockQty: _stockQty));
    if (changed == null || !mounted) return;
    setState(() {
      _stockQty = changed.stockQty;
      _stockChanged = true;
    });
  }

  String? _server(String path) => _serverErrors[path] == null ? null : AppLocalizations.of(context).errCheckField;

  void _clearServer(String path) {
    if (_serverErrors.containsKey(path)) setState(() => _serverErrors = {..._serverErrors}..remove(path));
  }

  List<String> _aliasList() {
    final seen = <String>{};
    return [
      for (final a in _aliases.text.split(',').map((a) => a.trim()))
        if (a.isNotEmpty && seen.add(a.toLowerCase())) a,
    ];
  }

  /// A shop that does not charge GST is not asked (D28): a new item has rate 0, and an old one keeps its rate.
  bool get _taxed => chargesGst(currentBusiness(ref));

  int? get _gstRate => _other
      ? parseGstRate(_otherRate.text)
      : _rate ?? (_taxed ? null : 0);

  /// Empty → null; otherwise the quantity in thousandths (or -1 when it cannot be read).
  int? _quantity(TextEditingController c) => c.text.trim().isEmpty ? null : (parseQuantity(c.text) ?? -1);

  Future<void> _save({bool? archived}) async {
    if (!(_form.currentState?.validate() ?? false)) return;
    final l = AppLocalizations.of(context);
    final api = ref.read(masterApiProvider);
    final hsnSac = _hsnSac.text.trim();
    final lowStock = _trackStock ? _quantity(_lowStock) : null;
    final existing = _item;
    setState(() => _saving = true);
    try {
      if (existing == null) {
        await api.createItem(ItemCreate((b) => b
          ..name = _name.text.trim()
          ..aliases.replace(_aliasList())
          ..hsnSac = hsnSac.isEmpty ? null : hsnSac
          ..unit = _unit
          ..ratePaise = parseRupees(_price.text)
          ..rateIncludesTax = _includesTax
          ..gstRate = _gstRate
          ..trackStock = _trackStock
          ..stockQty = _trackStock ? (_quantity(_openingStock) ?? 0) : 0
          ..lowStockAt = lowStock));
      } else {
        await api.saveItem(
          existing.id,
          ItemUpdate((b) => b
            ..name = _name.text.trim()
            ..aliases.replace(_aliasList())
            ..hsnSac = hsnSac.isEmpty ? null : hsnSac
            ..unit = _unit
            ..ratePaise = parseRupees(_price.text)
            ..rateIncludesTax = _includesTax
            ..gstRate = _gstRate
            ..trackStock = _trackStock
            ..lowStockAt = lowStock
            ..archived = archived ?? existing.archived),
        );
      }
      if (mounted) Navigator.of(context).pop(true);
    } on ApiError catch (e) {
      if (!mounted) return;
      if (e.code == 'validation_failed' && e.fields.isNotEmpty) {
        setState(() => _serverErrors = e.fields);
        WidgetsBinding.instance.addPostFrameCallback((_) => _form.currentState?.validate());
      }
      showToast(context, l.saveFailed);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final existing = _item;
    final taxed = _taxed;
    final registered = currentBusiness(ref)?.gstType != GstType.unregistered;
    final quantityInput = [
      FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
      LengthLimitingTextInputFormatter(17),
    ];
    String? quantityCheck(String? v, String path) {
      final value = (v ?? '').trim();
      if (value.isEmpty) return _server(path);
      final q = parseQuantity(value);
      return q == null || q > 1000000000000 ? l.errQuantity : _server(path);
    }

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SingleChildScrollView(
        child: Form(
          key: _form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(existing == null ? l.addItem : l.editItem, style: t.titleLarge),
              const SizedBox(height: Space.lg),
              _field(l.itemName, _name, path: 'name', formatters: [LengthLimitingTextInputFormatter(100)],
                  validator: (v) => (v ?? '').trim().isEmpty ? l.errRequired : _server('name')),
              _field(
                l.itemAliases,
                _aliases,
                path: 'aliases',
                help: l.itemAliasesHelp,
                validator: (_) {
                  final list = _aliasList();
                  return list.length > 10 || list.any((a) => a.length > 60) ? l.errCheckField : _server('aliases');
                },
              ),
              // A bill of supply (composition) has HSN codes too; a plain bill needs none.
              if (registered)
                _field(
                  l.hsnSacOptional,
                  _hsnSac,
                  path: 'hsnSac',
                  keyboard: TextInputType.number,
                  formatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(8)],
                  validator: (v) => (v ?? '').isEmpty || RegExp(r'^([0-9]{4}|[0-9]{6}|[0-9]{8})$').hasMatch(v!)
                      ? _server('hsnSac')
                      : l.errHsnSac,
                ),
              DropdownButtonFormField<Unit>(
                initialValue: _unit,
                isExpanded: true,
                decoration: InputDecoration(labelText: l.unitLabel),
                items: [for (final u in unitChoices) DropdownMenuItem(value: u, child: Text(unitName(l, u)))],
                validator: (v) => v == null ? l.errRequired : _server('unit'),
                onChanged: (v) {
                  _clearServer('unit');
                  setState(() => _unit = v);
                },
              ),
              const SizedBox(height: Space.lg),
              _field(
                l.priceLabel,
                _price,
                path: 'ratePaise',
                keyboard: const TextInputType.numberWithOptions(decimal: true),
                formatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')), LengthLimitingTextInputFormatter(13)],
                validator: (v) {
                  final paise = parseRupees(v ?? '');
                  return paise == null || paise > 1000000000 ? l.errAmount : _server('ratePaise');
                },
              ),
              if (taxed) ...[
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  value: _includesTax,
                  onChanged: (v) => setState(() => _includesTax = v),
                  title: Text(l.rateIncludesTax),
                  subtitle: Text(l.rateIncludesTaxHelp),
                ),
                const SizedBox(height: Space.md),
                FormField<int>(
                  validator: (_) => _other || _rate != null ? _server('gstRate') : l.errRequired,
                  builder: (field) => Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(l.gstRateLabel, style: t.bodySmall),
                      const SizedBox(height: Space.sm),
                      ChoiceChips<int>(
                        options: {for (final r in _commonRates) r: formatGstRate(r), -1: l.gstRateOther},
                        selected: _other ? -1 : _rate,
                        onSelected: (v) {
                          _clearServer('gstRate');
                          setState(() {
                            _other = v == -1;
                            _rate = v == -1 ? null : v;
                          });
                          field.didChange(v);
                        },
                      ),
                      if (field.errorText case final error?)
                        Padding(
                          padding: const EdgeInsets.only(top: Space.xs),
                          child: Text(error, style: t.bodySmall?.copyWith(color: Theme.of(context).colorScheme.error)),
                        ),
                    ],
                  ),
                ),
                const SizedBox(height: Space.lg),
                if (_other)
                  _field(
                    l.gstRatePercent,
                    _otherRate,
                    path: 'gstRate',
                    keyboard: const TextInputType.numberWithOptions(decimal: true),
                    formatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')), LengthLimitingTextInputFormatter(6)],
                    validator: (v) {
                      final rate = parseGstRate(v ?? '');
                      return rate == null || rate > 10000 ? l.errGstRate : _server('gstRate');
                    },
                  ),
              ],
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _trackStock,
                onChanged: (v) => setState(() => _trackStock = v),
                title: Text(l.trackStock),
              ),
              if (_trackStock) ...[
                const SizedBox(height: Space.sm),
                // Stock is set once here; later it changes by bills and by hand (D6, D32).
                if (existing == null)
                  _field(
                    _unit == null ? l.openingStock : '${l.openingStock} (${unitName(l, _unit!)})',
                    _openingStock,
                    path: 'stockQty',
                    keyboard: const TextInputType.numberWithOptions(decimal: true),
                    formatters: quantityInput,
                    validator: (v) => quantityCheck(v, 'stockQty'),
                  )
                else
                  Padding(
                    padding: const EdgeInsets.only(bottom: Space.lg),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(l.stockNow('${formatQuantity(_stockQty)} ${unitName(l, existing.unit)}'), style: t.bodyLarge),
                        const SizedBox(height: Space.sm),
                        if (existing.trackStock)
                          OutlinedButton.icon(
                            onPressed: _saving ? null : () => _changeStock(existing),
                            icon: const Icon(Icons.swap_vert),
                            label: Text(l.changeStock),
                          )
                        else
                          Text(l.stockChangeLater, style: t.bodySmall),
                      ],
                    ),
                  ),
                _field(
                  l.lowStockAt,
                  _lowStock,
                  path: 'lowStockAt',
                  keyboard: const TextInputType.numberWithOptions(decimal: true),
                  formatters: quantityInput,
                  validator: (v) => quantityCheck(v, 'lowStockAt'),
                ),
              ],
              const SizedBox(height: Space.md),
              Wrap(
                alignment: WrapAlignment.end,
                spacing: Space.sm,
                runSpacing: Space.sm,
                children: [
                  if (existing != null)
                    Tooltip(
                      message: l.archiveHelp,
                      child: TextButton.icon(
                        onPressed: _saving ? null : () => _save(archived: !existing.archived),
                        icon: Icon(existing.archived ? Icons.unarchive_outlined : Icons.archive_outlined),
                        label: Text(existing.archived ? l.unarchive : l.archive),
                      ),
                    ),
                  TextButton(onPressed: _saving ? null : () => Navigator.of(context).pop(_stockChanged), child: Text(l.cancel)),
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

  Widget _field(
    String label,
    TextEditingController controller, {
    required String path,
    required FormFieldValidator<String> validator,
    String? help,
    TextInputType? keyboard,
    List<TextInputFormatter>? formatters,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: Space.lg),
      child: TextFormField(
        controller: controller,
        keyboardType: keyboard,
        inputFormatters: formatters,
        validator: validator,
        onChanged: (_) => _clearServer(path),
        decoration: InputDecoration(labelText: label, helperText: help, helperMaxLines: 3),
      ),
    );
  }
}
