import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/session.dart';
import '../../core/settings.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../reminders/reminder_settings.dart';
import 'bill_design.dart';
import 'shop_details.dart';
import 'your_data.dart';

/// Account (sign out), shop details, payment reminders, theme and language, and the shop's data.
class SettingsScreen extends ConsumerWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final settings = ref.watch(settingsProvider);
    final controller = ref.read(settingsProvider.notifier);
    final current = Localizations.localeOf(context);

    return SingleChildScrollView(
      padding: const EdgeInsets.all(Space.xl),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 640),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(l.navSettings, style: t.headlineMedium),
            const SizedBox(height: Space.xl),
            if (ref.watch(sessionProvider) case SignedIn(:final session)) ...[
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(l.account, style: t.titleLarge),
                    const SizedBox(height: Space.sm),
                    Text(l.signedInAs(session.user.email ?? session.user.name), style: t.bodyMedium),
                    const SizedBox(height: Space.lg),
                    OutlinedButton.icon(
                      onPressed: () => ref.read(sessionProvider.notifier).signOut(),
                      icon: const Icon(Icons.logout),
                      label: Text(l.signOut),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: Space.lg),
              if (session.business case final business?) ...[
                AppCard(
                  padding: EdgeInsets.zero,
                  child: ListTile(
                    leading: const Icon(Icons.storefront_outlined),
                    title: Text(l.shopDetails),
                    subtitle: Text(l.shopDetailsHint),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => showAppSheet<void>(context, builder: (_) => ShopDetailsForm(business: business)),
                  ),
                ),
                const SizedBox(height: Space.lg),
                AppCard(
                  padding: EdgeInsets.zero,
                  child: ListTile(
                    leading: const Icon(Icons.receipt_long_outlined),
                    title: Text(l.billDesign),
                    subtitle: Text(l.billDesignHint),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => showAppSheet<void>(context, builder: (_) => BillDesignForm(business: business)),
                  ),
                ),
                const SizedBox(height: Space.lg),
              ],
              const ReminderSettings(),
              const SizedBox(height: Space.lg),
              if (session.staff) ...[
                AppCard(
                  padding: EdgeInsets.zero,
                  child: ListTile(
                    leading: const Icon(Icons.troubleshoot_outlined),
                    title: Text(l.agentRuns),
                    subtitle: Text(l.agentRunsHint),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => context.go('/app/settings/agent-runs'),
                  ),
                ),
                const SizedBox(height: Space.lg),
              ],
            ],
            AppCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(l.settingsAppearance, style: t.titleLarge),
                  const SizedBox(height: Space.lg),
                  Text(l.theme, style: t.bodySmall),
                  const SizedBox(height: Space.sm),
                  SegmentedButton<ThemeMode>(
                    segments: [
                      ButtonSegment(value: ThemeMode.system, label: Text(l.themeSystem), icon: const Icon(Icons.brightness_auto_outlined)),
                      ButtonSegment(value: ThemeMode.light, label: Text(l.themeLight), icon: const Icon(Icons.light_mode_outlined)),
                      ButtonSegment(value: ThemeMode.dark, label: Text(l.themeDark), icon: const Icon(Icons.dark_mode_outlined)),
                    ],
                    selected: {settings.themeMode},
                    onSelectionChanged: (s) async {
                      await controller.setThemeMode(s.first);
                      if (context.mounted) showToast(context, l.settingsSaved);
                    },
                  ),
                  const SizedBox(height: Space.xl),
                  Text(l.language, style: t.bodySmall),
                  const SizedBox(height: Space.sm),
                  ChoiceChips<String>(
                    options: {for (final locale in supportedAppLocales) locale.languageCode: languageName(locale)},
                    selected: current.languageCode,
                    onSelected: (code) async {
                      await controller.setLocale(Locale(code));
                      if (context.mounted) showToast(context, AppLocalizations.of(context).settingsSaved);
                    },
                  ),
                ],
              ),
            ),
            if (ref.watch(sessionProvider) case SignedIn(:final session) when session.business != null) ...[
              const SizedBox(height: Space.lg),
              YourData(business: session.business!, deletionDate: session.user.deletionDate),
            ],
          ],
        ),
      ),
    );
  }
}
