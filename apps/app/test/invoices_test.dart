import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import 'package:invoicepal_app/core/api.dart' show ApiError;

import 'app_test.dart' show pumpApp;
import 'fakes.dart';
import 'masters_test.dart' show desktop, en, enter, phone, ravi, rice, tapText;

/// Shop in Telangana (36) registered for GST, with Rice (₹60.50 a kg incl. 5% GST) and Ravi (Telangana).
({FakeMasterApi masters, FakeInvoiceApi invoices, FakeAccountApi account}) regularShop({Customer? customer}) {
  final masters = FakeMasterApi()
    ..items.add(rice())
    ..customers.add(customer ?? ravi());
  return (
    masters: masters,
    invoices: FakeInvoiceApi(
      business: testBusiness(gstType: GstType.regular),
      masters: masters,
    ),
    account: FakeAccountApi(gstType: GstType.regular),
  );
}

Future<void> openEditor(
  WidgetTester tester,
  ({FakeMasterApi masters, FakeInvoiceApi invoices, FakeAccountApi account}) shop, {
  Size size = desktop,
  Map<String, Object> saved = en,
}) async {
  await pumpApp(
    tester,
    size: size,
    saved: saved,
    location: '/app/invoices/new',
    api: shop.account,
    masters: shop.masters,
    invoices: shop.invoices,
  );
}

