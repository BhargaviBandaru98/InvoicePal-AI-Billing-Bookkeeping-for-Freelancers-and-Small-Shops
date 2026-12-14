import 'package:flutter/services.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../domain/gst.dart';
import '../../domain/states.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/tokens.dart';

/// The shop's details as typed, for business setup and for Settings → Shop details (D28).
/// The checks mirror BusinessSetup and BusinessUpdate in packages/contract/openapi.yaml; the API checks again.
class ShopInput {
  ShopInput([Business? business])
    : name = TextEditingController(text: business?.name),
      line1 = TextEditingController(text: business?.address.line1),
      line2 = TextEditingController(text: business?.address.line2),
      city = TextEditingController(text: business?.address.city),
      pincode = TextEditingController(text: business?.address.pincode),
      gstin = TextEditingController(text: business?.gstin),
      prefix = TextEditingController(text: business?.invoicePrefix ?? 'INV'),
      stateCode = business?.stateCode.name.substring(1),
      gstType = business?.gstType;

  final TextEditingController name, line1, line2, city, pincode, gstin, prefix;
  String? stateCode;

  /// Null until the owner says whether the shop has a GST number: it decides what every bill looks like.
  GstType? gstType;

  /// Fields the API rejected (path → message), shown until the field is edited.
  Map<String, String> serverErrors = {};

  bool get registered => gstType != null && gstType != GstType.unregistered;

  AddressBuilder get address {
    final second = line2.text.trim();
    return AddressBuilder()
      ..line1 = line1.text.trim()
      ..line2 = second.isEmpty ? null : second
      ..city = city.text.trim()
      ..pincode = pincode.text.trim();
  }

  String? get gstinOrNull => registered ? gstin.text.trim() : null;

  void dispose() {
    for (final c in [name, line1, line2, city, pincode, gstin, prefix]) {
      c.dispose();
    }
  }
}

/// The whole business record, as `PUT /business` takes it, for a screen that changes a part of it (D28).
BusinessUpdate wholeBusiness(Business b) => BusinessUpdate(
  (u) => u
    ..name = b.name
    ..address.replace(b.address)
    ..stateCode = b.stateCode
    ..gstType = b.gstType
    ..gstin = b.gstin
    ..billPhone = b.billPhone
    ..billLine = b.billLine
    ..invoicePrefix = b.invoicePrefix
    ..language = b.language
    ..reminderDefaults.replace(b.reminderDefaults)
    ..monthStartDay = b.monthStartDay
    ..keepBills = b.keepBills
    ..keepBillsYears = b.keepBillsYears
    ..billStyle = b.billStyle?.toBuilder(),
);

/// One text field of the shop. [check] returns what is wrong; without it the field must not be empty.
class ShopField extends StatelessWidget {
  const ShopField(
    this.shop, {
    super.key,
    required this.path,
    required this.label,
    required this.controller,
    this.check,
    this.hint,
    this.help,
    this.keyboard,
    this.formatters,
    this.prefixText,
  });

  final ShopInput shop;
  final String path;
  final String label;
  final TextEditingController controller;
  final String? Function(String value)? check;
  final String? hint;
  final String? help;
  final TextInputType? keyboard;
  final List<TextInputFormatter>? formatters;
  final String? prefixText;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final check = this.check ?? (v) => v.isEmpty ? l.errRequired : null;
    return Padding(
      padding: const EdgeInsets.only(bottom: Space.lg),
      child: TextFormField(
        controller: controller,
        keyboardType: keyboard,
        inputFormatters: formatters,
        validator: (v) => check((v ?? '').trim()) ?? (shop.serverErrors.containsKey(path) ? l.errCheckField : null),
        onChanged: (_) => shop.serverErrors.remove(path),
        decoration: InputDecoration(
          labelText: label,
          hintText: hint,
          helperText: help,
          helperMaxLines: 3,
          prefixText: prefixText,
        ),
      ),
    );
  }
}

/// A 10-digit Indian mobile number.
bool isMobile(String value) => RegExp(r'^[6-9][0-9]{9}$').hasMatch(value);

final mobileFormatters = [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(10)];

final _upperAlnum = [
  FilteringTextInputFormatter.allow(RegExp('[A-Za-z0-9]')),
  TextInputFormatter.withFunction((_, v) => v.copyWith(text: v.text.toUpperCase())),
];

