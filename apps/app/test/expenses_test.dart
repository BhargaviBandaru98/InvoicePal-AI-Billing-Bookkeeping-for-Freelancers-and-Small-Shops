import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/core/api.dart';
import 'package:material_ui/material_ui.dart';

import 'app_test.dart' show pumpApp;
import 'capture_test.dart' show poll;
import 'fakes.dart';
import 'masters_test.dart' show desktop, en, enter, phone, rice, tapText;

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

/// What the server read from the photo of a purchase bill (D30).
CaptureExpense _read({String? vendor = 'Sri Traders', String? date = '2026-11-30', int? paise = 105000, int gst = 5000}) =>
    CaptureExpense(
      (b) => b
        ..date = date
        ..vendor = vendor
        ..amountPaise = paise
        ..gstPaise = gst
        ..category = ExpenseCategory.supplies,
    );

/// Opens Expenses, takes a photo and shows the server's answer.
Future<void> _snap(
  WidgetTester tester,
  FakeExpenseApi expenses,
  FakeCaptureApi captures, {
  Size size = desktop,
  Map<String, Object> saved = en,
}) async {
  await pumpApp(
    tester,
    size: size,
    saved: saved,
    location: _list,
    expenses: expenses,
    captures: captures,
    photos: ({required camera}) async => (bytes: Uint8List(9), contentType: 'image/jpeg'),
  );
  await tester.tap(find.byIcon(Icons.photo_camera_outlined));
  await tester.pumpAndSettle();
  await tester.tap(find.byIcon(Icons.photo_library_outlined));
  await tester.pump();
  await poll(tester);
  await tester.pumpAndSettle();
}

String _field(WidgetTester tester, String label) =>
    tester.widget<TextFormField>(find.widgetWithText(TextFormField, label)).controller!.text;

