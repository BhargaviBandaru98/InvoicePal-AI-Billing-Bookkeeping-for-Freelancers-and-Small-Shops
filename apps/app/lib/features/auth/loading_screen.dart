import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../ui/logo.dart';
import '../../ui/tokens.dart';

/// Shown while Firebase restores a sign-in and the API returns the session.
class LoadingScreen extends StatelessWidget {
  const LoadingScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const LogoMark(),
            const SizedBox(height: Space.xl),
            Semantics(label: AppLocalizations.of(context).loading, child: const CircularProgressIndicator()),
          ],
        ),
      ),
    );
  }
}
