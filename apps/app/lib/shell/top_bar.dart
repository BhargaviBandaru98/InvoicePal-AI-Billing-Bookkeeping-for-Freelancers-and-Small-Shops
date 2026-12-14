import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../core/session.dart';
import '../core/settings.dart';
import '../l10n/app_localizations.dart';
import '../ui/components.dart';
import '../ui/logo.dart';
import '../ui/tokens.dart';

/// Top bar on every screen size: search, Help (reserved for the guide assistant), language,
/// theme and profile. On phones search collapses to an icon and the logo shows on the left.
class TopBar extends ConsumerWidget {
  const TopBar({super.key, required this.compact});
  final bool compact;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final c = AppColors.of(context);
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final settings = ref.read(settingsProvider.notifier);
    final gap = SizedBox(width: compact ? Space.xs : Space.sm);

    return Container(
      padding: EdgeInsets.symmetric(horizontal: compact ? Space.lg : Space.xxl - 4, vertical: Space.md + 2),
      decoration: BoxDecoration(border: Border(bottom: BorderSide(color: c.border))),
      child: Row(
        children: [
          if (compact) ...[
            // Phones from 360 px: the mark alone leaves room for four 44 px buttons.
            const LogoMark(),
            const Spacer(),
            IconButton(
              tooltip: l.search,
              icon: const Icon(Icons.search),
              onPressed: () => showToast(context, l.comingSoonBody),
            ),
          ] else
            Expanded(
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: kTapTarget),
                child: TextField(
                  decoration: InputDecoration(
                    hintText: l.searchHint,
                    prefixIcon: Icon(Icons.search, color: c.muted),
                    contentPadding: const EdgeInsets.symmetric(vertical: 10),
                  ),
                ),
              ),
            ),
          compact ? gap : const SizedBox(width: Space.md),
          IconButton(
            tooltip: l.help,
            icon: const Icon(Icons.help_outline),
            onPressed: () => _openHelp(context),
          ),
          gap,
          PopupMenuButton<Locale>(
            tooltip: l.language,
            onSelected: settings.setLocale,
            itemBuilder: (_) => [
              for (final locale in supportedAppLocales)
                PopupMenuItem(value: locale, child: Text(languageName(locale))),
            ],
            child: _OutlinedChip(
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                const Icon(Icons.translate, size: 20),
                if (!compact) ...[
                  const SizedBox(width: Space.sm),
                  Text(languageName(Localizations.localeOf(context))),
                ],
              ]),
            ),
          ),
          gap,
          IconButton(
            tooltip: l.switchTheme,
            icon: Icon(isDark ? Icons.light_mode_outlined : Icons.dark_mode_outlined),
            onPressed: () => settings.setThemeMode(isDark ? ThemeMode.light : ThemeMode.dark),
          ),
          if (!compact) ...[
            const SizedBox(width: Space.sm),
            // Profile menu: who is signed in, and sign out. (Phones: Settings → Account.)
            PopupMenuButton<void>(
              tooltip: l.profile,
              itemBuilder: (_) => [
                if (ref.read(sessionProvider) case SignedIn(:final session))
                  PopupMenuItem<void>(
                    enabled: false,
                    child: Text(l.signedInAs(session.user.email ?? session.user.name)),
                  ),
                PopupMenuItem<void>(
                  onTap: ref.read(sessionProvider.notifier).signOut,
                  child: Row(children: [const Icon(Icons.logout), const SizedBox(width: Space.sm), Text(l.signOut)]),
                ),
              ],
              child: CircleAvatar(
                radius: 20,
                backgroundColor: c.accent,
                foregroundColor: c.onAccent,
                child: const Icon(Icons.person_outline),
              ),
            ),
          ],
        ],
      ),
    );
  }

  void _openHelp(BuildContext context) {
    final l = AppLocalizations.of(context);
    // The screen ID tells the future guide assistant where the user is.
    final screenId = GoRouter.of(context).state.topRoute?.name ?? 'unknown';
    showAppSheet<void>(
      context,
      builder: (sheet) => Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(l.help, style: Theme.of(sheet).textTheme.titleLarge),
          const SizedBox(height: Space.sm),
          Text(l.helpComingSoon),
          const SizedBox(height: Space.sm),
          Text(screenId, style: Theme.of(sheet).textTheme.bodySmall),
        ],
      ),
    );
  }
}

class _OutlinedChip extends StatelessWidget {
  const _OutlinedChip({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Container(
      constraints: const BoxConstraints(minHeight: kTapTarget, minWidth: kTapTarget),
      padding: const EdgeInsets.symmetric(horizontal: Space.md - 2),
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: c.surface,
        border: Border.all(color: c.border),
        borderRadius: BorderRadius.circular(Radii.control),
      ),
      child: child,
    );
  }
}
