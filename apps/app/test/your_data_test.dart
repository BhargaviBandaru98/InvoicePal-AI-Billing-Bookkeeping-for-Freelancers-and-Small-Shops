import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/core/api.dart';
import 'package:material_ui/material_ui.dart';

import 'app_test.dart' show pumpApp;
import 'fakes.dart';
import 'masters_test.dart' show en, phone, tapText;

// Settings → Your data (D36).
void main() {
  testWidgets('how long bills are kept: a shorter time is asked again, and the rest of the shop stays', (tester) async {
    final account = FakeAccountApi();
    await pumpApp(tester, size: phone, saved: en, location: '/app/settings', api: account);
    await tapText(tester, '10 years');
    expect(account.lastUpdate!.keepBills, KeepBills.tenYears);
    expect(account.lastUpdate!.name, 'Lakshmi Kirana');
    expect(account.lastUpdate!.reminderDefaults.daysFromDue, [-1, 0, 3, 7]);

    account.lastUpdate = null;
    await tapText(tester, '8 years');
    expect(account.lastUpdate, isNull);
    await tapText(tester, 'Cancel');
    expect(account.lastUpdate, isNull);
    await tapText(tester, '8 years');
    await tapText(tester, 'Save');
    expect(account.lastUpdate!.keepBills, KeepBills.eightYears);
  });

  testWidgets('the owner types a number of years, never below 8', (tester) async {
    final account = FakeAccountApi();
    await pumpApp(tester, size: phone, saved: en, location: '/app/settings', api: account);
    await tapText(tester, 'Type the number of years');
    await tester.enterText(find.byType(TextField).last, '2');
    await tapText(tester, 'Save');
    expect(find.text('Enter a whole number from 8 to 50'), findsOneWidget);
    expect(account.lastUpdate, isNull);
    await tester.enterText(find.byType(TextField).last, '12');
    await tapText(tester, 'Save');
    expect((account.lastUpdate!.keepBills, account.lastUpdate!.keepBillsYears), (KeepBills.always, 12));
    expect(find.text('12 years'), findsOneWidget);
    // Back to a choice: shorter, so it is asked again, and the number goes.
    await tapText(tester, '8 years');
    await tapText(tester, 'Save');
    expect((account.lastUpdate!.keepBills, account.lastUpdate!.keepBillsYears), (KeepBills.eightYears, null));
  });

  testWidgets('downloads the ZIP file, and says why when it cannot', (tester) async {
    final account = FakeAccountApi();
    final saved = <(String, String)>[];
    await pumpApp(
      tester,
      size: phone,
      saved: en,
      location: '/app/settings',
      api: account,
      saveFile: (_, name, type) async => saved.add((name, type)),
    );
    await tapText(tester, 'Download my data');
    expect(saved.single.$1, matches(r'^invoicepal-\d{4}-\d\d-\d\d\.zip$'));
    expect(saved.single.$2, 'application/zip');
    account.failWith = const ApiError('rate_limited');
    await tapText(tester, 'Download my data');
    expect(find.text('Too many downloads. Try again in an hour.'), findsOneWidget);
    expect(saved, hasLength(1));
  });

  testWidgets('deleting the account is confirmed, shown on the dashboard too, and can be undone', (tester) async {
    final account = FakeAccountApi();
    await pumpApp(tester, size: phone, saved: en, location: '/app/settings', api: account);
    await tapText(tester, 'Delete my account');
    expect(find.textContaining('Download your data first'), findsOneWidget);
    await tapText(tester, 'Cancel');
    expect(account.deletionDate, isNull);

    await tapText(tester, 'Delete my account');
    await tester.tap(find.text('Delete my account').last);
    await tester.pumpAndSettle();
    expect(account.deletionDate, '2027-01-13');
    expect(find.text('Your account will be deleted on 13-01-2027'), findsOneWidget);
    expect(find.text('Delete my account'), findsNothing);

    await tapText(tester, 'Home');
    expect(find.text('Your account will be deleted on 13-01-2027'), findsOneWidget);
    await tapText(tester, 'Keep my account');
    expect(account.deletionDate, isNull);
    expect(find.text('Your account will be deleted on 13-01-2027'), findsNothing);
    expect(find.text('Your account will not be deleted'), findsOneWidget);
  });

  testWidgets('when it could not be asked for, nothing changes', (tester) async {
    final account = FakeAccountApi();
    await pumpApp(tester, size: phone, saved: en, location: '/app/settings', api: account);
    await tapText(tester, 'Delete my account');
    account.failWith = const ApiError('network');
    await tester.tap(find.text('Delete my account').last);
    await tester.pumpAndSettle();
    expect(find.text("Couldn't save. Check your connection and try again."), findsOneWidget);
    expect(find.text('Keep my account'), findsNothing);
  });

  for (final (code, button) in [('te', 'నా ఖాతా తొలగించండి'), ('hi', 'मेरा खाता हटाएँ')]) {
    testWidgets('it fits a 360 px phone ($code)', (tester) async {
      await pumpApp(tester, size: phone, saved: {'settings.locale': code}, location: '/app/settings');
      await tapText(tester, button);
      await tester.tap(find.text(button).last);
      await tester.pumpAndSettle();
      expect(find.text(button), findsNothing);
    });
  }
}
