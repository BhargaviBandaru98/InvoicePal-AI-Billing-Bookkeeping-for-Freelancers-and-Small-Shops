import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/core/api.dart';
import 'package:material_ui/material_ui.dart';

import 'app_test.dart' show pumpApp;
import 'fakes.dart';
import 'masters_test.dart' show desktop, en, enter, phone, tapText;

// Today in these tests is 18 December 2026.
const _list = '/app/expenses';

Expense _expense(
  String id,
  String date,
  int paise, {
  String? vendor,
  int gst = 0,
  ExpenseCategory category = ExpenseCategory.rent,
  String? own,
}) => Expense(
  (b) => b
    ..id = id
    ..date = date
    ..vendor = vendor
    ..amountPaise = paise
    ..gstPaise = gst
    ..category = category
    ..ownCategory = own
    ..mode = PaymentMode.cash
    ..note = null,
);

ExpenseVendor _vendor(String name, ExpenseCategory category, [String? own]) => ExpenseVendor(
  (b) => b
    ..name = name
    ..category = category
    ..ownCategory = own,
);

ChoiceChip _chip(WidgetTester tester, String label) =>
    tester.widget<ChoiceChip>(find.widgetWithText(ChoiceChip, label).last);

void main() {
  testWidgets('a month shows its total and categories; a category filters; the arrows change the month (FR-6.1)', (
    tester,
  ) async {
    final api = FakeExpenseApi(
      expenses: [
        _expense('a', '2026-12-01', 800000),
        _expense('b', '2026-12-10', 105000, vendor: 'Sri Traders', gst: 5000, category: ExpenseCategory.stockPurchase),
        _expense('c', '2026-11-30', 4000, category: ExpenseCategory.other, own: 'Tea'),
      ],
    );
    await pumpApp(tester, size: desktop, saved: en, location: _list, expenses: api);
    expect(find.text('December 2026'), findsOneWidget);
    expect(find.text('₹9,050.00'), findsOneWidget);
    expect(find.text('GST included: ₹50.00'), findsOneWidget);
    expect(find.text('Sri Traders'), findsOneWidget);
    expect(find.text('10-12-2026 · Stock purchase · Cash'), findsOneWidget);
    expect(find.text('01-12-2026 · Cash'), findsOneWidget); // no vendor: the category is the title

    await tapText(tester, 'Rent · ₹8,000.00');
    expect(find.text('Sri Traders'), findsNothing);
    await tapText(tester, 'All');
    expect(find.text('Sri Traders'), findsOneWidget);

    // Nothing is ahead of this month.
    final next = find.widgetWithIcon(IconButton, Icons.chevron_right);
    expect(tester.widget<IconButton>(next).onPressed, isNull);
    await tester.tap(find.byTooltip('Previous month'));
    await tester.pumpAndSettle();
    expect(find.text('November 2026'), findsOneWidget);
    expect(find.text('Tea · ₹40.00'), findsOneWidget);
    await tester.tap(find.byTooltip('Previous month'));
    await tester.pumpAndSettle();
    expect(find.text('No expenses this month'), findsOneWidget);
    await tester.tap(next);
    await tester.pumpAndSettle();
    expect(find.text('November 2026'), findsOneWidget);
  });

  testWidgets('adding one checks the form and sends every field, with one key for a retry', (tester) async {
    final api = FakeExpenseApi();
    await pumpApp(tester, size: desktop, saved: en, location: _list, expenses: api);
    await tapText(tester, 'Add expense');
    await tapText(tester, 'Save');
    expect(find.text('Enter an amount above zero'), findsOneWidget);
    expect(find.text('Choose a category'), findsOneWidget);

    await enter(tester, 'Amount paid, with GST (₹)', '1050');
    await enter(tester, 'GST in this amount (optional)', '1050');
    await tapText(tester, 'Stock purchase');
    await tapText(tester, 'Save');
    expect(find.text('GST must be less than the amount'), findsOneWidget);
    expect(api.keys, isEmpty);

    await enter(tester, 'GST in this amount (optional)', '50');
    await enter(tester, 'Paid to (optional)', ' Sri Traders ');
    await enter(tester, 'Note (optional)', '10 bags');
    await tapText(tester, 'UPI');
    api.failWith = const ApiError('network');
    await tapText(tester, 'Save');
    expect(find.textContaining("Couldn't save"), findsOneWidget);
    await tapText(tester, 'Save');

    final made = api.expenses.single;
    expect(made.date, '2026-12-18');
    expect(made.vendor, 'Sri Traders');
    expect(made.amountPaise, 105000);
    expect(made.gstPaise, 5000);
    expect(made.category, ExpenseCategory.stockPurchase);
    expect(made.ownCategory, isNull);
    expect(made.mode, PaymentMode.upi);
    expect(made.note, '10 bags');
    expect(api.keys, hasLength(2));
    expect(api.keys.toSet(), hasLength(1));
    expect(find.text('₹1,050.00'), findsWidgets);
  });

  testWidgets("a vendor's last category is offered; the owner's own choice stays (FR-6.3)", (tester) async {
    final api = FakeExpenseApi(
      vendors: [_vendor('Auto Anna', ExpenseCategory.transport), _vendor('Chai Point', ExpenseCategory.other, 'Tea')],
      own: ['Tea'],
    );
    await pumpApp(tester, size: desktop, saved: en, location: _list, expenses: api);
    await tapText(tester, 'Add expense');
    const hint = 'Same as the last time you paid them. Change it if needed.';

    // Typing offers the names known; choosing one fills its category.
    await enter(tester, 'Paid to (optional)', 'chai');
    await tester.pumpAndSettle();
    expect(find.text(hint), findsNothing);
    await tapText(tester, 'Chai Point');
    expect(_chip(tester, 'Tea').selected, isTrue);
    expect(find.text(hint), findsOneWidget);

    // Another name, typed in full in small letters.
    await enter(tester, 'Paid to (optional)', 'auto anna');
    await tester.pumpAndSettle();
    expect(_chip(tester, 'Transport').selected, isTrue);

    // Once the owner chooses, the name no longer changes it.
    await tapText(tester, 'Repairs');
    expect(find.text(hint), findsNothing);
    await enter(tester, 'Paid to (optional)', 'Chai Point');
    await tester.pumpAndSettle();
    expect(_chip(tester, 'Repairs').selected, isTrue);
  });

  testWidgets("the owner's own category is a name typed under Other; a fixed name stays fixed (FR-6.2)", (
    tester,
  ) async {
    final api = FakeExpenseApi();
    await pumpApp(tester, size: desktop, saved: en, location: _list, expenses: api);
    Future<void> add(String own) async {
      await tapText(tester, 'Add expense');
      await enter(tester, 'Amount paid, with GST (₹)', '40');
      // The category, not the payment mode of the same name below it.
      await tester.tap(find.widgetWithText(ChoiceChip, 'Other').first);
      await tester.pumpAndSettle();
      await enter(tester, 'Your own category name (optional)', own);
      await tapText(tester, 'Save');
    }

    await add('Tea and snacks');
    await add('rent');
    expect(api.expenses.map((e) => (e.category, e.ownCategory)), [
      (ExpenseCategory.other, 'Tea and snacks'),
      (ExpenseCategory.rent, null),
    ]);
    expect(find.text('Tea and snacks · ₹40.00'), findsOneWidget);
  });

  testWidgets('an expense is changed in place, or deleted after a question (D27)', (tester) async {
    final api = FakeExpenseApi(
      expenses: [_expense('a', '2026-11-30', 4000, vendor: 'Chai Point', category: ExpenseCategory.other, own: 'Tea')],
    );
    await pumpApp(tester, size: desktop, saved: en, location: _list, expenses: api);
    await tester.tap(find.byTooltip('Previous month'));
    await tester.pumpAndSettle();
    await tapText(tester, 'Chai Point');
    expect(find.text('Edit expense'), findsOneWidget);
    expect(_chip(tester, 'Tea').selected, isTrue); // though the API offers no own categories here
    await enter(tester, 'Amount paid, with GST (₹)', '45.50');
    await tapText(tester, 'Save');
    expect(api.expenses.single.amountPaise, 4550);
    expect(api.expenses.single.ownCategory, 'Tea');
    // Back in the month of the expense, not in this one.
    expect(find.text('November 2026'), findsOneWidget);

    await tapText(tester, 'Chai Point');
    await tapText(tester, 'Delete');
    expect(find.text('Delete this expense?'), findsOneWidget);
    await tapText(tester, 'Cancel');
    expect(api.expenses, hasLength(1));
    await tapText(tester, 'Delete');
    await tapText(tester, 'Delete');
    expect(api.expenses, isEmpty);
    expect(find.text('Expense deleted'), findsOneWidget);
    expect(find.text('No expenses this month'), findsOneWidget);
  });

  testWidgets('a failed load can be tried again', (tester) async {
    final api = FakeExpenseApi(expenses: [_expense('a', '2026-12-01', 800000)])..failWith = const ApiError('network');
    await pumpApp(tester, size: desktop, saved: en, location: _list, expenses: api);
    await tapText(tester, 'Try again');
    expect(find.text('Rent'), findsOneWidget);
  });

  testWidgets('fits a 360 px phone in Telugu and Hindi', (tester) async {
    for (final code in ['te', 'hi']) {
      final api = FakeExpenseApi(
        expenses: [
          _expense('a', '2026-12-10', 12345600, vendor: 'Sri Lakshmi Venkateswara Wholesale Traders', gst: 5000),
        ],
      );
      await pumpApp(tester, size: phone, saved: {'settings.locale': code}, location: _list, expenses: api);
      expect(tester.takeException(), isNull);
      await tapText(tester, 'Sri Lakshmi Venkateswara Wholesale Traders');
      expect(find.byType(TextFormField), findsWidgets);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    }
  });
}