/// Name, address and state.
class ShopAddressFields extends StatelessWidget {
  const ShopAddressFields(this.shop, {super.key});
  final ShopInput shop;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final lang = Localizations.localeOf(context).languageCode;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ShopField(
          shop,
          path: 'name',
          label: l.businessName,
          controller: shop.name,
          formatters: [LengthLimitingTextInputFormatter(100)],
        ),
        ShopField(
          shop,
          path: 'address.line1',
          label: l.addressLine1,
          controller: shop.line1,
          hint: l.addressLine1Hint,
          formatters: [LengthLimitingTextInputFormatter(120)],
        ),
        ShopField(
          shop,
          path: 'address.line2',
          label: l.addressLine2,
          controller: shop.line2,
          check: (_) => null,
          formatters: [LengthLimitingTextInputFormatter(120)],
        ),
        ShopField(
          shop,
          path: 'address.city',
          label: l.city,
          controller: shop.city,
          formatters: [LengthLimitingTextInputFormatter(60)],
        ),
        ShopField(
          shop,
          path: 'address.pincode',
          label: l.pincode,
          controller: shop.pincode,
          keyboard: TextInputType.number,
          formatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
          check: (v) => RegExp(r'^[1-9][0-9]{5}$').hasMatch(v) ? null : l.errPincode,
        ),
        DropdownButtonFormField<String>(
          initialValue: shop.stateCode,
          isExpanded: true,
          decoration: InputDecoration(labelText: l.state),
          items: [
            for (final s in indianStates)
              DropdownMenuItem(
                value: s.code,
                child: Text(stateName(s, lang), overflow: TextOverflow.ellipsis),
              ),
          ],
          validator: (v) => v == null
              ? l.errChooseState
              : shop.serverErrors.containsKey('stateCode')
              ? l.errCheckField
              : null,
          onChanged: (v) {
            shop.serverErrors.remove('stateCode');
            shop.stateCode = v;
          },
        ),
      ],
    );
  }
}

/// Whether the shop has a GST number (FR-2.1, D28), asked in plain words, with the GSTIN when it has one,
/// and how its bills are numbered.
class ShopGstFields extends StatefulWidget {
  const ShopGstFields(this.shop, {super.key});
  final ShopInput shop;

  @override
  State<ShopGstFields> createState() => _ShopGstFieldsState();
}

class _ShopGstFieldsState extends State<ShopGstFields> {
  /// e.g. INV/2026-27/0001 (FR-2.3). The Indian financial year starts in April.
  String _exampleNumber() {
    final now = DateTime.now();
    final start = now.month >= 4 ? now.year : now.year - 1;
    final prefix = widget.shop.prefix.text.isEmpty ? 'INV' : widget.shop.prefix.text;
    return '$prefix/$start-${((start + 1) % 100).toString().padLeft(2, '0')}/0001';
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final shop = widget.shop;
    final choices = [
      (GstType.unregistered, l.gstUnregistered, l.gstUnregisteredHelp),
      (GstType.regular, l.gstRegular, l.gstRegularHelp),
      (GstType.composition, l.gstComposition, l.gstCompositionHelp),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(l.gstType, style: t.titleSmall),
        const SizedBox(height: Space.sm),
        FormField<GstType>(
          validator: (_) => shop.gstType == null ? l.errRequired : null,
          builder: (field) => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              RadioGroup<GstType>(
                groupValue: shop.gstType,
                onChanged: (v) {
                  setState(() => shop.gstType = v);
                  field.didChange(v);
                },
                child: Column(
                  children: [
                    for (final (type, title, help) in choices)
                      RadioListTile<GstType>(
                        contentPadding: EdgeInsets.zero,
                        value: type,
                        title: Text(title),
                        subtitle: Text(help),
                      ),
                  ],
                ),
              ),
              if (field.errorText case final error?)
                Text(error, style: t.bodySmall?.copyWith(color: Theme.of(context).colorScheme.error)),
            ],
          ),
        ),
        const SizedBox(height: Space.lg),
        if (shop.registered)
          ShopField(
            shop,
            path: 'gstin',
            label: l.gstin,
            controller: shop.gstin,
            hint: l.gstinHint,
            formatters: [..._upperAlnum, LengthLimitingTextInputFormatter(15)],
            check: (v) => v.isEmpty
                ? l.errRequired
                : switch (checkGstin(v, stateCode: shop.stateCode)) {
                    GstinProblem.format => l.errGstinFormat,
                    GstinProblem.checksum => l.errGstinChecksum,
                    GstinProblem.stateMismatch => l.errGstinState,
                    null => null,
                  },
          ),
        ShopField(
          shop,
          path: 'invoicePrefix',
          label: l.invoicePrefix,
          controller: shop.prefix,
          help: l.invoicePrefixHelp(_exampleNumber()),
          formatters: [..._upperAlnum, LengthLimitingTextInputFormatter(3)],
          check: (v) => RegExp(r'^[A-Z0-9]{1,3}$').hasMatch(v) ? null : l.errPrefix,
        ),
      ],
    );
  }
}
