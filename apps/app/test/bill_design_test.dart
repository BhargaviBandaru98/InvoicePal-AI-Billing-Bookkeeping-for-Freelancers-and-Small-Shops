import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';

import 'app_test.dart' show pumpApp;
import 'fakes.dart';
import 'masters_test.dart' show en, enter, phone, tapText;

// Settings → Bill design (D38).
void main() {
  testWidgets('chooses a look, sees the heading in the preview, and keeps everything else of the shop', (tester) async {
    final account = FakeAccountApi();
    await pumpApp(tester, size: phone, saved: en, location: '/app/settings', api: account);
    await tapText(tester, 'Bill design');
    expect(find.text('Lakshmi Kirana'), findsWidgets);
    await tapText(tester, 'Bill book');
    await tapText(tester, 'Maroon');
    await tapText(tester, 'Traditional');
    await enter(tester, 'Heading above the shop name (optional)', ' Rice and dal ');
    await tester.pump();
    expect(find.text('Rice and dal'), findsOneWidget);
    await tapText(tester, 'Save');
    final sent = account.lastUpdate!;
    expect(sent.billStyle!.layout, BillLayout.billBook);
    expect(sent.billStyle!.color, BillColor.maroon);
    expect(sent.billStyle!.font, BillFont.serif);
    expect(sent.billStyle!.heading, 'Rice and dal');
    expect(sent.name, 'Lakshmi Kirana');
    expect(sent.keepBills, KeepBills.eightYears);

    // Another settings form sends the saved look back unchanged.
    await tapText(tester, 'Shop details');
    await tapText(tester, 'Save');
    expect(account.lastUpdate!.billStyle!.layout, BillLayout.billBook);
  });

  testWidgets('the form fits a 360 px phone in Telugu', (tester) async {
    await pumpApp(tester, size: phone, saved: {'settings.locale': 'te'}, location: '/app/settings');
    await tapText(tester, 'బిల్లు డిజైన్');
    await tapText(tester, 'లెటర్‌హెడ్');
    expect(tester.takeException(), isNull);
  });
}
