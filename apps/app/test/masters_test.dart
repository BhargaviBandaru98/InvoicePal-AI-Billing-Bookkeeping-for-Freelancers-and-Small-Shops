import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/core/api.dart';
import 'package:material_ui/material_ui.dart';

import 'app_test.dart' show pumpApp;
import 'fakes.dart';

const desktop = Size(1280, 900);
const phone = Size(360, 780);
const en = {'settings.locale': 'en'};

Future<void> enter(WidgetTester tester, String label, String text) async {
  final field = find.widgetWithText(TextFormField, label);
  await tester.ensureVisible(field);
  await tester.enterText(field, text);
}

Future<void> tapText(WidgetTester tester, String text) async {
  await tester.ensureVisible(find.text(text).last);
  await tester.tap(find.text(text).last);
  await tester.pumpAndSettle();
}

Customer ravi({bool archived = false}) => Customer((b) => b
  ..id = 'c' * 24
  ..name = 'Ravi'
  ..whatsapp = '9876543210'
  ..gstin = null
  ..stateCode = StateCode.n36
  ..address.line1 = '1 Lane'
  ..address.city = 'Hyderabad'
  ..address.pincode = '500001'
  ..language = Language.hi
  ..remindersOff = false
  ..archived = archived
  ..balancePaise = 0
  ..oldestUnpaidDate = null);

Item rice() => Item((b) => b
  ..id = 'a' * 24
  ..name = 'Rice'
  ..aliases.replace(['chawal'])
  ..hsnSac = '1006'
  ..unit = Unit.KGS
  ..ratePaise = 6050
  ..rateIncludesTax = true
  ..gstRate = 500
  ..trackStock = true
  ..stockQty = 2500
  ..lowStockAt = 5000
  ..archived = false);

