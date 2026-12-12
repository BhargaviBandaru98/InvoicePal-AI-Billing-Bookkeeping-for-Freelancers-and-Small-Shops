// Telling the owner that reminders are waiting (FR-4.2, D26): the switch in Settings, and when the device is saved.
import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/core/api.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app_test.dart' show pumpApp;
import 'fakes.dart';

const _phone = Size(360, 780);
const _en = <String, Object>{'settings.locale': 'en'};
const _on = <String, Object>{'settings.locale': 'te', 'settings.notifications': true};
const _label = 'Notify me on this device';

void main() {
  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder);
    await tester.pumpAndSettle();
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  bool switchedOn(WidgetTester tester) =>
      tester.widget<SwitchListTile>(find.widgetWithText(SwitchListTile, _label)).value;
  bool? saved(SharedPreferences prefs) => prefs.getBool('settings.notifications');

  testWidgets('turns on after a tap and off again', (tester) async {
    final push = FakePush();
    final reminders = FakeReminderApi();
    final prefs = await pumpApp(
      tester,
      size: _phone,
      saved: _en,
      location: '/app/settings',
      push: push,
      reminders: reminders,
    );
    expect(push.turnOns, 0); // Opening the app never asks.
    expect(switchedOn(tester), isFalse);

    await tap(tester, find.text(_label));
    expect(reminders.devices, [('device-0123456789', Language.en)]);
    expect(switchedOn(tester), isTrue);
    expect(saved(prefs), isTrue);

    await tap(tester, find.text(_label));
    expect(push.turnOffs, 1);
    expect(switchedOn(tester), isFalse);
    expect(saved(prefs), isFalse);
  });

  testWidgets('stays off when the browser does not allow it, or the save fails', (tester) async {
    final push = FakePush(allow: false);
    final reminders = FakeReminderApi();
    final prefs = await pumpApp(
      tester,
      size: _phone,
      saved: _en,
      location: '/app/settings',
      push: push,
      reminders: reminders,
    );
    await tap(tester, find.text(_label));
    expect(find.textContaining('Notifications are not allowed'), findsOneWidget);
    expect(switchedOn(tester), isFalse);

    push.allow = true;
    reminders.failWith = const ApiError('network');
    await tap(tester, find.text(_label));
    expect(switchedOn(tester), isFalse);
    expect(saved(prefs), isNull);
    expect(reminders.devices, isEmpty);
  });

  testWidgets('is not shown where notifications cannot work', (tester) async {
    await pumpApp(tester, size: _phone, saved: _en, location: '/app/settings');
    expect(find.text('Payment reminders'), findsOneWidget);
    expect(find.text(_label), findsNothing);
  });

  testWidgets('saves the device again when the app opens and when its language changes', (tester) async {
    final reminders = FakeReminderApi();
    await pumpApp(tester, size: _phone, saved: _on, location: '/app/settings', push: FakePush(), reminders: reminders);
    expect(reminders.devices, [('device-0123456789', Language.te)]);
    await tap(tester, find.text('हिन्दी').last);
    expect(reminders.devices.last, ('device-0123456789', Language.hi));
  });

  testWidgets('asks nothing on opening when the permission was taken away', (tester) async {
    final push = FakePush(allow: false);
    await pumpApp(tester, size: _phone, saved: _on, push: push);
    expect(push.turnOns, 0);
  });

  testWidgets('signing out turns it off on this device', (tester) async {
    final push = FakePush();
    final auth = FakeAuth(signedIn: FakeAuth.owner);
    final prefs = await pumpApp(
      tester,
      size: _phone,
      saved: {..._on, 'settings.locale': 'en'},
      location: '/app/settings',
      push: push,
      auth: auth,
    );
    await tap(tester, find.text('Sign out'));
    expect(push.turnOffs, 1);
    expect(auth.signOuts, 1);
    expect(saved(prefs), isFalse);
  });
}
