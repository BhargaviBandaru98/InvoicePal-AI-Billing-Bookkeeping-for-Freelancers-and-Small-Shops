import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/core/api.dart';
import 'package:invoicepal_app/domain/reminders.dart';
import 'package:material_ui/material_ui.dart';

import 'app_test.dart' show pumpApp;
import 'fakes.dart';
import 'masters_test.dart' show desktop, en, phone, ravi, tapText;

const _list = '/app/invoices/reminders';
const _te = <String, Object>{'settings.locale': 'te'};

InvoiceReminder _reminder(int day, String date, ReminderStatus status, {DateTime? at}) => InvoiceReminder(
  (b) => b
    ..daysFromDue = day
    ..date = date
    ..status = status
    ..recordedAt = at,
);

InvoiceReminders _log({ReminderOff? off, ReminderSchedule? own, List<InvoiceReminder> reminders = const []}) =>
    InvoiceReminders(
      (b) => b
        ..offReason = off
        ..own = own?.toBuilder()
        ..reminders.replace(reminders),
    );

/// Opens the one issued bill of a shop, with [log] as its reminders.
Future<FakeReminderApi> _openBill(
  WidgetTester tester,
  InvoiceReminders log, {
  Size size = desktop,
  Map<String, Object> saved = en,
}) async {
  final masters = FakeMasterApi()..customers.add(ravi());
  final invoices = FakeInvoiceApi(masters: masters);
  final draft = await invoices.create(
    'k' * 32,
    InvoiceDraft(
      (b) => b
        ..customerId = 'c' * 24
        ..dueDate = '2026-12-18'
        ..notes = null
        ..lines.add(
          InvoiceLineInput(
            (x) => x
              ..itemId = null
              ..name = 'Rice'
              ..hsnSac = null
              ..unit = Unit.KGS
              ..qty = 1000
              ..ratePaise = 6000
              ..rateIncludesTax = false
              ..gstRate = 0
              ..discount = null,
          ),
        ),
    ),
  );
  await invoices.issue(draft.id);
  final api = FakeReminderApi(log: log);
  await pumpApp(
    tester,
    size: size,
    saved: saved,
    location: '/app/invoices/${draft.id}',
    masters: masters,
    invoices: invoices,
    reminders: api,
  );
  return api;
}