void main() {
  group('customers (FR-3.1)', () {
    testWidgets('a new customer needs only a name; state and language come from the shop', (tester) async {
      final api = FakeMasterApi();
      await pumpApp(tester, size: desktop, saved: en, location: '/app/customers', masters: api);
      expect(find.text('No customers yet'), findsOneWidget);

      await tapText(tester, 'Add customer');
      await tapText(tester, 'Save');
      expect(find.text('Fill this in'), findsOneWidget);
      expect(api.lastCustomerCreate, isNull);

      await enter(tester, 'Customer name', '  Suresh ');
      await tapText(tester, 'Save');
      final sent = api.lastCustomerCreate!;
      expect(sent.name, 'Suresh');
      expect(sent.stateCode, StateCode.n36); // the shop is in Telangana
      expect(sent.language, Language.te); // the shop's bill language
      expect(sent.whatsapp, isNull);
      expect(sent.address, isNull);
      expect(find.text('Suresh'), findsOneWidget);
      expect(find.text('Saved'), findsOneWidget);
    });

    testWidgets('checks the WhatsApp number, GSTIN and a half-filled address before sending', (tester) async {
      final api = FakeMasterApi();
      await pumpApp(tester, size: desktop, saved: en, location: '/app/customers', masters: api);
      await tapText(tester, 'Add customer');
      await enter(tester, 'Customer name', 'Bulk Traders');
      await enter(tester, 'WhatsApp number (optional)', '12345');
      await enter(tester, 'GSTIN (optional)', '36ABCDE1234F1Z5');
      await enter(tester, 'City or town', 'Hyderabad');
      await tapText(tester, 'Save');
      expect(find.text('Enter a 10-digit mobile number'), findsOneWidget);
      expect(find.text("Check this GSTIN; one character looks wrong"), findsOneWidget);
      expect(find.text('Fill in address, city and PIN code, or leave them all empty'), findsOneWidget);
      expect(api.lastCustomerCreate, isNull);

      await enter(tester, 'WhatsApp number (optional)', '9123456789');
      await enter(tester, 'GSTIN (optional)', '36ABCDE1234F1Z1');
      await enter(tester, 'City or town', '');
      await tapText(tester, 'Save');
      expect(api.lastCustomerCreate?.gstin, '36ABCDE1234F1Z1');
      expect(api.lastCustomerCreate?.whatsapp, '9123456789');
    });

    testWidgets('archiving sends the whole record and hides the customer', (tester) async {
      final api = FakeMasterApi()..customers.add(ravi());
      await pumpApp(tester, size: desktop, saved: en, location: '/app/customers', masters: api);
      expect(find.text('Ravi'), findsOneWidget);
      // A row opens the customer's ledger; the details are edited from there.
      await tapText(tester, 'Ravi');
      await tapText(tester, 'Edit customer');
      await tapText(tester, 'Archive');

      final sent = api.lastCustomerUpdate!;
      expect(sent.archived, isTrue);
      expect(sent.whatsapp, '9876543210');
      expect(sent.address?.city, 'Hyderabad');
      expect(sent.language, Language.hi);
      await tester.tap(find.byTooltip('Back'));
      await tester.pumpAndSettle();
      expect(find.text('Ravi'), findsNothing);

      await tapText(tester, 'Show archived');
      expect(find.text('Ravi'), findsOneWidget);
      expect(find.text('Archived'), findsOneWidget);
    });

    testWidgets('clearing a field sends null', (tester) async {
      final api = FakeMasterApi()..customers.add(ravi());
      await pumpApp(tester, size: desktop, saved: en, location: '/app/customers', masters: api);
      await tapText(tester, 'Ravi');
      await tapText(tester, 'Edit customer');
      await enter(tester, 'WhatsApp number (optional)', '');
      for (final label in ['Address', 'City or town', 'PIN code']) {
        await enter(tester, label, '');
      }
      await tapText(tester, 'Save');
      expect(api.lastCustomerUpdate?.whatsapp, isNull);
      expect(api.lastCustomerUpdate?.address, isNull);
      expect(api.lastCustomerUpdate?.archived, isFalse);
    });

    testWidgets('a field the API rejects is marked and the form stays open', (tester) async {
      final api = FakeMasterApi()..failWith = const ApiError('validation_failed', fields: {'name': 'too long'});
      await pumpApp(tester, size: desktop, saved: en, location: '/app/customers', masters: api);
      // The first list call fails with the error: retry, then add.
      await tapText(tester, 'Try again');
      api.failWith = const ApiError('validation_failed', fields: {'name': 'too long'});
      await tapText(tester, 'Add customer');
      await enter(tester, 'Customer name', 'Suresh');
      await tapText(tester, 'Save');
      expect(find.text('Check this'), findsOneWidget);
      expect(find.text("Couldn't save. Check your connection and try again."), findsOneWidget);
      expect(find.text('Add customer'), findsWidgets);
    });

    testWidgets('search finds by name or number', (tester) async {
      final api = FakeMasterApi()
        ..customers.add(ravi())
        ..customers.add(ravi().rebuild((b) => b
          ..id = 'd' * 24
          ..name = 'Anil'
          ..whatsapp = '9000000001'));
      await pumpApp(tester, size: desktop, saved: en, location: '/app/customers', masters: api);
      await tester.enterText(find.widgetWithText(TextField, 'Search by name or number'), '90000');
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pumpAndSettle();
      expect(find.text('Anil'), findsOneWidget);
      expect(find.text('Ravi'), findsNothing);
      await tester.enterText(find.widgetWithText(TextField, 'Search by name or number'), 'zzz');
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pumpAndSettle();
      expect(find.text('Nothing matches “zzz”'), findsOneWidget);
    });
  });

  group('items (FR-3.2)', () {
    testWidgets('price, GST rate and stock are sent as whole numbers', (tester) async {
      final api = FakeMasterApi();
      await pumpApp(tester, size: desktop, saved: en, location: '/app/items', masters: api, api: FakeAccountApi(gstType: GstType.regular));
      expect(find.text('No items yet'), findsOneWidget);
      await tapText(tester, 'Add item');

      await enter(tester, 'Item name', 'Rice');
      await enter(tester, 'Other names (optional)', 'chawal, चावल, Chawal, ');
      await enter(tester, 'HSN/SAC code (optional)', '1006');
      await tester.tap(find.text('Unit'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('kg').last);
      await tester.pumpAndSettle();
      await enter(tester, 'Price (₹)', '60.50');

      // No GST rate picked yet.
      await tapText(tester, 'Save');
      expect(find.text('Fill this in'), findsOneWidget);
      await tapText(tester, '5%');
      await tapText(tester, 'Track stock');
      await enter(tester, 'Opening stock (kg)', '2.5');
      await enter(tester, 'Warn when stock falls to (optional)', '5');
      await tapText(tester, 'Save');

      final sent = api.lastItemCreate!;
      expect(sent.aliases?.toList(), ['chawal', 'चावल']);
      expect(sent.hsnSac, '1006');
      expect(sent.unit, Unit.KGS);
      expect(sent.ratePaise, 6050);
      expect(sent.rateIncludesTax, isTrue);
      expect(sent.gstRate, 500);
      expect(sent.trackStock, isTrue);
      expect(sent.stockQty, 2500);
      expect(sent.lowStockAt, 5000);

      // The list shows price per unit, GST and stock, and flags low stock.
      expect(find.text('₹60.50 / kg · GST 5% · 2.5 kg in stock'), findsOneWidget);
      expect(find.text('Low stock'), findsOneWidget);
    });

    testWidgets('another GST rate can be typed; bad numbers are caught', (tester) async {
      final api = FakeMasterApi();
      await pumpApp(tester, size: desktop, saved: en, location: '/app/items', masters: api, api: FakeAccountApi(gstType: GstType.regular));
      await tapText(tester, 'Add item');
      await enter(tester, 'Item name', 'Gold ring');
      await tester.tap(find.text('Unit'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('pcs').last);
      await tester.pumpAndSettle();
      await enter(tester, 'Price (₹)', '60.505');
      await enter(tester, 'HSN/SAC code (optional)', '71131');
      await tapText(tester, 'Other');
      await enter(tester, 'GST rate (%)', '101');
      await tapText(tester, 'Save');
      expect(find.text('Enter an amount like 60 or 60.50'), findsOneWidget);
      expect(find.text('HSN/SAC is 4, 6 or 8 digits'), findsOneWidget);
      expect(find.text('Enter a rate from 0 to 100'), findsOneWidget);
      expect(api.lastItemCreate, isNull);

      await enter(tester, 'Price (₹)', '25000');
      await enter(tester, 'HSN/SAC code (optional)', '7113');
      await enter(tester, 'GST rate (%)', '3');
      await tapText(tester, 'Save');
      expect(api.lastItemCreate?.gstRate, 300);
      expect(api.lastItemCreate?.ratePaise, 2500000);
      expect(api.lastItemCreate?.stockQty, 0);
    });

    testWidgets('editing never sends stock; it only shows it', (tester) async {
      final api = FakeMasterApi()..items.add(rice());
      await pumpApp(tester, size: desktop, saved: en, location: '/app/items', masters: api, api: FakeAccountApi(gstType: GstType.regular));
      await tapText(tester, 'Rice');
      expect(find.text('Stock now: 2.5 kg'), findsOneWidget);
      expect(find.widgetWithText(TextFormField, 'Price (₹)'), findsOneWidget);
      expect(find.text('60.50'), findsOneWidget);
      await enter(tester, 'Price (₹)', '62');
      await tapText(tester, 'Save');
      final sent = api.lastItemUpdate!;
      expect(sent.ratePaise, 6200);
      expect(sent.gstRate, 500);
      expect(sent.lowStockAt, 5000);
      expect(sent.aliases.toList(), ['chawal']);
      expect(api.items.single.stockQty, 2500);
    });
  });

  for (final size in [desktop, phone]) {
    testWidgets('low stock: the dashboard warns, the owner adds what came in (D32, ${size.width})', (tester) async {
      final api = FakeMasterApi()
        ..items.add(rice())
        ..items.add(rice().rebuild((b) => b
          ..id = 'b' * 24
          ..name = 'Dal'
          ..stockQty = 9000));
      await pumpApp(tester, size: size, saved: en, masters: api);
      await tapText(tester, '1 item is low on stock');
      expect(find.text('Rice'), findsOneWidget);
      expect(find.text('Dal'), findsNothing);
      expect(find.text('Show archived'), findsNothing);

      await tapText(tester, 'Rice');
      await enter(tester, 'Price (₹)', '62');
      await tapText(tester, 'Change stock');
      await tapText(tester, 'Save');
      expect(find.text('Enter a number with up to 3 decimals'), findsOneWidget);
      expect(api.stockKeys, isEmpty);

      // A failed save is tried again with the same key.
      await tester.enterText(find.widgetWithText(TextField, 'Quantity (kg)'), '3.5');
      api.failWith = const ApiError('network');
      await tapText(tester, 'Save');
      expect(api.items.first.stockQty, 2500);
      await tapText(tester, 'Save');
      expect(api.items.first.stockQty, 6000);
      expect(find.text('Stock now: 6 kg'), findsOneWidget);
      // What was typed in the item form is still there.
      expect(find.text('62'), findsOneWidget);

      await tapText(tester, 'Cancel');
      expect(find.text('Nothing is low on stock'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('stock can go out or be counted, down to nothing left (D32)', (tester) async {
    final api = FakeMasterApi()..items.add(rice());
    await pumpApp(tester, size: phone, saved: en, location: '/app/items', masters: api);
    await tapText(tester, 'Rice');
    await tapText(tester, 'Change stock');
    await tapText(tester, 'Went out');
    expect(find.textContaining('Bills lower stock on their own.'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, 'Quantity (kg)'), '0.5');
    await tapText(tester, 'Save');
    expect(find.text('Stock now: 2 kg'), findsOneWidget);
    await tapText(tester, 'Change stock');
    await tapText(tester, 'I counted');
    await tester.enterText(find.widgetWithText(TextField, 'Quantity (kg)'), '0');
    await tapText(tester, 'Save');
    expect(find.text('Stock now: 0 kg'), findsOneWidget);
    expect(api.stockKeys.toSet(), hasLength(2));
  });

  testWidgets('a shop that does not charge GST is never asked about it (D28)', (tester) async {
    final api = FakeMasterApi()..items.add(rice());
    await pumpApp(tester, size: phone, saved: en, location: '/app/items', masters: api);
    expect(find.text('₹60.50 / kg · 2.5 kg in stock'), findsOneWidget);
    await tapText(tester, 'Add item');
    expect(find.textContaining('GST'), findsNothing);
    expect(find.textContaining('HSN'), findsNothing);
    await enter(tester, 'Item name', 'Salt');
    await tester.tap(find.text('Unit'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('kg').last);
    await tester.pumpAndSettle();
    await enter(tester, 'Price (₹)', '20');
    await tapText(tester, 'Save');
    expect(api.lastItemCreate!.gstRate, 0);

    // An item that already has a rate keeps it, for the day the shop charges GST.
    await tapText(tester, 'Rice');
    await tapText(tester, 'Save');
    expect(api.lastItemUpdate!.gstRate, 500);
    expect(api.lastItemUpdate!.hsnSac, '1006');
  });

  testWidgets('the item form fits a 360 px phone in Telugu', (tester) async {
    // Any overflow is reported as a test failure, so opening the forms is the check.
    final api = FakeMasterApi()..items.add(rice());
    await pumpApp(tester, size: phone, saved: {'settings.locale': 'te'}, location: '/app/items', masters: api, api: FakeAccountApi(gstType: GstType.regular));
    expect(find.text('వస్తువును చేర్చండి'), findsOneWidget);
    await tapText(tester, 'Rice');
    expect(find.text('వస్తువు వివరాలు మార్చండి'), findsOneWidget);
    await tapText(tester, 'రద్దు చేయండి');
  });

  testWidgets('the customer form fits a 360 px phone in Telugu', (tester) async {
    await pumpApp(tester, size: phone, saved: {'settings.locale': 'te'}, location: '/app/customers');
    await tapText(tester, 'కస్టమర్‌ను చేర్చండి');
    await tester.drag(find.byType(SingleChildScrollView).last, const Offset(0, -2000));
    await tester.pumpAndSettle();
    expect(find.text('సేవ్ చేయండి'), findsOneWidget);
  });
}
