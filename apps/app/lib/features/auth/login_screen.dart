import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/config.dart';
import '../../core/session.dart';
import '../../core/settings.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/logo.dart';
import '../../ui/tokens.dart';

/// Screen ID `login`: Google sign-in, language choice and links to the terms and privacy policy.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  bool _busy = false;

  Future<void> _run(Future<void> Function() action, {String? failure}) async {
    setState(() => _busy = true);
    try {
      await action();
    } catch (e) {
      // Popup closed, popup blocked or no network. Only the error (code and message, never a token)
      // goes to the browser console, to help find sign-in problems.
      debugPrint('Sign-in step failed: $e');
      if (mounted && failure != null) showToast(context, failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final c = AppColors.of(context);
    final lang = Localizations.localeOf(context).languageCode;
    final session = ref.watch(sessionProvider);
    final controller = ref.read(sessionProvider.notifier);

    final Widget action = switch (session) {
      // Signed in with Google, but the API did not answer.
      SessionFailed() => Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(l.sessionFailedTitle, style: t.titleMedium, textAlign: TextAlign.center),
            const SizedBox(height: Space.sm),
            Text(l.sessionFailedBody, style: t.bodyMedium?.copyWith(color: c.muted), textAlign: TextAlign.center),
            const SizedBox(height: Space.lg),
            FilledButton(onPressed: _busy ? null : () => _run(controller.retry), child: Text(l.tryAgain)),
            const SizedBox(height: Space.sm),
            TextButton(onPressed: _busy ? null : () => _run(controller.signOut), child: Text(l.signOut)),
          ],
        ),
      _ => FilledButton.icon(
          onPressed: _busy ? null : () => _run(controller.signInWithGoogle, failure: l.signInFailed),
          icon: _busy
              ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2))
              : const Icon(Icons.login),
          label: Text(l.continueWithGoogle),
        ),
    };

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(Space.xl),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Center(child: LogoWithName()),
                  const SizedBox(height: Space.xxl),
                  Text(l.loginTitle, style: t.headlineSmall, textAlign: TextAlign.center),
                  const SizedBox(height: Space.sm),
                  Text(l.loginBody, style: t.bodyLarge?.copyWith(color: c.muted), textAlign: TextAlign.center),
                  const SizedBox(height: Space.xl),
                  action,
                  const SizedBox(height: Space.xxl),
                  Center(
                    child: ChoiceChips<String>(
                      options: {for (final locale in supportedAppLocales) locale.languageCode: languageName(locale)},
                      selected: lang,
                      onSelected: (code) => ref.read(settingsProvider.notifier).setLocale(Locale(code)),
                    ),
                  ),
                  const SizedBox(height: Space.lg),
                  Wrap(
                    alignment: WrapAlignment.center,
                    children: [
                      TextButton(onPressed: () => launchUrl(legalPageUrl('terms', lang)), child: Text(l.termsLink)),
                      TextButton(onPressed: () => launchUrl(legalPageUrl('privacy', lang)), child: Text(l.privacyLink)),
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
}