void main() {
  test('reminders go out from 9 am until 8 pm in India (FR-4.3)', () {
    expect(isReminderTime(DateTime.utc(2026, 12, 18, 3, 29)), isFalse);
    expect(isReminderTime(DateTime.utc(2026, 12, 18, 3, 30)), isTrue);
    expect(isReminderTime(DateTime.utc(2026, 12, 18, 14, 29)), isTrue);
    expect(isReminderTime(DateTime.utc(2026, 12, 18, 14, 30)), isFalse);
  });

  group('reminders to send (FR-4.2)', () {
    testWidgets('the dashboard counts them and opens the list; one tap opens WhatsApp and records it', (tester) async {
      final api = FakeReminderApi(
        waiting: [
          dueReminder(),
          dueReminder(invoiceId: 'bill2', daysFromDue: 3),
        ],
      );
      final opened = <Uri>[];
      await pumpApp(
        tester,
        size: desktop,
        saved: en,
        reminders: api,
        openLink: (url) async {
          opened.add(url);
          return true;
        },
      );
      await tapText(tester, 'Reminders to send: 2');
      expect(find.text('Ravi · ₹41.00'), findsNWidgets(2));
      expect(find.text('INV/2026-27/0001 · Due 18-12-2026'), findsNWidgets(2));

      await tester.tap(find.text('Send on WhatsApp').first);
      await tester.pumpAndSettle();
      expect(opened.single.toString(), 'https://wa.me/919123456789?text=Please%20pay');
      expect(api.recorded, [('bill1', 0, ReminderRecord.sent)]);
      expect(find.text('Marked as sent'), findsOneWidget);
      expect(find.text('Ravi · ₹41.00'), findsOneWidget);

      await tapText(tester, 'Skip');
      expect(api.recorded.last, ('bill2', 3, ReminderRecord.skipped));
      expect(opened, hasLength(1));
      expect(find.text('Nothing to send now'), findsOneWidget);
      await tester.tap(find.byTooltip('Back'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Reminders to send'), findsNothing);
    });

    testWidgets('outside 9 am to 8 pm Send is off, Skip still works', (tester) async {
      final api = FakeReminderApi(waiting: [dueReminder()]);
      await pumpApp(
        tester,
        size: desktop,
        saved: en,
        location: _list,
        reminders: api,
        now: DateTime.utc(2026, 12, 18, 15),
        openLink: (_) async => fail('WhatsApp must not open'),
      );
      expect(find.text('Reminders can be sent from 9 am to 8 pm.'), findsOneWidget);
      await tapText(tester, 'Send on WhatsApp');
      expect(api.recorded, isEmpty);
      await tapText(tester, 'Skip');
      expect(api.recorded.single.$3, ReminderRecord.skipped);
    });

    testWidgets('it is not marked as sent when WhatsApp did not open, and stays when saving fails', (tester) async {
      final api = FakeReminderApi(waiting: [dueReminder(hasWhatsapp: false)]);
      var opens = false;
      await pumpApp(tester, size: desktop, saved: en, location: _list, reminders: api, openLink: (_) async => opens);
      expect(find.textContaining('No WhatsApp number'), findsOneWidget);
      await tapText(tester, 'Send on WhatsApp');
      expect(find.textContaining('WhatsApp did not open'), findsOneWidget);
      expect(api.recorded, isEmpty);

      opens = true;
      api.failWith = const ApiError('network');
      await tapText(tester, 'Send on WhatsApp');
      expect(find.textContaining("Couldn't save"), findsOneWidget);
      expect(find.text('Ravi · ₹41.00'), findsOneWidget);
    });

    testWidgets('360 px Telugu: the list fits', (tester) async {
      final api = FakeReminderApi(waiting: [dueReminder(hasWhatsapp: false)]);
      await pumpApp(tester, size: phone, saved: _te, location: _list, reminders: api);
      expect(find.text('WhatsApp లో పంపండి'), findsOneWidget);
    });
  });

  group('reminders on a bill (FR-4.1, FR-4.5)', () {
    testWidgets('the log shows each one, and the bill can have its own days or none', (tester) async {
      final api = await _openBill(
        tester,
        _log(
          reminders: [
            _reminder(-1, '2026-12-17', ReminderStatus.sent, at: DateTime.utc(2026, 12, 17, 6)),
            _reminder(0, '2026-12-18', ReminderStatus.due),
            _reminder(3, '2026-12-21', ReminderStatus.scheduled),
          ],
        ),
      );
      expect(find.text('1 day before'), findsOneWidget);
      expect(find.text('17-12-2026'), findsOneWidget);
      expect(find.text('Sent'), findsOneWidget);
      expect(find.text('Send or skip'), findsOneWidget);
      expect(find.text('Planned'), findsOneWidget);

      await tapText(tester, 'Change');
      await tapText(tester, 'Other days');
      // Starts with the shop's days; all taken away cannot be saved.
      for (final day in ['1 day before', 'On the due date', '3 days after', '7 days after']) {
        await tapText(tester, day);
      }
      expect(find.text('Choose at least one day'), findsOneWidget);
      await tapText(tester, '15 days after');
      await tapText(tester, 'Save');
      expect(api.changes.single!.enabled, isTrue);
      expect(api.changes.single!.daysFromDue, [15]);

      // A day the owner types, not among those offered.
      await tapText(tester, 'Change');
      await tapText(tester, 'Days after');
      await tester.enterText(find.byType(TextField).last, '61');
      await tester.tap(find.text('Save').last);
      await tester.pumpAndSettle();
      expect(find.text('Enter a whole number from 1 to 60'), findsOneWidget);
      await tester.enterText(find.byType(TextField).last, '5');
      await tester.tap(find.text('Save').last);
      await tester.pumpAndSettle();
      expect(find.text('5 days after'), findsOneWidget);
      await tapText(tester, 'Save');
      expect(api.changes.last!.daysFromDue, [5, 15]);

      await tapText(tester, 'Change');
      await tapText(tester, 'No reminders');
      await tapText(tester, 'Save');
      expect(api.changes.last!.enabled, isFalse);

      await tapText(tester, 'Change');
      await tapText(tester, 'As in Settings');
      await tapText(tester, 'Save');
      expect(api.changes.last, isNull);
    });

    testWidgets('says why there are none; a paid bill without any shows nothing', (tester) async {
      await _openBill(tester, _log(off: ReminderOff.customerOff));
      expect(find.textContaining('This customer gets no reminders'), findsOneWidget);
      expect(find.text('Change'), findsNothing);
      await tester.pumpWidget(const SizedBox());

      await _openBill(tester, _log(off: ReminderOff.paid));
      expect(find.text('Payment reminders'), findsNothing);
    });

    testWidgets('360 px Telugu: the log and its dialog fit', (tester) async {
      await _openBill(
        tester,
        _log(reminders: [_reminder(0, '2026-12-18', ReminderStatus.due)]),
        size: phone,
        saved: _te,
      );
      expect(find.text('చెల్లింపు తేదీన'), findsOneWidget);
      await tapText(tester, 'మార్చండి');
      await tapText(tester, 'వేరే రోజులు');
      expect(find.text('30 రోజుల తర్వాత'), findsOneWidget);
    });
  });

  testWidgets("Settings changes the shop's days and keeps at least one (FR-4.1)", (tester) async {
    final account = FakeAccountApi();
    await pumpApp(tester, size: phone, saved: en, location: '/app/settings', api: account);
    await tapText(tester, '7 days after');
    expect(account.lastUpdate!.reminderDefaults.daysFromDue, [-1, 0, 3]);
    await tapText(tester, '1 day before');
    await tapText(tester, 'On the due date');
    expect(account.lastUpdate!.reminderDefaults.daysFromDue, [3]);
    await tapText(tester, '3 days after');
    expect(find.text('Choose at least one day'), findsOneWidget);
    expect(account.lastUpdate!.reminderDefaults.daysFromDue, [3]);

    await tapText(tester, 'Payment reminders');
    expect(account.lastUpdate!.reminderDefaults.enabled, isFalse);
    expect(account.lastUpdate!.reminderDefaults.daysFromDue, [3]);
    expect(find.text('3 days after'), findsNothing);
  });

  testWidgets('a customer can be opted out (FR-4.5)', (tester) async {
    final masters = FakeMasterApi();
    await pumpApp(tester, size: desktop, saved: en, location: '/app/customers', masters: masters);
    await tapText(tester, 'Add customer');
    await tester.enterText(find.widgetWithText(TextFormField, 'Customer name'), 'Sita');
    await tapText(tester, 'Payment reminders');
    await tapText(tester, 'Save');
    expect(masters.lastCustomerCreate?.remindersOff, isTrue);
  });
}
