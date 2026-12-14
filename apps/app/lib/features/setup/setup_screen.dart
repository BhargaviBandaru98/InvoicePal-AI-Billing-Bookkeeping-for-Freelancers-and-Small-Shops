import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api.dart';
import '../../core/config.dart';
import '../../core/session.dart';
import '../../core/settings.dart';
import '../../domain/reminders.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/logo.dart';
import '../../ui/tokens.dart';
import '../settings/your_data.dart' show keepBillsOptions;
import 'shop_fields.dart';

/// Screen ID `setup`: first sign-in only. Three short steps: business, GST, language and reminders.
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
  final _shop = ShopInput();
  final _phone = TextEditingController();

  int _step = 0;
  String? _appLanguage;
  String? _customerLanguage;
  bool _printPhone = true;
  bool _reminders = true;
  KeepBills _keepBills = KeepBills.eightYears;
  bool _accepted = false;
  bool _saving = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final current = Localizations.localeOf(context).languageCode;
    _appLanguage ??= current;
    _customerLanguage ??= current;
  }

  @override
  void dispose() {
    _shop.dispose();
    _phone.dispose();
    super.dispose();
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
    final setup = BusinessSetup((b) => b
      ..name = _shop.name.text.trim()
      ..address = _shop.address
      ..stateCode = StateCode.valueOf('n${_shop.stateCode}')
      ..gstType = _shop.gstType
      ..gstin = _shop.gstinOrNull
      ..billPhone = _printPhone ? _phone.text : null
      ..invoicePrefix = _shop.prefix.text
      ..language = Language.valueOf(_customerLanguage!)
      ..reminderDefaults.enabled = _reminders
      ..reminderDefaults.daysFromDue.replace(defaultReminderDays)
      ..keepBills = _keepBills
      ..ownerPhone = _phone.text
      ..appLanguage = Language.valueOf(_appLanguage!)
      ..acceptTerms = true);
    try {
      final session = await ref.read(accountApiProvider).setUpBusiness(setup);
      await ref.read(settingsProvider.notifier).setLocale(Locale(_appLanguage!));
      ref.read(sessionProvider.notifier).sessionChanged(session);
    } on ApiError catch (e) {
      if (!mounted) return;
      if (e.code == 'business_exists') {
        // Set up already (e.g. in another tab): load it.
        await ref.read(sessionProvider.notifier).retry();
      } else if (e.code == 'validation_failed' && e.fields.isNotEmpty) {
        setState(() {
          _shop.serverErrors = {...e.fields};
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
                      child: switch (_step) {
                        0 => ShopAddressFields(_shop),
                        1 => ShopGstFields(_shop),
                        _ => _preferencesStep(l),
                      },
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
        ShopField(
          _shop,
          path: 'ownerPhone',
          label: l.ownerPhone,
          controller: _phone,
          prefixText: '+91 ',
          help: l.ownerPhoneHelp,
          keyboard: TextInputType.phone,
          formatters: mobileFormatters,
          check: (v) => isMobile(v) ? null : l.errPhone,
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: _printPhone,
          onChanged: (v) => setState(() => _printPhone = v),
          title: Text(l.printPhone),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: _reminders,
          onChanged: (v) => setState(() => _reminders = v),
          title: Text(l.remindersLabel),
          subtitle: Text(l.remindersHelp),
        ),
        const SizedBox(height: Space.lg),
        Text(l.keepBillsTitle, style: t.bodySmall),
        const SizedBox(height: Space.sm),
        ChoiceChips<KeepBills>(
          options: keepBillsOptions(l),
          selected: _keepBills,
          onSelected: (v) => setState(() => _keepBills = v),
        ),
        const SizedBox(height: Space.sm),
        Text('${l.keepBillsHelp} ${l.keepBillsLater}', style: t.bodySmall?.copyWith(color: AppColors.of(context).muted)),
        const SizedBox(height: Space.lg),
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