void main() {
  testWidgets('a snapped bill fills the form; the owner checks and saves it, and the photo is kept (FR-6.1, D30)', (
    tester,
  ) async {
    final expenses = FakeExpenseApi();
    final captures = FakeCaptureApi()
      ..answers.add(testCapture(id: 'cap1', kind: CaptureKind.image, status: CaptureStatus.ready, expense: _read(), sure: true));
    await _snap(tester, expenses, captures);
    expect(captures.created.single.intent, CaptureIntent.expense);
    expect(captures.created.single.kind, CaptureKind.image);

    expect(find.text('Read from your photo. Check it, then save.'), findsOneWidget);
    expect(_field(tester, 'Amount paid, with GST (₹)'), '1050');
    expect(_field(tester, 'GST in this amount (optional)'), '50');
    expect(_field(tester, 'Paid to (optional)'), 'Sri Traders');
    expect(find.text('Date: 30-11-2026'), findsOneWidget);
    expect(_chip(tester, 'Supplies').selected, isTrue);
    expect(find.text('Our guess. Change it if needed.'), findsOneWidget);

    await tapText(tester, 'Stock purchase');
    expect(find.text('Our guess. Change it if needed.'), findsNothing);
    await tapText(tester, 'Save');
    final made = expenses.expenses.single;
    expect((made.date, made.vendor, made.amountPaise, made.gstPaise), ('2026-11-30', 'Sri Traders', 105000, 5000));
    expect((made.category, made.captureId), (ExpenseCategory.stockPurchase, 'cap1'));

    // Back on the list, in the bill's month. Opening the expense shows its photo, and a change keeps it.
    expect(find.text('November 2026'), findsOneWidget);
    await tapText(tester, 'Sri Traders');
    await tapText(tester, 'See the bill photo');
    expect(find.byType(Image), findsWidgets);
    expect(captures.photos, ['cap1']);
    await tapText(tester, 'Close');
    await enter(tester, 'Note (optional)', 'market');
    await tapText(tester, 'Save');
    expect((expenses.expenses.single.note, expenses.expenses.single.captureId), ('market', 'cap1'));
  });

  testWidgets("a known vendor's category comes before the AI's guess (FR-6.3)", (tester) async {
    final expenses = FakeExpenseApi(
      vendors: [_vendor('Sri Traders', ExpenseCategory.other, 'Tea')],
      own: ['Tea'],
    );
    final captures = FakeCaptureApi()
      ..answers.add(testCapture(kind: CaptureKind.image, status: CaptureStatus.ready, expense: _read(), sure: true));
    await _snap(tester, expenses, captures);
    expect(_chip(tester, 'Tea').selected, isTrue);
    expect(find.text('Same as the last time you paid them. Change it if needed.'), findsOneWidget);
    // Another vendor: the guess from the bill again.
    await enter(tester, 'Paid to (optional)', 'Someone else');
    await tester.pumpAndSettle();
    expect(_chip(tester, 'Supplies').selected, isTrue);
  });

  testWidgets('a bill that was hard to read says so; one not read is entered by hand, and keeps the photo', (
    tester,
  ) async {
    final unsure = FakeCaptureApi()
      ..answers.add(
        testCapture(
          kind: CaptureKind.image,
          status: CaptureStatus.ready,
          expense: _read(date: null, paise: null, gst: 0),
          sure: false,
        ),
      );
    await _snap(tester, FakeExpenseApi(), unsure);
    expect(find.textContaining('Some of the bill was hard to read'), findsOneWidget);
    expect(_field(tester, 'Amount paid, with GST (₹)'), '');
    expect(_field(tester, 'GST in this amount (optional)'), '');
    expect(find.text('Date: 18-12-2026'), findsOneWidget);
    await tapText(tester, 'Cancel');
    expect(find.text('No expenses this month'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());

    // The model answered, but found nothing on the photo.
    final nothing = FakeCaptureApi()
      ..answers.add(
        testCapture(
          id: 'cap3',
          kind: CaptureKind.image,
          status: CaptureStatus.ready,
          expense: _read(vendor: null, date: null, paise: null, gst: 0),
          sure: false,
        ),
      );
    await _snap(tester, FakeExpenseApi(), nothing);
    expect(find.textContaining('We could not read this bill'), findsOneWidget);
    await tapText(tester, 'Cancel');
    await tester.pumpWidget(const SizedBox());

    final expenses = FakeExpenseApi();
    final notRead = FakeCaptureApi()
      ..answers.add(testCapture(id: 'cap2', kind: CaptureKind.image, status: CaptureStatus.ready));
    await _snap(tester, expenses, notRead);
    expect(find.textContaining('We could not read this bill'), findsOneWidget);
    await enter(tester, 'Amount paid, with GST (₹)', '80');
    await tapText(tester, 'Transport');
    await tapText(tester, 'Save');
    expect((expenses.expenses.single.amountPaise, expenses.expenses.single.captureId), (8000, 'cap2'));
  });

  testWidgets('while AI is busy the owner can fill in the expense, and the photo is kept', (tester) async {
    final captures = FakeCaptureApi()
      ..answers.add(
        testCapture(
          id: 'cap3',
          kind: CaptureKind.image,
          status: CaptureStatus.processing,
          aiBusyUntil: DateTime.utc(2026, 12, 18, 9),
        ),
      );
    final expenses = FakeExpenseApi();
    await pumpApp(
      tester,
      size: desktop,
      saved: en,
      location: '/app/expenses/photo',
      expenses: expenses,
      captures: captures,
      photos: ({required camera}) async => (bytes: Uint8List(9), contentType: 'image/jpeg'),
    );
    await tester.tap(find.text('Choose photo'));
    await tester.pump();
    await poll(tester);
    await tester.tap(find.text('Fill in the bill yourself'));
    await tester.pumpAndSettle();
    await enter(tester, 'Amount paid, with GST (₹)', '80');
    await tapText(tester, 'Rent');
    await tapText(tester, 'Save');
    expect(expenses.expenses.single.captureId, 'cap3');
    // The page was opened by its own address; the list under it still shows the new expense.
    expect(find.text('Rent · ₹80.00'), findsOneWidget);
  });

  testWidgets('an expense can be typed in one line: the note fills the form and is shown to compare (FR-6.1, D31)', (
    tester,
  ) async {
    final expenses = FakeExpenseApi();
    final captures = FakeCaptureApi()
      ..answers.add(
        testCapture(
          id: 'cap4',
          status: CaptureStatus.ready,
          text: 'Auto Anna ko kal 80 diye, UPI se',
          expense: _read(vendor: 'Auto Anna', date: '2026-12-17', paise: 8000, gst: 0).rebuild((b) => b..mode = PaymentMode.upi),
          sure: true,
        ),
      );
    await pumpApp(tester, size: desktop, saved: en, location: _list, expenses: expenses, captures: captures);
    await tapText(tester, 'Speak');
    expect(find.text('Speak the expense'), findsOneWidget);
    await tapText(tester, 'Type it instead');
    await tester.enterText(find.byType(TextField).last, 'Auto Anna ko kal 80 diye, UPI se');
    await tester.pump();
    await tester.tap(find.text('Continue'));
    await tester.pump();
    await poll(tester);
    await tester.pumpAndSettle();
    expect((captures.created.single.kind, captures.created.single.intent), (CaptureKind.text, CaptureIntent.expense));
    expect(find.text('Filled from your note. Check it, then save.'), findsOneWidget);
    expect(find.text('You said: Auto Anna ko kal 80 diye, UPI se'), findsOneWidget);
    expect(find.text('See the bill photo'), findsNothing);
    expect(_chip(tester, 'UPI').selected, isTrue);
    await tapText(tester, 'Save');
    final made = expenses.expenses.single;
    expect((made.vendor, made.amountPaise, made.date, made.mode), ('Auto Anna', 8000, '2026-12-17', PaymentMode.upi));
    expect(made.captureId, isNull);
  });

  testWidgets('a spoken expense that could not be heard, and AI switched off, leave the form (D31)', (tester) async {
    final captures = FakeCaptureApi()
      ..answers.add(
        testCapture(kind: CaptureKind.audio, status: CaptureStatus.failed, error: CaptureError.transcriptionFailed),
      );
    await pumpApp(
      tester,
      size: desktop,
      saved: en,
      location: '/app/expenses/voice',
      captures: captures,
      recorder: FakeRecorder.new,
    );
    await tester.tap(find.text('Start recording'));
    await tester.pump();
    await tester.tap(find.text('Stop and send'));
    await tester.pump();
    await tester.pump();
    await poll(tester);
    expect(find.text('We could not read the note. Fill in the expense yourself.'), findsOneWidget);
    await tapText(tester, 'Fill in the bill yourself');
    expect(find.text('Amount paid, with GST (₹)'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());

    final off = FakeCaptureApi();
    off.usageNow = off.usageNow.rebuild((b) => b..enabled = false);
    await pumpApp(tester, size: desktop, saved: en, location: '/app/expenses/text', captures: off);
    expect(find.text('AI reading is not available now. Fill in the form.'), findsOneWidget);
    expect(find.text('Continue'), findsNothing);
  });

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

  testWidgets('a stock purchase sends the items bought; another category sends none (D39)', (tester) async {
    final api = FakeExpenseApi();
    final masters = FakeMasterApi()..items.add(rice());
    await pumpApp(tester, size: phone, saved: en, location: _list, expenses: api, masters: masters);
    await tapText(tester, 'Add expense');
    await enter(tester, 'Amount paid, with GST (₹)', '1500');
    expect(find.text('Items bought'), findsNothing);
    await tapText(tester, 'Stock purchase');
    await tapText(tester, 'Add an item');
    await tapText(tester, 'Rice');
    await tapText(tester, 'Save');
    expect(find.text('Enter a number with up to 3 decimals'), findsOneWidget);
    await enter(tester, 'Qty (kg)', '25');
    await tapText(tester, 'Save');
    final line = api.expenses.single.stockLines!.single;
    expect((line.itemId, line.qty), ('a' * 24, 25000));

    await tester.pumpWidget(const SizedBox());
    final rent = FakeExpenseApi();
    await pumpApp(tester, size: phone, saved: en, location: _list, expenses: rent, masters: masters);
    await tapText(tester, 'Add expense');
    await enter(tester, 'Amount paid, with GST (₹)', '1500');
    await tapText(tester, 'Stock purchase');
    await tapText(tester, 'Add an item');
    await tapText(tester, 'Rice');
    await enter(tester, 'Qty (kg)', '25');
    await tapText(tester, 'Rent');
    await tapText(tester, 'Save');
    expect(rent.expenses.single.stockLines, isEmpty);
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

      final captures = FakeCaptureApi()
        ..answers.add(testCapture(kind: CaptureKind.image, status: CaptureStatus.ready, expense: _read(), sure: false));
      await _snap(tester, FakeExpenseApi(), captures, size: phone, saved: {'settings.locale': code});
      expect(find.byType(TextFormField), findsWidgets);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());

      for (final how in ['voice', 'text']) {
        await pumpApp(tester, size: phone, saved: {'settings.locale': code}, location: '/app/expenses/$how');
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox());
      }
    }
  });
}
