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
import '../invoices/invoice_common.dart' show newIdempotencyKey;

/// Changes an item's stock by hand: what came in, what went out other than by a bill, or what was counted
/// (FR-9.1, D32). Pops the item with its new stock.
class StockDialog extends ConsumerStatefulWidget {
  const StockDialog({super.key, required this.item, required this.stockQty});
  final Item item;
  final int stockQty;

  @override
  ConsumerState<StockDialog> createState() => _StockDialogState();
}

class _StockDialogState extends ConsumerState<StockDialog> {
  final _key = newIdempotencyKey();
  final _quantity = TextEditingController();
  StockAction _action = StockAction.add;
  bool _error = false;
  bool _busy = false;

  @override
  void dispose() {
    _quantity.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final l = AppLocalizations.of(context);
    final qty = parseQuantity(_quantity.text);
    final ok = qty != null && qty <= 1000000000000 && (qty > 0 || _action == StockAction.count);
    setState(() => _error = !ok);
    if (!ok) return;
    setState(() => _busy = true);
    try {
      final change = StockAdjust(
        (b) => b
          ..action = _action
          ..qty = qty,
      );
      final item = await ref.read(masterApiProvider).adjustStock(widget.item.id, _key, change);
      if (mounted) Navigator.of(context).pop(item);
    } on ApiError {
      if (!mounted) return;
      setState(() => _busy = false);
      showToast(context, l.saveFailed);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final unit = unitName(l, widget.item.unit);
    return AlertDialog(
      title: Text(l.changeStock),
      content: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('${widget.item.name} · ${l.stockNow('${formatQuantity(widget.stockQty)} $unit')}'),
            const SizedBox(height: Space.lg),
            ChoiceChips<StockAction>(
              options: {
                StockAction.add: l.stockCameIn,
                StockAction.remove: l.stockWentOut,
                StockAction.count: l.stockCounted,
              },
              selected: _action,
              onSelected: (a) => setState(() => _action = a),
            ),
            const SizedBox(height: Space.lg),
            TextField(
              controller: _quantity,
              autofocus: true,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
                LengthLimitingTextInputFormatter(17),
              ],
              decoration: InputDecoration(
                labelText: l.stockQuantity(unit),
                errorText: _error ? l.errQuantity : null,
                helperText: _action == StockAction.remove ? l.stockWentOutHelp : null,
                helperMaxLines: 4,
              ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: _busy ? null : () => Navigator.of(context).pop(), child: Text(l.cancel)),
        FilledButton(onPressed: _busy ? null : _save, child: Text(l.save)),
      ],
    );
  }
}
