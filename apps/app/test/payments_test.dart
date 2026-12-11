import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import 'app_test.dart' show pumpApp;
import 'fakes.dart';
import 'invoices_test.dart' show regularShop;
import 'masters_test.dart' show desktop, en, phone, tapText;

// The bill used here: 1 kg of Rice at ₹60.50 including 5% GST, rounded to ₹61.00.
const _ravi = 'cccccccccccccccccccccccc';

Future<void> _type(WidgetTester tester, String label, String text) async {
  final field = find.widgetWithText(TextField, label).last;
  await tester.ensureVisible(field);
  await tester.enterText(field, text);
}

/// Issues the bill for Ravi and opens [location] with the shop's fakes and a payment fake.
Future<FakePaymentApi> _open(
  WidgetTester tester,
  String location, {
  Size size = desktop,
  Map<String, Object> saved = en,
  bool issue = true,
}) async {
  final shop = regularShop();
  final payments = FakePaymentApi(bills: shop.invoices, masters: shop.masters);
  if (issue) {
    final draft = await shop.invoices.create(
      'k' * 32,
      InvoiceDraft(
        (b) => b
          ..customerId = _ravi
          ..dueDate = '2026-12-18'
          ..notes = null
          ..lines.add(
            InvoiceLineInput(
              (x) => x
                ..itemId = 'a' * 24
                ..name = 'Rice'
                ..hsnSac = '1006'
                ..unit = Unit.KGS
                ..qty = 1000
                ..ratePaise = 6050
                ..rateIncludesTax = true
                ..gstRate = 500
                ..discount = null,
            ),
          ),
      ),
    );
    await shop.invoices.issue(draft.id);
  }
  await pumpApp(
    tester,
    size: size,
    saved: saved,
    location: location.replaceAll('{bill}', shop.invoices.invoices.firstOrNull?.id ?? ''),
    api: shop.account,
    masters: shop.masters,
    invoices: shop.invoices,
    payments: payments,
  );
  return payments;
}

