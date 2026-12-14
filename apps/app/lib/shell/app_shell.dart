import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../ui/logo.dart';
import '../ui/theme.dart';
import '../ui/tokens.dart';
import 'destinations.dart';
import 'new_bill.dart';
import 'top_bar.dart';

/// Signed-in app frame. Desktop (>= 1024 px): sidebar. Tablet (768-1023 px): icon sidebar.
/// Phone (< 768 px): bottom bar with a raised New bill button in the centre.
class AppShell extends StatelessWidget {
  const AppShell({super.key, required this.shell});
  final StatefulNavigationShell shell;

  void _go(int index) => shell.goBranch(index, initialLocation: index == shell.currentIndex);

  @override
  Widget build(BuildContext context) {
    final size = screenSizeOf(context);
    if (size == ScreenSize.phone) {
      return Scaffold(
        body: SafeArea(
          bottom: false,
          child: Column(children: [const TopBar(compact: true), Expanded(child: shell)]),
        ),
        bottomNavigationBar: _BottomBar(current: shell.currentIndex, onSelect: _go),
      );
    }
    return Scaffold(
      body: SafeArea(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _Sidebar(current: shell.currentIndex, onSelect: _go, iconsOnly: size == ScreenSize.tablet),
            Expanded(child: Column(children: [const TopBar(compact: false), Expanded(child: shell)])),
          ],
        ),
      ),
    );
  }
}

class _Sidebar extends StatelessWidget {
  const _Sidebar({required this.current, required this.onSelect, required this.iconsOnly});
  final int current;
  final ValueChanged<int> onSelect;
  final bool iconsOnly;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = AppColors.of(context);
    return AnimatedContainer(
      duration: Motion.normal(context),
      width: iconsOnly ? 84 : 248,
      padding: const EdgeInsets.symmetric(horizontal: Space.md + 2, vertical: Space.xl - 4),
      decoration: BoxDecoration(color: c.surface, border: Border(right: BorderSide(color: c.border))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(Space.sm, Space.xs, Space.sm, Space.lg + 2),
            child: iconsOnly ? const Center(child: LogoMark()) : const Align(alignment: Alignment.centerLeft, child: LogoWithName()),
          ),
          SizedBox(
            height: 48,
            child: iconsOnly
                ? IconButton.filled(
                    tooltip: l.newBill,
                    style: IconButton.styleFrom(backgroundColor: c.primary, foregroundColor: c.onPrimary),
                    onPressed: () => openNewBill(context),
                    icon: const Icon(Icons.add),
                  )
                : FilledButton.icon(onPressed: () => openNewBill(context), icon: const Icon(Icons.add), label: Text(l.newBill)),
          ),
          const SizedBox(height: Space.md + 2),
          for (final i in Branch.sidebar)
            _NavItem(destination: destinations[i], selected: current == i, iconsOnly: iconsOnly, onTap: () => onSelect(i)),
        ],
      ),
    );
  }
}

class _NavItem extends StatelessWidget {
  const _NavItem({required this.destination, required this.selected, required this.iconsOnly, required this.onTap});
  final Destination destination;
  final bool selected;
  final bool iconsOnly;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final label = destination.label(AppLocalizations.of(context));
    final color = selected ? c.primary : c.muted;
    final item = Material(
      color: selected ? c.primarySoft : Colors.transparent,
      borderRadius: BorderRadius.circular(Radii.control),
      child: InkWell(
        borderRadius: BorderRadius.circular(Radii.control),
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: kTapTarget),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: Space.md),
            child: Row(
              mainAxisAlignment: iconsOnly ? MainAxisAlignment.center : MainAxisAlignment.start,
              children: [
                Icon(selected ? destination.selectedIcon : destination.icon, color: color, size: 22),
                if (!iconsOnly) ...[
                  const SizedBox(width: Space.md),
                  Flexible(
                    child: Text(
                      label,
                      overflow: TextOverflow.ellipsis,
                      style: bodyFont(size: 16, weight: selected ? FontWeight.w600 : FontWeight.w500, color: color),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: Space.xs + 2),
      child: Semantics(
        selected: selected,
        button: true,
        label: iconsOnly ? label : null,
        child: iconsOnly ? Tooltip(message: label, child: item) : item,
      ),
    );
  }
}

class _BottomBar extends StatelessWidget {
  const _BottomBar({required this.current, required this.onSelect});
  final int current;
  final ValueChanged<int> onSelect;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final c = AppColors.of(context);
    // Items, Expenses, Reports and Settings live under More on phones.
    final moreSelected = !const [Branch.dashboard, Branch.invoices, Branch.customers].contains(current);

    Widget tab(int index, IconData icon, IconData selectedIcon, String label, bool selected) {
      final color = selected ? c.primary : c.muted;
      return Expanded(
        child: Semantics(
          selected: selected,
          button: true,
          child: InkWell(
            onTap: () => onSelect(index),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: Space.sm),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Icon(selected ? selectedIcon : icon, color: color, size: 22),
                const SizedBox(height: 2),
                // Long Telugu and Hindi labels shrink to fit rather than being cut off.
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    label,
                    maxLines: 1,
                    style: bodyFont(size: 12.5, weight: selected ? FontWeight.w600 : FontWeight.w500, color: color),
                  ),
                ),
              ]),
            ),
          ),
        ),
      );
    }

    return Container(
      decoration: BoxDecoration(color: c.surface, border: Border(top: BorderSide(color: c.border))),
      child: SafeArea(
        top: false,
        child: SizedBox(
          height: 64,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              tab(Branch.dashboard, Icons.dashboard_outlined, Icons.dashboard, l.navHome, current == Branch.dashboard),
              tab(Branch.invoices, Icons.receipt_long_outlined, Icons.receipt_long, l.navInvoices, current == Branch.invoices),
              _RaisedNewBill(onPressed: () => openNewBill(context)),
              tab(Branch.customers, Icons.people_outline, Icons.people, l.navCustomers, current == Branch.customers),
              tab(Branch.more, Icons.more_horiz, Icons.more_horiz, l.navMore, moreSelected),
            ],
          ),
        ),
      ),
    );
  }
}

class _RaisedNewBill extends StatelessWidget {
  const _RaisedNewBill({required this.onPressed});
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: Space.sm),
      child: Transform.translate(
        offset: const Offset(0, -20),
        child: Semantics(
          button: true,
          label: AppLocalizations.of(context).newBill,
          child: Material(
            color: c.accent,
            shape: CircleBorder(side: BorderSide(color: c.bg, width: 4)),
            elevation: 6,
            shadowColor: c.due,
            child: InkWell(
              customBorder: const CircleBorder(),
              onTap: onPressed,
              child: SizedBox.square(dimension: 68, child: Icon(Icons.mic_none, color: c.onAccent, size: 28)),
            ),
          ),
        ),
      ),
    );
  }
}
