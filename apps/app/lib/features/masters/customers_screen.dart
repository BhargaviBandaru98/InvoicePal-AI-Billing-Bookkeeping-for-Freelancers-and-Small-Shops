import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/api.dart';
import '../../core/session.dart';
import '../../core/settings.dart';
import '../../domain/gst.dart';
import '../../domain/states.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../payments/ledger_screen.dart' show balanceText;
import 'master_list.dart';

/// Screen ID `customers.list` (FR-3.1, FR-3.3), with each customer's balance (FR-5.4). A row opens the
/// customer's ledger, where the details are edited too.
class CustomersScreen extends ConsumerWidget {
  const CustomersScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final api = ref.watch(masterApiProvider);
    final lang = Localizations.localeOf(context).languageCode;
    return MasterList<Customer>(
      reloadKey: ref.watch(ledgerChangesProvider),
      title: l.navCustomers,
      addLabel: l.addCustomer,
      searchHint: l.searchCustomers,
      emptyIcon: Icons.people_outline,
      emptyTitle: l.noCustomersTitle,
      emptyBody: l.noCustomersBody,
      load: ({query, required includeArchived, required filter, required offset}) async {
        final page = await api.listCustomers(query: query, includeArchived: includeArchived, offset: offset);
        return (rows: page.data.toList(), nextOffset: page.nextOffset);
      },
      // The list says "Saved" itself only for a new customer; opening a row goes to the ledger.
      savedToast: false,
      onAdd: () async {
        final saved = await _openForm(context, null);
        if (saved && context.mounted) showToast(context, l.saved);
        return saved;
      },
      onOpen: (customer) async {
        await context.push('/app/customers/${customer.id}');
        return true; // Balances may have changed there.
      },
      rowBuilder: (context, c) {
        final state = indianStates.where((s) => s.code == _code(c.stateCode)).firstOrNull;
        final details = [
          if (c.whatsapp case final phone?) '+91 $phone',
          if (state case final s?) stateName(s, lang),
          ?c.gstin,
        ].join(' · ');
        return ListTile(
          title: Text(c.name),
          subtitle: details.isEmpty ? null : Text(details),
          trailing: c.archived
              ? TagLabel(l.archivedBadge)
              : Text(
                  balanceText(l, c.balancePaise),
                  style: TextStyle(color: c.balancePaise > 0 ? AppColors.of(context).due : AppColors.of(context).muted),
                ),
        );
      },
    );
  }

  Future<bool> _openForm(BuildContext context, Customer? customer) async =>
      await showAppSheet<bool>(context, builder: (_) => CustomerForm(customer: customer)) ?? false;
}

/// "n36" (the generated enum's name) → "36".
String _code(StateCode code) => code.name.substring(1);

/// Add or edit a customer. Pops true when saved. Checks mirror CustomerCreate/CustomerUpdate in
/// packages/contract/openapi.yaml; the API checks again.
class CustomerForm extends ConsumerStatefulWidget {
  const CustomerForm({super.key, this.customer});
  final Customer? customer;

  @override
  ConsumerState<CustomerForm> createState() => _CustomerFormState();
}

class _CustomerFormState extends ConsumerState<CustomerForm> {
  final _form = GlobalKey<FormState>();
  late final _name = TextEditingController(text: widget.customer?.name);
  late final _whatsapp = TextEditingController(text: widget.customer?.whatsapp);
  late final _gstin = TextEditingController(text: widget.customer?.gstin);
  late final _line1 = TextEditingController(text: widget.customer?.address?.line1);
  late final _line2 = TextEditingController(text: widget.customer?.address?.line2);
  late final _city = TextEditingController(text: widget.customer?.address?.city);
  late final _pincode = TextEditingController(text: widget.customer?.address?.pincode);
  late String _stateCode;
  late String _language;
  late bool _remindersOff = widget.customer?.remindersOff ?? false;
  bool _saving = false;
  Map<String, String> _serverErrors = {};

  @override
  void initState() {
    super.initState();
    // A new customer starts with the shop's state and bill language.
    final business = switch (ref.read(sessionProvider)) {
      SignedIn(:final session) => session.business,
      _ => null,
    };
    _stateCode = _code(widget.customer?.stateCode ?? business?.stateCode ?? StateCode.n36);
    _language = (widget.customer?.language ?? business?.language ?? Language.en).name;
  }

  @override
  void dispose() {
    for (final c in [_name, _whatsapp, _gstin, _line1, _line2, _city, _pincode]) {
      c.dispose();
    }
    super.dispose();
  }

  String? _server(String path) => _serverErrors[path] == null ? null : AppLocalizations.of(context).errCheckField;

  void _clearServer(String path) {
    if (_serverErrors.containsKey(path)) setState(() => _serverErrors = {..._serverErrors}..remove(path));
  }

  bool get _hasAddress => [_line1, _line2, _city, _pincode].any((c) => c.text.trim().isNotEmpty);

  String? _addressPart(String? v, String path) =>
      _hasAddress && (v ?? '').trim().isEmpty ? AppLocalizations.of(context).errAddressIncomplete : _server(path);

  Address? _address() {
    if (!_hasAddress) return null;
    final line2 = _line2.text.trim();
    return Address((b) => b
      ..line1 = _line1.text.trim()
      ..line2 = line2.isEmpty ? null : line2
      ..city = _city.text.trim()
      ..pincode = _pincode.text.trim());
  }

