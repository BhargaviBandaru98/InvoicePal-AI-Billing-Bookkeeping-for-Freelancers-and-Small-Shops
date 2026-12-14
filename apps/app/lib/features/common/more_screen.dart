import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../shell/destinations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';

/// Phone-only menu for the screens that don't fit in the bottom bar.
class MoreScreen extends StatelessWidget {
  const MoreScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = AppColors.of(context);
    return ListView(
      padding: const EdgeInsets.all(Space.lg),
      children: [
        AppCard(
          padding: EdgeInsets.zero,
          child: Column(
            children: [
              for (final i in const [3, 4, 5, Branch.settings]) ...[
                if (i != 3) const Divider(),
                ListTile(
                  minTileHeight: 56,
                  leading: Icon(destinations[i].icon, color: c.primary),
                  title: Text(destinations[i].label(l)),
                  trailing: Icon(Icons.chevron_right, color: c.muted),
                  onTap: () => context.go(destinations[i].path),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}
