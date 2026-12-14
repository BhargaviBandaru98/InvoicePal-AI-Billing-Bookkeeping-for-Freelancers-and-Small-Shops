import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/session.dart';
import '../../domain/numbers.dart';
import '../invoices/invoice_common.dart';
import '../settings/your_data.dart' show DeletionNotice;

import '../../l10n/app_localizations.dart';
import '../../shell/new_bill.dart';
import '../../ui/components.dart';
import '../../ui/theme.dart';
import '../../ui/tokens.dart';

/// Dashboard: quick actions, reminders to send, today's sales, money due and overdue (D15), and the latest bills.
/// Every figure comes from the API; nothing is worked out or made up here.
class DashboardScreen extends ConsumerStatefulWidget {
  const DashboardScreen({super.key});

  @override
  ConsumerState<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends ConsumerState<DashboardScreen> {
  Dashboard? _figures;
  List<Invoice>? _recent;

  /// Payment reminders to send now (D25).
  int _reminders = 0;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _failed = false);
    try {
      final results = await Future.wait([
        ref.read(paymentApiProvider).dashboard(),
        ref.read(invoiceApiProvider).list(),
        ref.read(reminderApiProvider).due(),
      ]);
      if (!mounted) return;
      setState(() {
        _figures = results[0] as Dashboard;
        _recent = (results[1] as InvoicePage).data.take(5).toList();
        _reminders = (results[2] as DueReminders).total;
      });
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final c = AppColors.of(context);
    final phone = screenSizeOf(context) == ScreenSize.phone;
    ref.listen(ledgerChangesProvider, (_, _) => _load());
    ref.listen(remindersChangedProvider, (_, _) => _load());
    ref.listen(stockChangesProvider, (_, _) => _load());
    final figures = _figures;
    final recent = _recent;
    return SingleChildScrollView(
      padding: EdgeInsets.all(phone ? Space.lg : Space.xxl - 4),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 1180),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(l.navDashboard, style: phone ? t.headlineSmall : t.headlineLarge),
            const SizedBox(height: Space.xl),
            if (ref.watch(sessionProvider) case SignedIn(session: Session(user: User(:final deletionDate?)))) ...[
              AppCard(child: DeletionNotice(date: deletionDate)),
              const SizedBox(height: Space.xl),
            ],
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
            if (_failed)
              EmptyState(
                icon: Icons.cloud_off_outlined,
                title: l.loadFailed,
                body: '',
                action: TextButton(onPressed: _load, child: Text(l.tryAgain)),
              )
            else if (figures == null || recent == null)
              const Skeleton()
            else ...[
              if (_reminders > 0) ...[
                AppCard(
                  padding: EdgeInsets.zero,
                  child: ListTile(
                    leading: Icon(Icons.notifications_active_outlined, color: c.due),
                    title: Text(l.dashReminders('$_reminders')),
                    subtitle: Text(l.dashRemindersHint),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => context.push('/app/invoices/reminders'),
                  ),
                ),
                const SizedBox(height: Space.lg),
              ],
              if (figures.lowStockCount > 0) ...[
                AppCard(
                  padding: EdgeInsets.zero,
                  child: ListTile(
                    leading: Icon(Icons.inventory_2_outlined, color: c.due),
                    title: Text(l.dashLowStock(figures.lowStockCount)),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => context.push('/app/items/low'),
                  ),
                ),
                const SizedBox(height: Space.lg),
              ],
              Wrap(
                spacing: 14,
                runSpacing: 14,
                children: [
                  _Figure(
                    label: l.dashTodaySales,
                    value: formatRupees(figures.todaySalesPaise),
                    note: l.dashBillCount('${figures.todayBillCount}'),
                    fullWidth: phone,
                  ),
                  _Figure(label: l.dashMoneyDue, value: formatRupees(figures.receivablePaise), fullWidth: phone),
                  _Figure(
                    label: l.dashOverdue,
                    value: formatRupees(figures.overduePaise),
                    note: l.dashBillCount('${figures.overdueBillCount}'),
                    color: figures.overduePaise > 0 ? c.overdue : null,
                    fullWidth: phone,
                  ),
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
                    if (recent.isEmpty)
                      EmptyState(icon: Icons.receipt_long_outlined, title: l.noInvoicesTitle, body: l.noInvoicesBody)
                    else
                      for (final invoice in recent)
                        ListTile(
                          onTap: () => context.push('/app/invoices/${invoice.id}'),
                          title: Text(invoice.number ?? l.draftBill),
                          subtitle: Text(
                            [invoice.customer?.name ?? l.walkIn, formatRupees(invoice.totals.totalPaise)].join(' · '),
                          ),
                          trailing: StatusBadge(badgeFor(invoice, isoDate(DateTime.now()))),
                        ),
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// One dashboard figure: a label, the amount and an optional note under it.
class _Figure extends StatelessWidget {
  const _Figure({required this.label, required this.value, this.note, this.color, this.fullWidth = false});
  final String label;
  final String value;
  final String? note;
  final Color? color;
  final bool fullWidth;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return ConstrainedBox(
      constraints: fullWidth
          ? const BoxConstraints(minWidth: double.infinity)
          : const BoxConstraints(minWidth: 220, maxWidth: 360),
      child: AppCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label, style: t.titleSmall),
            const SizedBox(height: Space.xs),
            Text(value, style: t.headlineSmall?.copyWith(color: color)),
            if (note case final n?) Text(n, style: t.bodySmall),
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
