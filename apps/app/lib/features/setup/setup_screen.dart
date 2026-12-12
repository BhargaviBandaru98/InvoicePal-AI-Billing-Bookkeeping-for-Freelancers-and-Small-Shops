import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api.dart';
import '../../core/config.dart';
import '../../core/session.dart';
import '../../core/settings.dart';
import '../../domain/gst.dart';
import '../../domain/reminders.dart';
import '../../domain/states.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/logo.dart';
import '../../ui/tokens.dart';

/// Screen ID `setup`: first sign-in only. Three short steps: business, GST, language and reminders.
/// The checks mirror BusinessSetup in packages/contract/openapi.yaml; the API checks again.
class SetupScreen extends ConsumerStatefulWidget {
  const SetupScreen({super.key});

  @override
  ConsumerState<SetupScreen> createState() => _SetupScreenState();
}

/// Which step shows each API field, to jump back to a field the API rejected.
int _stepOf(String path) => switch (path.split('.').first) {
      'name' || 'address' || 'stateCode' => 0,
      'gstType' || 'gstin' || 'invoicePrefix' => 1,
      _ => 2,
    };

class _SetupScreenState extends ConsumerState<SetupScreen> {
  final _forms = List.generate(3, (_) => GlobalKey<FormState>());
  final _name = TextEditingController();
  final _line1 = TextEditingController();
  final _line2 = TextEditingController();
  final _city = TextEditingController();
  final _pincode = TextEditingController();
  final _gstin = TextEditingController();
  final _prefix = TextEditingController(text: 'INV');
  final _phone = TextEditingController();

  int _step = 0;
  String? _stateCode;
  String _gstType = 'regular';
  String? _appLanguage;
  String? _customerLanguage;
  bool _reminders = true;
  bool _accepted = false;
  bool _saving = false;

