import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/api.dart';
import '../../core/session.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../setup/shop_fields.dart';

/// Settings → Shop details (D28): what is printed at the top of every bill, and whether the shop charges GST.
/// Bills already issued keep the details they were issued with.
class ShopDetailsForm extends ConsumerStatefulWidget {
  const ShopDetailsForm({super.key, required this.business});
  final Business business;

  @override
  ConsumerState<ShopDetailsForm> createState() => _ShopDetailsFormState();
}

class _ShopDetailsFormState extends ConsumerState<ShopDetailsForm> {
  final _form = GlobalKey<FormState>();
  late final _shop = ShopInput(widget.business);
  late final _phone = TextEditingController(text: widget.business.billPhone);
  late final _line = TextEditingController(text: widget.business.billLine);
  bool _saving = false;

  @override
  void dispose() {
    _shop.dispose();
    _phone.dispose();
    _line.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!(_form.currentState?.validate() ?? false)) return;
    final l = AppLocalizations.of(context);
    final session = ref.read(sessionProvider.notifier);
    final phone = _phone.text;
    final line = _line.text.trim();
    final change = wholeBusiness(widget.business).rebuild(
      (b) => b
        ..name = _shop.name.text.trim()
        ..address = _shop.address
        ..stateCode = StateCode.valueOf('n${_shop.stateCode}')
        ..gstType = _shop.gstType
        ..gstin = _shop.gstinOrNull
        ..billPhone = phone.isEmpty ? null : phone
        ..billLine = line.isEmpty ? null : line
        ..invoicePrefix = _shop.prefix.text,
    );
    final startsGst = _shop.gstType == GstType.regular && widget.business.gstType != GstType.regular;
    setState(() => _saving = true);
    try {
      session.businessChanged(await ref.read(accountApiProvider).updateBusiness(change));
      if (!mounted) return;
      // Items saved without GST have rate 0: the owner has to give each its rate before billing.
      showToast(context, startsGst ? l.setItemGstRates : l.settingsSaved);
      Navigator.of(context).pop();
    } on ApiError catch (e) {
      if (!mounted) return;
      _shop.serverErrors = {...e.fields};
      _form.currentState?.validate();
      showToast(context, l.saveFailed);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SingleChildScrollView(
        child: Form(
          key: _form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(l.shopDetails, style: t.titleLarge),
              const SizedBox(height: Space.xs),
              Text(l.shopDetailsHelp, style: t.bodySmall),
              const SizedBox(height: Space.lg),
              ShopAddressFields(_shop),
              const SizedBox(height: Space.lg),
              ShopField(
                _shop,
                path: 'billPhone',
                label: l.billPhone,
                controller: _phone,
                prefixText: '+91 ',
                keyboard: TextInputType.phone,
                formatters: mobileFormatters,
                check: (v) => v.isEmpty || isMobile(v) ? null : l.errPhone,
              ),
              ShopField(
                _shop,
                path: 'billLine',
                label: l.billLine,
                controller: _line,
                help: l.billLineHelp,
                formatters: [LengthLimitingTextInputFormatter(100)],
                check: (_) => null,
              ),
              const SizedBox(height: Space.sm),
              ShopGstFields(_shop),
              Wrap(
                alignment: WrapAlignment.end,
                spacing: Space.sm,
                runSpacing: Space.sm,
                children: [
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
