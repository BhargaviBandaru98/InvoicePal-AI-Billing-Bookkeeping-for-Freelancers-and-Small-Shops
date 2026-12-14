import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/core/api.dart';
import 'package:material_ui/material_ui.dart';

import 'app_test.dart' show pumpApp;
import 'fakes.dart';
import 'masters_test.dart' show en, enter, phone, tapText;

// Settings → Shop details (D28).
void main() {
  testWidgets('adds a phone and licence line, and keeps everything else of the shop', (tester) async {
    final account = FakeAccountApi();
    await pumpApp(tester, size: phone, saved: en, location: '/app/settings', api: account);
    await tapText(tester, 'Shop details');
    await enter(tester, 'Business name', 'Lakshmi Stores');
    await enter(tester, 'Phone number on bills (optional)', '98765');
    await enter(tester, 'One more line on bills (optional)', ' FSSAI 12345678901234 ');
    await tapText(tester, 'Save');
    expect(find.text('Enter a 10-digit mobile number'), findsOneWidget);
    expect(account.lastUpdate, isNull);

    await enter(tester, 'Phone number on bills (optional)', '9876543210');
    await tapText(tester, 'Save');
    final sent = account.lastUpdate!;
    expect(sent.name, 'Lakshmi Stores');
    expect(sent.billPhone, '9876543210');
    expect(sent.billLine, 'FSSAI 12345678901234');
    expect(sent.address.line1, '12-3 Main Road');
    expect(sent.gstType, GstType.unregistered);
    expect(sent.gstin, isNull);
    expect(sent.reminderDefaults.daysFromDue, [-1, 0, 3, 7]);
    expect(find.text('Saved'), findsOneWidget);
  });

  testWidgets('a shop that starts charging GST gives its GSTIN and is told to set the item rates', (tester) async {
    final account = FakeAccountApi();
    await pumpApp(tester, size: phone, saved: en, location: '/app/settings', api: account);
    await tapText(tester, 'Shop details');
    await tapText(tester, 'Yes, I charge GST');
    await tapText(tester, 'Save');
    expect(find.text('Fill this in'), findsOneWidget);
    await enter(tester, 'GSTIN', '36AAAAA1111A1ZX');
    await tapText(tester, 'Save');
    expect(account.lastUpdate!.gstType, GstType.regular);
    expect(account.lastUpdate!.gstin, '36AAAAA1111A1ZX');
    expect(find.text('Saved. Now set the GST rate on each of your items.'), findsOneWidget);
  });

  testWidgets('a shop that gives up its GST number sends none', (tester) async {
    final account = FakeAccountApi(gstType: GstType.regular);
    await pumpApp(tester, size: phone, saved: en, location: '/app/settings', api: account);
    await tapText(tester, 'Shop details');
    await tapText(tester, 'No GST number');
    await tapText(tester, 'Save');
    expect(account.lastUpdate!.gstType, GstType.unregistered);
    expect(account.lastUpdate!.gstin, isNull);
  });

  testWidgets('a field the API rejects is shown, and the form stays open', (tester) async {
    final account = FakeAccountApi();
    await pumpApp(tester, size: phone, saved: en, location: '/app/settings', api: account);
    await tapText(tester, 'Shop details');
    account.failWith = const ApiError('validation_failed', fields: {'billLine': 'Too long'});
    await tapText(tester, 'Save');
    expect(find.text('Check this'), findsOneWidget);
  });

  testWidgets('the form fits a 360 px phone in Telugu', (tester) async {
    await pumpApp(tester, size: phone, saved: {'settings.locale': 'te'}, location: '/app/settings');
    await tapText(tester, 'దుకాణం వివరాలు');
    await tapText(tester, 'ఉంది, నేను GST వసూలు చేస్తాను');
    await tester.drag(find.byType(SingleChildScrollView).last, const Offset(0, -2000));
    await tester.pumpAndSettle();
    expect(find.text('సేవ్ చేయండి'), findsOneWidget);
  });
}