  /// Fields the API rejected (path → message), shown until the field is edited.
  Map<String, String> _serverErrors = {};

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final current = Localizations.localeOf(context).languageCode;
    _appLanguage ??= current;
    _customerLanguage ??= current;
  }

  @override
  void dispose() {
    for (final c in [_name, _line1, _line2, _city, _pincode, _gstin, _prefix, _phone]) {
      c.dispose();
    }
    super.dispose();
  }

  bool get _registered => _gstType != 'unregistered';

  /// e.g. INV/2026-27/0001 (FR-2.3). The Indian financial year starts in April.
  String _exampleNumber() {
    final now = DateTime.now();
    final start = now.month >= 4 ? now.year : now.year - 1;
    final prefix = _prefix.text.isEmpty ? 'INV' : _prefix.text;
    return '$prefix/$start-${((start + 1) % 100).toString().padLeft(2, '0')}/0001';
  }

  String? _server(String path) => _serverErrors[path] == null ? null : AppLocalizations.of(context).errCheckField;

  void _clearServer(String path) {
    if (_serverErrors.containsKey(path)) setState(() => _serverErrors = {..._serverErrors}..remove(path));
  }

  String? _required(String? v, String path) =>
      (v == null || v.trim().isEmpty) ? AppLocalizations.of(context).errRequired : _server(path);

  String? _checkGstin(String? v) {
    final l = AppLocalizations.of(context);
    final value = (v ?? '').trim();
    if (value.isEmpty) return l.errRequired;
    return switch (checkGstin(value, stateCode: _stateCode)) {
      GstinProblem.format => l.errGstinFormat,
      GstinProblem.checksum => l.errGstinChecksum,
      GstinProblem.stateMismatch => l.errGstinState,
      null => _server('gstin'),
    };
  }

  void _next() {
    if (!(_forms[_step].currentState?.validate() ?? false)) return;
    if (_step < 2) {
      setState(() => _step++);
    } else {
      _submit();
    }
  }

  Future<void> _submit() async {
    final l = AppLocalizations.of(context);
    setState(() => _saving = true);
    final line2 = _line2.text.trim();
    final setup = BusinessSetup((b) => b
      ..name = _name.text.trim()
      ..address.line1 = _line1.text.trim()
      ..address.line2 = line2.isEmpty ? null : line2
      ..address.city = _city.text.trim()
      ..address.pincode = _pincode.text.trim()
      ..stateCode = StateCode.valueOf('n$_stateCode')
      ..gstType = GstType.valueOf(_gstType)
      ..gstin = _registered ? _gstin.text.trim() : null
      ..invoicePrefix = _prefix.text
      ..language = Language.valueOf(_customerLanguage!)
      ..reminderDefaults.enabled = _reminders
      ..reminderDefaults.daysFromDue.replace(defaultReminderDays)
      ..ownerPhone = _phone.text
      ..appLanguage = Language.valueOf(_appLanguage!)
      ..acceptTerms = true);
    try {
      final session = await ref.read(accountApiProvider).setUpBusiness(setup);
      await ref.read(settingsProvider.notifier).setLocale(Locale(_appLanguage!));
      ref.read(sessionProvider.notifier).setUpDone(session);
    } on ApiError catch (e) {
      if (!mounted) return;
      if (e.code == 'business_exists') {
        // Set up already (e.g. in another tab): load it.
        await ref.read(sessionProvider.notifier).retry();
      } else if (e.code == 'validation_failed' && e.fields.isNotEmpty) {
        setState(() {
          _serverErrors = e.fields;
          _step = e.fields.keys.map(_stepOf).reduce((a, b) => a < b ? a : b);
        });
        WidgetsBinding.instance.addPostFrameCallback((_) => _forms[_step].currentState?.validate());
        // Not every field the API can reject has a place to show it, so always say it was not saved.
        showToast(context, l.setupFailed);
      } else {
        showToast(context, l.setupFailed);
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final c = AppColors.of(context);
    final titles = [l.setupStepBusiness, l.setupStepGst, l.setupStepPreferences];

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(Space.xl),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 560),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Align(alignment: Alignment.centerLeft, child: LogoWithName()),
                  const SizedBox(height: Space.xl),
                  Text(l.setupTitle, style: t.headlineSmall),
                  const SizedBox(height: Space.sm),
                  Text('${l.setupStep(_step + 1)} · ${titles[_step]}', style: t.bodyMedium?.copyWith(color: c.muted)),
                  const SizedBox(height: Space.sm),
                  LinearProgressIndicator(value: (_step + 1) / 3),
                  const SizedBox(height: Space.xl),
                  AppCard(
                    // Typed values live in this state, so going back and forth keeps them.
                    child: Form(
                      key: _forms[_step],
                      child: [_businessStep, _gstStep, _preferencesStep][_step](l),
                    ),
                  ),
                  const SizedBox(height: Space.xl),
                  // The main button may shrink and wrap its label (long Telugu text on a 360 px phone).
                  Row(
                    mainAxisAlignment: _step > 0 ? MainAxisAlignment.spaceBetween : MainAxisAlignment.end,
                    children: [
                      if (_step > 0) ...[
                        TextButton(
                          onPressed: _saving ? null : () => setState(() => _step--),
                          child: Text(l.back),
                        ),
                        const SizedBox(width: Space.md),
                      ],
                      Flexible(
                        child: FilledButton(
                          onPressed: _saving ? null : _next,
                          child: _saving
                              ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2))
                              : Text(_step < 2 ? l.next : l.finishSetup, textAlign: TextAlign.center),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _field(
    String label,
    TextEditingController controller, {
    required String path,
    FormFieldValidator<String>? validator,
    String? hint,
    String? help,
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
        validator: validator ?? (v) => _required(v, path),
        onChanged: (_) => _clearServer(path),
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

  static final _upperAlnum = [
    FilteringTextInputFormatter.allow(RegExp('[A-Za-z0-9]')),
    TextInputFormatter.withFunction((_, v) => v.copyWith(text: v.text.toUpperCase())),
  ];

  Widget _businessStep(AppLocalizations l) {
    final lang = Localizations.localeOf(context).languageCode;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _field(l.businessName, _name, path: 'name', formatters: [LengthLimitingTextInputFormatter(100)]),
        _field(l.addressLine1, _line1,
            path: 'address.line1', hint: l.addressLine1Hint, formatters: [LengthLimitingTextInputFormatter(120)]),
        _field(l.addressLine2, _line2,
            path: 'address.line2', validator: (_) => _server('address.line2'), formatters: [LengthLimitingTextInputFormatter(120)]),
        _field(l.city, _city, path: 'address.city', formatters: [LengthLimitingTextInputFormatter(60)]),
        _field(
          l.pincode,
          _pincode,
          path: 'address.pincode',
          keyboard: TextInputType.number,
          formatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
          validator: (v) => RegExp(r'^[1-9][0-9]{5}$').hasMatch(v ?? '') ? _server('address.pincode') : l.errPincode,
        ),
        DropdownButtonFormField<String>(
          initialValue: _stateCode,
          isExpanded: true,
          decoration: InputDecoration(labelText: l.state),
          items: [
            for (final s in indianStates)
              DropdownMenuItem(value: s.code, child: Text(stateName(s, lang), overflow: TextOverflow.ellipsis)),
          ],
          validator: (v) => v == null ? l.errChooseState : _server('stateCode'),
          onChanged: (v) {
            _clearServer('stateCode');
            setState(() => _stateCode = v);
          },
        ),
      ],
    );
  }

  Widget _gstStep(AppLocalizations l) {
    final t = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(l.gstType, style: t.bodySmall),
        const SizedBox(height: Space.sm),
        ChoiceChips<String>(
          options: {'regular': l.gstRegular, 'composition': l.gstComposition, 'unregistered': l.gstUnregistered},
          selected: _gstType,
          onSelected: (v) => setState(() => _gstType = v),
        ),
        const SizedBox(height: Space.lg),
        if (_registered)
          _field(l.gstin, _gstin,
              path: 'gstin', hint: l.gstinHint, validator: _checkGstin, formatters: [..._upperAlnum, LengthLimitingTextInputFormatter(15)]),
        _field(
          l.invoicePrefix,
          _prefix,
          path: 'invoicePrefix',
          help: l.invoicePrefixHelp(_exampleNumber()),
          formatters: [..._upperAlnum, LengthLimitingTextInputFormatter(3)],
          validator: (v) => RegExp(r'^[A-Z0-9]{1,3}$').hasMatch(v ?? '') ? _server('invoicePrefix') : l.errPrefix,
        ),
      ],
    );
  }

  Widget _preferencesStep(AppLocalizations l) {
    final t = Theme.of(context).textTheme;
    final languages = {for (final locale in supportedAppLocales) locale.languageCode: languageName(locale)};
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(l.appLanguageLabel, style: t.bodySmall),
        const SizedBox(height: Space.sm),
        ChoiceChips<String>(
          options: languages,
          selected: _appLanguage,
          // Switch the app at once, so the rest of setup is in the chosen language.
          onSelected: (v) {
            setState(() => _appLanguage = v);
            ref.read(settingsProvider.notifier).setLocale(Locale(v));
          },
        ),
        const SizedBox(height: Space.lg),
        Text(l.customerLanguage, style: t.bodySmall),
        const SizedBox(height: Space.sm),
        ChoiceChips<String>(
          options: languages,
          selected: _customerLanguage,
          onSelected: (v) => setState(() => _customerLanguage = v),
        ),
        const SizedBox(height: Space.xl),
        _field(
          l.ownerPhone,
          _phone,
          path: 'ownerPhone',
          prefixText: '+91 ',
          help: l.ownerPhoneHelp,
          keyboard: TextInputType.phone,
          formatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(10)],
          validator: (v) => RegExp(r'^[6-9][0-9]{9}$').hasMatch(v ?? '') ? _server('ownerPhone') : l.errPhone,
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: _reminders,
          onChanged: (v) => setState(() => _reminders = v),
          title: Text(l.remindersLabel),
          subtitle: Text(l.remindersHelp),
        ),
        const SizedBox(height: Space.sm),
        FormField<bool>(
          validator: (_) => _accepted ? null : l.errAcceptTerms,
          builder: (field) => Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                value: _accepted,
                onChanged: (v) {
                  setState(() => _accepted = v ?? false);
                  field.didChange(v);
                },
                title: Text(l.acceptTerms),
              ),
              Wrap(
                children: [
                  TextButton(
                    onPressed: () => launchUrl(legalPageUrl('terms', Localizations.localeOf(context).languageCode)),
                    child: Text(l.termsLink),
                  ),
                  TextButton(
                    onPressed: () => launchUrl(legalPageUrl('privacy', Localizations.localeOf(context).languageCode)),
                    child: Text(l.privacyLink),
                  ),
                ],
              ),
              if (field.errorText case final error?)
                Text(error, style: t.bodySmall?.copyWith(color: Theme.of(context).colorScheme.error)),
            ],
          ),
        ),
      ],
    );
  }
}