/// Issues a bill for Ravi (1 kg rice) and opens it.
Future<void> openIssuedBill(
  WidgetTester tester,
  ({FakeMasterApi masters, FakeInvoiceApi invoices, FakeAccountApi account}) shop, {
  Size size = desktop,
  Map<String, Object> saved = en,
  Future<void> Function(Uint8List, String, String)? sharePdf,
}) async {
  final draft = await shop.invoices.create(
    'k' * 32,
    InvoiceDraft(
      (b) => b
        ..customerId = 'c' * 24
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
  await pumpApp(
    tester,
    sharePdf: sharePdf,
    size: size,
    saved: saved,
    location: '/app/invoices/${draft.id}',
    api: shop.account,
    masters: shop.masters,
    invoices: shop.invoices,
  );
}

Finder row(String label) => find.ancestor(of: find.text(label), matching: find.byType(Row)).first;

void expectRow(String label, String amount) => expect(
  find.descendant(of: row(label), matching: find.text(amount)),
  findsOneWidget,
  reason: '$label = $amount',
);

void main() {
  group('bill editor (FR-1.5, FR-2.1 to FR-2.6)', () {
    testWidgets('a walk-in sale works out CGST and SGST as items are added', (tester) async {
      final shop = regularShop();
      await openEditor(tester, shop);
      expect(find.text('Walk-in customer'), findsOneWidget);
      expect(find.text('Tax invoice'), findsOneWidget);
      // Indian date format (FR-8.3): the due date is 7 days from today.
      final due = DateTime.now().add(const Duration(days: 7));
      final dd = due.day.toString().padLeft(2, '0'), mm = due.month.toString().padLeft(2, '0');
      expect(find.text('$dd-$mm-${due.year}'), findsOneWidget);

      await tapText(tester, 'Add item');
      await tapText(tester, 'Rice');
      await enter(tester, 'Qty (kg)', '2.5');
      await tester.pump();
      // 2.5 kg × ₹60.50 incl. 5%: taxable ₹144.05, CGST and SGST ₹3.60 each, ₹151.25 rounded to ₹151.
      expectRow('Taxable value', '₹144.05');
      expectRow('CGST', '₹3.60');
      expectRow('SGST', '₹3.60');
      expectRow('Round off', '-₹0.25');
      expectRow('Total', '₹151.00');
      expect(find.text('IGST'), findsNothing);
    });

    testWidgets('Save draft sends whole numbers, and a second save updates the same draft', (tester) async {
      final shop = regularShop();
      await openEditor(tester, shop);
      await tapText(tester, 'Add item');
      await tapText(tester, 'Rice');
      await enter(tester, 'Qty (kg)', '2.5');
      await enter(tester, 'Discount (₹ or %)', '5%');
      await tapText(tester, 'Save draft');

      final sent = shop.invoices.lastDraft!;
      expect(sent.customerId, isNull);
      expect(sent.lines.single.itemId, 'a' * 24);
      expect(sent.lines.single.qty, 2500);
      expect(sent.lines.single.ratePaise, 6050);
      expect(sent.lines.single.discount!.kind, DiscountKindEnum.percent);
      expect(sent.lines.single.discount!.value, 500);
      expect(shop.invoices.lastKey, matches(RegExp(r'^[A-Za-z0-9]{32}$')));
      expect(find.text('Draft bill'), findsOneWidget);
      await tester.pump(const Duration(seconds: 4)); // let the "Saved" message go
      await tester.pumpAndSettle();

      await enter(tester, 'Discount (₹ or %)', '10');
      await tapText(tester, 'Save draft');
      expect(shop.invoices.invoices, hasLength(1));
      expect(shop.invoices.lastDraft!.lines.single.discount!.kind, DiscountKindEnum.amount);
      expect(shop.invoices.lastDraft!.lines.single.discount!.value, 1000);
    });

    testWidgets('200 grams for ₹200 is typed as said, and saved in the item\'s own unit', (tester) async {
      final shop = regularShop();
      await openEditor(tester, shop);
      await tapText(tester, 'Add item');
      await tapText(tester, 'Rice');
      await tapText(tester, 'kg');
      await tester.tap(find.text('g').last);
      await tester.pumpAndSettle();
      await enter(tester, 'Qty (g)', '200');
      await tapText(tester, '/ kg');
      await tester.tap(find.text('Total').last);
      await tester.pumpAndSettle();
      await enter(tester, 'Rate (₹)', '200');
      await tester.pump();
      expect(find.text('₹200.00'), findsNWidgets(2)); // the line and the total
      expect(find.text('= ₹1,000.00 / kg'), findsOneWidget);
      await tapText(tester, 'Save draft');
      final line = shop.invoices.lastDraft!.lines.single;
      expect((line.unit, line.qty, line.ratePaise), (Unit.KGS, 200, 100000));
    });

    testWidgets('a discount that is not an amount or a percent is refused', (tester) async {
      final shop = regularShop();
      await openEditor(tester, shop);
      await tapText(tester, 'Add item');
      await tapText(tester, 'Rice');
      await enter(tester, 'Discount (₹ or %)', 'abc');
      await tapText(tester, 'Save draft');
      expect(find.text('Enter an amount like 10, or a percent like 5%'), findsOneWidget);
      expect(shop.invoices.lastDraft, isNull);

      // More than the line is worth.
      await enter(tester, 'Discount (₹ or %)', '100');
      await tapText(tester, 'Save draft');
      expect(find.text('Enter an amount like 10, or a percent like 5%'), findsOneWidget);
      expect(shop.invoices.lastDraft, isNull);
    });

    testWidgets('a customer in another state is charged IGST', (tester) async {
      final shop = regularShop(customer: ravi().rebuild((b) => b..stateCode = StateCode.n29));
      await openEditor(tester, shop);
      await tester.tap(find.byTooltip('Choose customer'));
      await tester.pumpAndSettle();
      await tapText(tester, 'Ravi');
      expect(find.text('Karnataka'), findsOneWidget);
      await tapText(tester, 'Add item');
      await tapText(tester, 'Rice');
      await tester.pump();
      // 1 kg × ₹60.50 incl. 5%: taxable ₹57.62, IGST ₹2.88.
      expectRow('IGST', '₹2.88');
      expect(find.text('CGST'), findsNothing);
    });

    testWidgets('a shop with no GST number makes a plain bill and sees no GST on it (D28)', (tester) async {
      final masters = FakeMasterApi()..items.add(rice());
      await pumpApp(
        tester,
        size: desktop,
        saved: en,
        location: '/app/invoices/new',
        masters: masters,
        invoices: FakeInvoiceApi(masters: masters),
      );
      expect(find.text('Bill'), findsOneWidget);
      await tapText(tester, 'Add item');
      await tapText(tester, 'Rice');
      await tester.pump();
      expect(find.textContaining('GST'), findsNothing);
      expect(find.text('Taxable value'), findsNothing);
      expectRow('Total', '₹61.00');
    });
  });

  group('issue and cancel (FR-2.7, FR-2.9)', () {
    testWidgets('Issue asks first, then shows the numbered bill without edit fields', (tester) async {
      final shop = regularShop();
      await openEditor(tester, shop);
      await tester.tap(find.byTooltip('Choose customer'));
      await tester.pumpAndSettle();
      await tapText(tester, 'Ravi');
      await tapText(tester, 'Add item');
      await tapText(tester, 'Rice');

      await tapText(tester, 'Confirm and issue');
      expect(find.text('Issue this bill?'), findsOneWidget);
      await tapText(tester, 'Cancel');
      expect(shop.invoices.invoices, isEmpty);

      await tapText(tester, 'Confirm and issue');
      await tapText(tester, 'Confirm and issue');
      expect(find.text('Bill INV/2026-27/0001 issued'), findsOneWidget);
      expect(find.text('INV/2026-27/0001'), findsOneWidget);
      expect(shop.invoices.invoices.single.status, InvoiceStatus.issued);
      expect(find.text('Ravi'), findsOneWidget);
      expect(find.byType(TextFormField), findsNothing);
      expect(find.text('Cancel bill'), findsOneWidget);
    });

    testWidgets('a walk-in sale is paid now; udhaar needs a customer with a number (D40)', (tester) async {
      final shop = regularShop(customer: ravi().rebuild((b) => b..whatsapp = null));
      await openEditor(tester, shop, size: phone);
      await tapText(tester, 'Add item');
      await tapText(tester, 'Rice');
      await tapText(tester, 'Confirm and issue');
      await tapText(tester, 'Udhaar (pay later)');
      expect(find.text('For udhaar, choose the customer, so you can remind them.'), findsOneWidget);
      final issue = find.descendant(
        of: find.byType(AlertDialog),
        matching: find.widgetWithText(FilledButton, 'Confirm and issue'),
      );
      expect(tester.widget<FilledButton>(issue).onPressed, isNull);
      await tapText(tester, 'Paid now');
      await tapText(tester, 'UPI');
      await tapText(tester, 'Confirm and issue');
      expect(shop.invoices.lastPaidNow, PaymentMode.upi);
      expect(shop.invoices.invoices.single.status, InvoiceStatus.paid);
    });

    testWidgets('udhaar for a customer without a number says to add one', (tester) async {
      final shop = regularShop(customer: ravi().rebuild((b) => b..whatsapp = null));
      await openEditor(tester, shop);
      await tester.tap(find.byTooltip('Choose customer'));
      await tester.pumpAndSettle();
      await tapText(tester, 'Ravi');
      await tapText(tester, 'Add item');
      await tapText(tester, 'Rice');
      await tapText(tester, 'Confirm and issue');
      await tapText(tester, 'Confirm and issue');
      expect(find.textContaining("add this customer's WhatsApp number"), findsOneWidget);
      expect(shop.invoices.invoices.single.status, InvoiceStatus.draft);
    });

    testWidgets('Issue with no items says what is missing', (tester) async {
      final shop = regularShop();
      await openEditor(tester, shop);
      await tapText(tester, 'Confirm and issue');
      expect(find.text('Add at least one item'), findsOneWidget);
      expect(find.text('Issue this bill?'), findsNothing);
    });

    testWidgets('Cancel keeps the number and records the reason', (tester) async {
      final shop = regularShop();
      await openIssuedBill(tester, shop);

      await tapText(tester, 'Cancel bill');
      expect(find.text('Cancel bill INV/2026-27/0001?'), findsOneWidget);
      await tapText(tester, 'Keep bill');
      expect(shop.invoices.invoices.single.status, InvoiceStatus.issued);

      await tapText(tester, 'Cancel bill');
      await tester.enterText(
        find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)),
        'Wrong rate',
      );
      await tapText(tester, 'Cancel bill');
      expect(shop.invoices.lastCancelReason, 'Wrong rate');
      expect(find.text('Bill cancelled'), findsOneWidget);
      expect(find.text('INV/2026-27/0001'), findsOneWidget);
      expect(find.text('Cancelled'), findsOneWidget);
      expect(find.text('Reason: Wrong rate'), findsOneWidget);
      expect(find.text('Cancel bill'), findsNothing);
      expect(find.text('Share'), findsNothing); // a cancelled bill is not shared again
    });

    testWidgets("Share opens in the bill's language and fetches the link again for another", (tester) async {
      final shop = regularShop(); // Ravi prefers Hindi
      String? copied;
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.setData') copied = (call.arguments as Map)['text'] as String?;
        return null;
      });
      await openIssuedBill(tester, shop);
      expect(shop.invoices.invoices.single.language, Language.hi);

      await tapText(tester, 'Share');
      expect(find.text('Share bill INV/2026-27/0001'), findsOneWidget);
      expect(shop.invoices.shareLanguages, [Language.hi]);
      expect(find.textContaining('बिल INV/2026-27/0001'), findsOneWidget);

      await tapText(tester, 'English');
      expect(shop.invoices.shareLanguages.last, Language.en);
      expect(find.textContaining(': bill INV/2026-27/0001'), findsOneWidget);
      expect(find.textContaining('?lang=en'), findsOneWidget);
      expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Open WhatsApp')).onPressed, isNotNull);

      await tapText(tester, 'Copy link');
      expect(find.text('Link copied'), findsOneWidget);
      expect(copied, 'https://bills.test/i/${'t' * 32}?lang=en');
      await tapText(tester, 'Close');
      expect(find.byType(AlertDialog), findsNothing);
    });

    testWidgets('on a phone, Share sends the PDF itself once it is made, with its message', (tester) async {
      final shop = regularShop();
      final sent = <(String, String)>[];
      await openIssuedBill(tester, shop, sharePdf: (_, name, text) async => sent.add((name, text)));
      shop.invoices.pdfWaits = 1;
      await tapText(tester, 'Share');
      await tester.tap(find.text('Send PDF'));
      await tester.pump();
      expect(sent, isEmpty);
      await tester.pump(const Duration(seconds: 2));
      await tester.pumpAndSettle();
      expect(sent.single.$1, 'INV-2026-27-0001.pdf');
      expect(sent.single.$2, contains('INV/2026-27/0001'));

      shop.invoices.failWith = const ApiError('network');
      await tapText(tester, 'Send PDF');
      expect(find.text("The PDF didn't arrive. Try again in a minute."), findsOneWidget);
    });

    testWidgets('Share says so when the link cannot be fetched, and tries again', (tester) async {
      final shop = regularShop();
      await openIssuedBill(tester, shop);
      shop.invoices.failWith = const ApiError('network');
      await tapText(tester, 'Share');
      expect(find.text("Couldn't get the link. Check your connection and try again."), findsOneWidget);
      expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Open WhatsApp')).onPressed, isNull);
      await tapText(tester, 'Try again');
      expect(find.textContaining('बिल INV/2026-27/0001'), findsOneWidget);
    });
  });

  group('bills list (FR-2.9)', () {
    testWidgets('filters by status and finds by customer', (tester) async {
      final shop = regularShop();
      InvoiceDraft draftFor(String? customerId) => InvoiceDraft(
        (b) => b
          ..customerId = customerId
          ..dueDate = '2999-12-31'
          ..notes = null
          ..lines.add(
            InvoiceLineInput(
              (x) => x
                ..itemId = null
                ..name = 'Tea'
                ..hsnSac = null
                ..unit = Unit.PCS
                ..qty = 1000
                ..ratePaise = 1000
                ..rateIncludesTax = false
                ..gstRate = 0
                ..discount = null,
            ),
          ),
      );
      final issued = await shop.invoices.create('a' * 32, draftFor('c' * 24));
      await shop.invoices.issue(issued.id);
      await shop.invoices.create('b' * 32, draftFor(null));

      await pumpApp(
        tester,
        size: desktop,
        saved: en,
        location: '/app/invoices',
        api: shop.account,
        masters: shop.masters,
        invoices: shop.invoices,
      );
      expect(find.text('INV/2026-27/0001'), findsOneWidget);
      expect(find.text('Draft bill'), findsOneWidget);

      // The chip, not the bill's "Due" badge.
      await tester.tap(find.widgetWithText(ChoiceChip, 'Due'));
      await tester.pumpAndSettle();
      expect(find.text('Draft bill'), findsNothing);
      expect(find.text('INV/2026-27/0001'), findsOneWidget);
      await tester.tap(find.widgetWithText(ChoiceChip, 'Paid'));
      await tester.pumpAndSettle();
      expect(find.text('INV/2026-27/0001'), findsNothing);

      await tapText(tester, 'All');
      await tester.enterText(find.widgetWithText(TextField, 'Search by bill number or customer'), 'ravi');
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pumpAndSettle();
      expect(find.text('INV/2026-27/0001'), findsOneWidget);
      expect(find.text('Draft bill'), findsNothing);
    });

    testWidgets('New bill → Type a bill → the full form opens the editor', (tester) async {
      final shop = regularShop();
      await pumpApp(
        tester,
        size: desktop,
        saved: en,
        api: shop.account,
        masters: shop.masters,
        invoices: shop.invoices,
      );
      await tester.tap(find.widgetWithText(FilledButton, 'New bill'));
      await tester.pumpAndSettle();
      await tapText(tester, 'Type a bill');
      expect(find.text('Make the bill'), findsOneWidget);
      await tapText(tester, 'Fill in the full form');
      expect(find.text('Walk-in customer'), findsOneWidget);
      expect(find.text('Save draft'), findsOneWidget);
    });
  });

  testWidgets('360 px Telugu: the editor fits with an item added', (tester) async {
    final shop = regularShop();
    await openEditor(tester, shop, size: phone, saved: {'settings.locale': 'te'});
    await tapText(tester, 'బిల్‌లో వస్తువు చేర్చండి');
    await tapText(tester, 'Rice');
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(find.text('నిర్ధారించి జారీ చేయండి'), findsOneWidget);
  });

  testWidgets('360 px Telugu: the share dialog fits', (tester) async {
    final shop = regularShop();
    await openIssuedBill(tester, shop, size: phone, saved: {'settings.locale': 'te'});
    await tapText(tester, 'షేర్ చేయండి');
    expect(tester.takeException(), isNull);
    expect(find.text('WhatsApp తెరవండి'), findsOneWidget);
    expect(find.text('లింక్ కాపీ చేయండి'), findsOneWidget);
  });
}