  Future<void> _save({bool? archived}) async {
    if (!(_form.currentState?.validate() ?? false)) return;
    final l = AppLocalizations.of(context);
    final api = ref.read(masterApiProvider);
    final whatsapp = _whatsapp.text.trim();
    final gstin = _gstin.text.trim();
    final address = _address();
    final existing = widget.customer;
    setState(() => _saving = true);
    try {
      if (existing == null) {
        await api.createCustomer(CustomerCreate((b) => b
          ..name = _name.text.trim()
          ..whatsapp = whatsapp.isEmpty ? null : whatsapp
          ..gstin = gstin.isEmpty ? null : gstin
          ..stateCode = StateCode.valueOf('n$_stateCode')
          ..address = address?.toBuilder()
          ..language = Language.valueOf(_language)
          ..remindersOff = _remindersOff));
      } else {
        await api.saveCustomer(
          existing.id,
          CustomerUpdate((b) => b
            ..name = _name.text.trim()
            ..whatsapp = whatsapp.isEmpty ? null : whatsapp
            ..gstin = gstin.isEmpty ? null : gstin
            ..stateCode = StateCode.valueOf('n$_stateCode')
            ..address = address?.toBuilder()
            ..language = Language.valueOf(_language)
            ..remindersOff = _remindersOff
            ..archived = archived ?? existing.archived),
        );
      }
      if (!mounted) return;
      ref.read(remindersChangedProvider.notifier).changed();
      Navigator.of(context).pop(true);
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
    final lang = Localizations.localeOf(context).languageCode;
    final existing = widget.customer;
    return Padding(
      // Keep the fields above the phone keyboard.
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SingleChildScrollView(
        child: Form(
          key: _form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(existing == null ? l.addCustomer : l.editCustomer, style: t.titleLarge),
              const SizedBox(height: Space.lg),
              _field(l.customerName, _name, path: 'name', formatters: [LengthLimitingTextInputFormatter(100)],
                  validator: (v) => (v ?? '').trim().isEmpty ? l.errRequired : _server('name')),
              _field(
                l.whatsappOptional,
                _whatsapp,
                path: 'whatsapp',
                prefixText: '+91 ',
                keyboard: TextInputType.phone,
                formatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(10)],
                validator: (v) => (v ?? '').isEmpty || RegExp(r'^[6-9][0-9]{9}$').hasMatch(v!) ? _server('whatsapp') : l.errPhone,
              ),
              DropdownButtonFormField<String>(
                initialValue: _stateCode,
                isExpanded: true,
                decoration: InputDecoration(labelText: l.state),
                items: [
                  for (final s in indianStates)
                    DropdownMenuItem(value: s.code, child: Text(stateName(s, lang), overflow: TextOverflow.ellipsis)),
                ],
                validator: (_) => _server('stateCode'),
                onChanged: (v) {
                  _clearServer('stateCode');
                  if (v != null) setState(() => _stateCode = v);
                },
              ),
              const SizedBox(height: Space.lg),
              _field(
                l.gstinOptional,
                _gstin,
                path: 'gstin',
                hint: l.gstinHint,
                formatters: [
                  FilteringTextInputFormatter.allow(RegExp('[A-Za-z0-9]')),
                  TextInputFormatter.withFunction((_, v) => v.copyWith(text: v.text.toUpperCase())),
                  LengthLimitingTextInputFormatter(15),
                ],
                validator: (v) {
                  final value = (v ?? '').trim();
                  if (value.isEmpty) return _server('gstin');
                  return switch (checkGstin(value, stateCode: _stateCode)) {
                    GstinProblem.format => l.errGstinFormat,
                    GstinProblem.checksum => l.errGstinChecksum,
                    GstinProblem.stateMismatch => l.errGstinState,
                    null => _server('gstin'),
                  };
                },
              ),
              Text(l.addressOptional, style: t.bodySmall),
              const SizedBox(height: Space.sm),
              _field(l.addressLine1, _line1, path: 'address.line1', formatters: [LengthLimitingTextInputFormatter(120)],
                  validator: (v) => _addressPart(v, 'address.line1')),
              _field(l.addressLine2, _line2, path: 'address.line2', formatters: [LengthLimitingTextInputFormatter(120)],
                  validator: (_) => _server('address.line2')),
              _field(l.city, _city, path: 'address.city', formatters: [LengthLimitingTextInputFormatter(60)],
                  validator: (v) => _addressPart(v, 'address.city')),
              _field(
                l.pincode,
                _pincode,
                path: 'address.pincode',
                keyboard: TextInputType.number,
                formatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
                validator: (v) {
                  if (!_hasAddress) return _server('address.pincode');
                  return RegExp(r'^[1-9][0-9]{5}$').hasMatch(v ?? '') ? _server('address.pincode') : l.errPincode;
                },
              ),
              Text(l.customerLanguageLabel, style: t.bodySmall),
              const SizedBox(height: Space.sm),
              ChoiceChips<String>(
                options: {for (final locale in supportedAppLocales) locale.languageCode: languageName(locale)},
                selected: _language,
                onSelected: (v) => setState(() => _language = v),
              ),
              const SizedBox(height: Space.sm),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: !_remindersOff,
                onChanged: (v) => setState(() => _remindersOff = !v),
                title: Text(l.remindersLabel),
                subtitle: Text(l.customerRemindersHelp),
              ),
              const SizedBox(height: Space.xl),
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
                  TextButton(onPressed: _saving ? null : () => Navigator.of(context).pop(false), child: Text(l.cancel)),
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
    String? hint,
    TextInputType? keyboard,
    List<TextInputFormatter>? formatters,
    String? prefixText,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: Space.lg),
      child: TextFormField(
        controller: controller,
        keyboardType: keyboard,
        inputFormatters: formatters,
        validator: validator,
        onChanged: (_) => _clearServer(path),
        decoration: InputDecoration(labelText: label, hintText: hint, prefixText: prefixText),
      ),
    );
  }
}
