import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/session.dart';
import '../../domain/numbers.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../invoices/invoice_common.dart';
import '../reminders/reminders_screen.dart' show nowProvider;
import 'expense_form.dart';

/// Screen ID `expenses.list`: one month's expenses with its total and the sum of each category (FR-6.1, D27).
/// Choosing a category shows only its expenses.
class ExpensesScreen extends ConsumerStatefulWidget {
  const ExpensesScreen({super.key});

  @override
  ConsumerState<ExpensesScreen> createState() => _ExpensesScreenState();
}

class _ExpensesScreenState extends ConsumerState<ExpensesScreen> {
  late DateTime _month = _thisMonth;
  ExpenseMonth? _data;
  bool _failed = false;

  /// Null shows every category.
  CategoryChoice? _filter;

  /// Only the newest request may fill the screen (tapping the arrows fast starts several).
  int _asked = 0;

  DateTime get _thisMonth {
    final now = ref.read(nowProvider)().toLocal();
    return DateTime(now.year, now.month);
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final asked = ++_asked;
    setState(() => _failed = false);
    try {
      final data = await ref.read(expenseApiProvider).month(isoDate(_month).substring(0, 7));
      if (mounted && asked == _asked) setState(() => _data = data);
    } catch (_) {
      if (mounted && asked == _asked) setState(() => _failed = true);
    }
  }

  void _show(DateTime month) {
    setState(() {
      _month = month;
      _data = null;
      _filter = null;
    });
    _load();
  }

  void _open(Expense? expense) => showAppSheet<void>(context, builder: (_) => ExpenseForm(expense: expense));

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final phone = screenSizeOf(context) == ScreenSize.phone;
    // An expense was saved or deleted, on this page or from a photo: its month is shown.
    ref.listen(expenseChangedProvider, (_, date) {
      if (date != null) _show(DateTime(int.parse(date.substring(0, 4)), int.parse(date.substring(5, 7))));
    });
    return SingleChildScrollView(
      padding: EdgeInsets.all(phone ? Space.lg : Space.xxl - 4),
      child: Align(
        alignment: Alignment.topLeft,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 860),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: Space.md,
                runSpacing: Space.md,
                children: [
                  Text(l.navExpenses, style: phone ? t.headlineSmall : t.headlineLarge),
                  Wrap(
                    spacing: Space.sm,
                    runSpacing: Space.sm,
                    children: [
                      OutlinedButton.icon(
                        onPressed: () => context.push('/app/expenses/voice'),
                        icon: const Icon(Icons.mic_none),
                        label: Text(l.speakExpense),
                      ),
                      OutlinedButton.icon(
                        onPressed: () => context.push('/app/expenses/photo'),
                        icon: const Icon(Icons.photo_camera_outlined),
                        label: Text(l.snapBill),
                      ),
                      FilledButton.icon(
                        onPressed: () => _open(null),
                        icon: const Icon(Icons.add),
                        label: Text(l.addExpense),
                      ),
                    ],
                  ),
                ],
              ),
              const SizedBox(height: Space.lg),
              Row(
                children: [
                  IconButton(
                    tooltip: l.previousMonth,
                    onPressed: () => _show(DateTime(_month.year, _month.month - 1)),
                    icon: const Icon(Icons.chevron_left),
                  ),
                  const SizedBox(width: Space.md),
                  Flexible(
                    child: Text(MaterialLocalizations.of(context).formatMonthYear(_month), style: t.titleMedium),
                  ),
                  const SizedBox(width: Space.md),
                  IconButton(
                    tooltip: l.nextMonth,
                    onPressed: _month.isBefore(_thisMonth)
                        ? () => _show(DateTime(_month.year, _month.month + 1))
                        : null,
                    icon: const Icon(Icons.chevron_right),
                  ),
                ],
              ),
              const SizedBox(height: Space.md),
              ..._body(l, t),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _body(AppLocalizations l, TextTheme t) {
    final data = _data;
    if (_failed) {
      return [
        EmptyState(
          icon: Icons.cloud_off_outlined,
          title: l.loadFailed,
          body: '',
          action: TextButton(onPressed: _load, child: Text(l.tryAgain)),
        ),
      ];
    }
    if (data == null) return const [Skeleton(), SizedBox(height: Space.md), Skeleton()];
    if (data.expenses.isEmpty) {
      return [
        EmptyState(icon: Icons.account_balance_wallet_outlined, title: l.noExpensesTitle, body: l.noExpensesBody),
      ];
    }
    final shown = data.expenses.where((e) => _filter == null || _filter == (e.category, e.ownCategory)).toList();
    return [
      AppCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l.expenseTotal, style: t.bodyMedium),
            Text(formatRupees(data.totalPaise), style: t.headlineSmall),
            if (data.gstPaise > 0) Text(l.expenseGstIncluded(formatRupees(data.gstPaise)), style: t.bodyMedium),
            const SizedBox(height: Space.md),
            ChoiceChips<CategoryChoice?>(
              options: {
                null: l.filterAll,
                for (final c in data.categories)
                  (c.category, c.ownCategory):
                      '${categoryName(l, c.category, c.ownCategory)} · ${formatRupees(c.amountPaise)}',
              },
              selected: _filter,
              onSelected: (choice) => setState(() => _filter = choice),
            ),
          ],
        ),
      ),
      const SizedBox(height: Space.lg),
      AppCard(
        padding: EdgeInsets.zero,
        child: Column(
          children: [
            for (final (i, expense) in shown.indexed) ...[
              if (i > 0) const Divider(height: 1),
              _ExpenseTile(expense: expense, onTap: () => _open(expense)),
            ],
          ],
        ),
      ),
    ];
  }
}

class _ExpenseTile extends StatelessWidget {
  const _ExpenseTile({required this.expense, required this.onTap});
  final Expense expense;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final category = categoryName(l, expense.category, expense.ownCategory);
    return ListTile(
      onTap: onTap,
      title: Text(expense.vendor ?? category),
      subtitle: Text(
        [
          showDate(expense.date),
          if (expense.vendor != null) category,
          expenseModeName(l, expense.mode),
          ?expense.note,
        ].join(' · '),
      ),
      trailing: Text(formatRupees(expense.amountPaise), style: Theme.of(context).textTheme.titleSmall),
    );
  }
}
