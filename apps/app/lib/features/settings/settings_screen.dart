import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/settings.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';

/// Phase 1 settings: theme and language. Business and account settings come with sign-in.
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
                  // Chips wrap to a new line instead of squeezing long names (SegmentedButton clipped them).
                  Wrap(
                    spacing: Space.sm,
                    runSpacing: Space.sm,
                    children: [
                      for (final locale in supportedAppLocales)
                        ChoiceChip(
                          label: Text(languageName(locale)),
                          selected: current.languageCode == locale.languageCode,
                          showCheckmark: false,
                          materialTapTargetSize: MaterialTapTargetSize.padded,
                          onSelected: (_) async {
                            await controller.setLocale(locale);
                            if (context.mounted) showToast(context, AppLocalizations.of(context).settingsSaved);
                          },
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
