import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../ui/components.dart';
import '../ui/theme.dart';
import '../ui/tokens.dart';

/// "New bill" is one tap away on every screen. The three ways in are built in Phases 2 and 3.
Future<void> openNewBill(BuildContext context) {
  final l = AppLocalizations.of(context);
  return showAppSheet<void>(
    context,
    builder: (sheet) {
      final c = AppColors.of(sheet);
      Widget option(IconData icon, String title, String subtitle, {bool accent = false}) {
        return ListTile(
          minTileHeight: 64,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Radii.card)),
          tileColor: accent ? c.accent : c.surface2,
          textColor: accent ? c.onAccent : c.text,
          iconColor: accent ? c.onAccent : c.primary,
          leading: Icon(icon, size: 26),
          title: Text(title, style: bodyFont(size: 16, weight: FontWeight.w700)),
          subtitle: Text(subtitle),
          onTap: () {
            Navigator.of(sheet).pop();
            showToast(context, l.comingSoonBody);
          },
        );
      }

      return Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(l.newBillHow, style: Theme.of(sheet).textTheme.titleLarge),
          const SizedBox(height: Space.lg),
          option(Icons.mic_none, l.speakBill, l.speakBillHint, accent: true),
          const SizedBox(height: Space.sm),
          option(Icons.photo_camera_outlined, l.snapBill, l.snapBillHint),
          const SizedBox(height: Space.sm),
          option(Icons.keyboard_outlined, l.typeBill, l.typeBillHint),
        ],
      );
    },
  );
}
