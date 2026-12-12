import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/session.dart';
import '../../domain/numbers.dart';
import '../../domain/units.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';

/// The items sold most this week or this month, by money or by quantity (FR-9.3, D33).
class TopSellersCard extends ConsumerStatefulWidget {
  const TopSellersCard({super.key});

  @override
  ConsumerState<TopSellersCard> createState() => _TopSellersCardState();
}

class _TopSellersCardState extends ConsumerState<TopSellersCard> {
  Insights? _insights;
  bool _failed = false;
  bool _week = true;
  bool _byMoney = true;
  int _asked = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final asked = ++_asked;
    if (_failed) setState(() => _failed = false);
    try {
      final insights = await ref.read(reportApiProvider).insights();
      if (mounted && asked == _asked) setState(() => _insights = insights);
    } catch (_) {
      if (mounted && asked == _asked) setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    ref.listen(ledgerChangesProvider, (_, _) => _load());
    final insights = _insights;
    final period = _week ? insights?.week : insights?.month;
    final items = _byMoney ? period?.byRevenue : period?.byQuantity;
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(l.topSellers, style: t.titleLarge),
          const SizedBox(height: Space.md),
          Wrap(
            spacing: Space.xl,
            runSpacing: Space.sm,
            children: [
              ChoiceChips<bool>(
                options: {true: l.topThisWeek, false: l.topThisMonth},
                selected: _week,
                onSelected: (v) => setState(() => _week = v),
              ),
              ChoiceChips<bool>(
                options: {true: l.topByMoney, false: l.topByQuantity},
                selected: _byMoney,
                onSelected: (v) => setState(() => _byMoney = v),
              ),
            ],
          ),
          const SizedBox(height: Space.md),
          if (_failed)
            Row(
              children: [
                Flexible(child: Text(l.loadFailed)),
                TextButton(onPressed: _load, child: Text(l.tryAgain)),
              ],
            )
          else if (items == null)
            const Skeleton()
          else if (items.isEmpty)
            Text(l.topNone, style: t.bodyMedium)
          else
            for (final (i, item) in items.indexed)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Text('${i + 1}', style: t.titleMedium),
                title: Text(item.name),
                subtitle: Text(
                  _byMoney ? '${formatQuantity(item.qty)} ${unitName(l, item.unit)}' : formatRupees(item.revenuePaise),
                ),
                trailing: Text(
                  _byMoney ? formatRupees(item.revenuePaise) : '${formatQuantity(item.qty)} ${unitName(l, item.unit)}',
                  style: t.titleSmall,
                ),
              ),
        ],
      ),
    );
  }
}
