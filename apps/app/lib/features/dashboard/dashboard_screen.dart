import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../shell/new_bill.dart';
import '../../ui/components.dart';
import '../../ui/theme.dart';
import '../../ui/tokens.dart';

/// Dashboard. Figures (sales, udhaar, overdue, expenses) arrive with real data in Phases 2-5;
/// until then only the quick actions and empty states show. No sample numbers.
class DashboardScreen extends StatelessWidget {
  const DashboardScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final phone = screenSizeOf(context) == ScreenSize.phone;
    return SingleChildScrollView(
      padding: EdgeInsets.all(phone ? Space.lg : Space.xxl - 4),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 1180),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(l.navDashboard, style: phone ? t.headlineSmall : t.headlineLarge),
            const SizedBox(height: Space.xl),
            Wrap(
              spacing: 14,
              runSpacing: 14,
              children: [
                _QuickAction(icon: Icons.mic_none, title: l.speakBill, subtitle: l.speakBillHint, accent: true, fullWidth: phone),
                _QuickAction(icon: Icons.photo_camera_outlined, title: l.snapBill, subtitle: l.snapBillHint, fullWidth: phone),
                _QuickAction(icon: Icons.keyboard_outlined, title: l.typeBill, subtitle: l.typeBillHint, fullWidth: phone),
              ],
            ),
            const SizedBox(height: Space.xl),
            AppCard(
              padding: EdgeInsets.zero,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(Space.lg, Space.lg, Space.lg, 0),
                    child: Text(l.recentInvoices, style: t.titleLarge),
                  ),
                  EmptyState(icon: Icons.receipt_long_outlined, title: l.noInvoicesTitle, body: l.noInvoicesBody),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _QuickAction extends StatelessWidget {
  const _QuickAction({
    required this.icon,
    required this.title,
    required this.subtitle,
    this.accent = false,
    this.fullWidth = false,
  });
  final IconData icon;
  final String title;
  final String subtitle;
  final bool accent;
  final bool fullWidth;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final fg = accent ? c.onAccent : c.text;
    return ConstrainedBox(
      // Phones: one card per row, full width. Larger screens: cards side by side.
      constraints: fullWidth
          ? const BoxConstraints(minWidth: double.infinity)
          : const BoxConstraints(minWidth: 220, maxWidth: 360),
      child: Material(
        color: accent ? c.accent : c.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(Radii.card + 2),
          side: BorderSide(color: accent ? c.accent : c.border),
        ),
        child: InkWell(
          borderRadius: BorderRadius.circular(Radii.card + 2),
          onTap: () => openNewBill(context),
          child: Padding(
            padding: const EdgeInsets.all(18),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 48,
                  height: 48,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: accent ? Colors.white.withValues(alpha: 0.45) : c.primarySoft,
                  ),
                  child: Icon(icon, color: accent ? c.onAccent : c.primary),
                ),
                const SizedBox(width: 14),
                Flexible(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(title, style: bodyFont(size: 17, weight: FontWeight.w700, color: fg)),
                      Text(subtitle, style: bodyFont(size: 13, color: accent ? c.onAccent : c.muted)),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