void main() {
  group('payments on a bill (FR-5.2)', () {
    testWidgets('a part payment shows what is left; voiding it lets the bill be cancelled again', (tester) async {
      final payments = await _open(tester, '/app/invoices/{bill}');
      await tapText(tester, 'Record payment');
      // The amount starts at what is left on the bill.
      expect(find.widgetWithText(TextField, '61'), findsOneWidget);
      await _type(tester, 'Amount (₹)', '20');
      await tapText(tester, 'UPI');
      // The note is the dialog's second field (its label sits above the box).
      await tester.enterText(
        find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)).at(1),
        'GPay',
      );
      await tapText(tester, 'Save');

      expect(find.text('Payment saved'), findsOneWidget);
      expect(payments.entries.single.mode, PaymentMode.upi);
      expect(payments.entries.single.note, 'GPay');
      expect(find.text('Paid ₹20.00 · Left to pay ₹41.00'), findsOneWidget);
      expect(find.text('Part paid'), findsOneWidget);
      expect(find.text('Cancel bill'), findsNothing);
      expect(find.text('Payments'), findsOneWidget);
      expect(find.text('− ₹20.00'), findsOneWidget);

      await tester.tap(find.byTooltip('Void'));
      await tester.pumpAndSettle();
      await tapText(tester, 'Void');
      expect(find.text('Write a reason'), findsOneWidget);
      await _type(tester, 'Reason', 'Wrong bill');
      await tapText(tester, 'Void');
      expect(find.text('Entry voided'), findsOneWidget);
      expect(payments.entries.single.voided, isTrue);
      expect(find.textContaining('Left to pay'), findsNothing);
      expect(find.text('Cancel bill'), findsOneWidget);
    });

    testWidgets('more than is left to pay is caught and a paid bill takes no more', (tester) async {
      await _open(tester, '/app/invoices/{bill}');
      await tapText(tester, 'Record payment');
      await _type(tester, 'Amount (₹)', '100');
      await tapText(tester, 'Save');
      expect(find.text('More than is left to pay on this bill'), findsOneWidget);
      await _type(tester, 'Amount (₹)', '0');
      await tapText(tester, 'Save');
      expect(find.text('Enter an amount above zero'), findsOneWidget);
      await _type(tester, 'Amount (₹)', '61');
      await tapText(tester, 'Save');
      expect(find.text('Paid'), findsOneWidget);
      expect(find.text('Record payment'), findsNothing);
    });
  });

  testWidgets('a bill left open in another tab shows a payment made on the ledger', (tester) async {
    await _open(tester, '/app/invoices/{bill}');
    expect(find.text('Record payment'), findsOneWidget);
    await tapText(tester, 'Customers');
    await tapText(tester, 'Ravi');
    await tapText(tester, 'Record payment');
    await tapText(tester, 'Save');
    expect(find.text('Nothing due'), findsOneWidget);

    await tapText(tester, 'Invoices');
    expect(find.text('Paid'), findsOneWidget);
    expect(find.text('Paid ₹61.00 · Left to pay ₹0.00'), findsOneWidget);
    expect(find.text('Record payment'), findsNothing);
  });

  group('the udhaar ledger (FR-5.1, FR-5.3, FR-5.4)', () {
    testWidgets('udhaar, a general payment and the statement', (tester) async {
      final payments = await _open(tester, '/app/customers/$_ravi', issue: false);
      expect(find.text('Nothing due'), findsOneWidget);
      expect(find.text('No bills or payments yet'), findsOneWidget);
      expect(find.text('Share statement'), findsNothing);

      await tapText(tester, 'Add udhaar');
      await tapText(tester, 'Save');
      expect(find.text('Enter an amount above zero'), findsOneWidget);
      expect(find.text('Write what it was for'), findsOneWidget);
      await _type(tester, 'Amount (₹)', '50');
      await _type(tester, 'What was it for?', 'Oil');
      await tapText(tester, 'Save');
      expect(find.text('Owes ₹50.00'), findsOneWidget);
      expect(find.textContaining('Unpaid since'), findsOneWidget);
      expect(find.text('Udhaar'), findsOneWidget);

      await tapText(tester, 'Share statement');
      expect(find.text('Statement for Ravi'), findsOneWidget);
      expect(find.textContaining('₹50.00'), findsWidgets);
      await tapText(tester, 'हिन्दी');
      expect(payments.statementLanguages.last, Language.hi);
      await tapText(tester, 'Close');

      await tapText(tester, 'Record payment');
      await tapText(tester, 'Discount / write-off');
      await tapText(tester, 'Save');
      expect(payments.entries.last.kind, LedgerKind.adjustment);
      expect(payments.entries.last.mode, isNull);
      expect(find.text('Nothing due'), findsOneWidget);
    });

    testWidgets('the customer list shows each balance and opens the ledger', (tester) async {
      await _open(tester, '/app/customers');
      expect(find.text('Owes ₹61.00'), findsOneWidget);
      await tapText(tester, 'Ravi');
      await tapText(tester, 'Add udhaar');
      await _type(tester, 'Amount (₹)', '10');
      await _type(tester, 'What was it for?', 'Sugar');
      await tapText(tester, 'Save');
      expect(find.text('Owes ₹71.00'), findsOneWidget);
      await tester.tap(find.byTooltip('Back'));
      await tester.pumpAndSettle();
      expect(find.text('Owes ₹71.00'), findsOneWidget);
    });

    testWidgets('360 px Telugu: the ledger and the payment dialog fit', (tester) async {
      await _open(tester, '/app/customers/$_ravi', size: phone, saved: {'settings.locale': 'te'});
      expect(find.text('బాకీ ₹61.00'), findsOneWidget);
      await tapText(tester, 'చెల్లింపు నమోదు చేయండి');
      expect(find.text('తగ్గింపు / మాఫీ'), findsOneWidget);
    });
  });

  testWidgets('the dashboard shows today\'s sales, money due and the latest bills', (tester) async {
    await _open(tester, '/app');
    expect(find.text("Today's sales"), findsOneWidget);
    expect(find.text('Bills: 1'), findsOneWidget);
    expect(find.text('Money due'), findsOneWidget);
    expect(find.text('₹61.00'), findsNWidgets(2));
    expect(find.text('INV/2026-27/0001'), findsOneWidget);
  });
}
