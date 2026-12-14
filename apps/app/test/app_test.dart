import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_app/app.dart';
import 'package:invoicepal_app/core/files.dart';
import 'package:invoicepal_app/core/push.dart';
import 'package:invoicepal_app/core/session.dart';
import 'package:invoicepal_app/core/settings.dart';
import 'package:invoicepal_app/features/capture/devices.dart';
import 'package:invoicepal_app/features/reminders/reminders_screen.dart';
import 'package:invoicepal_app/ui/theme.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'fakes.dart';

Future<SharedPreferences> pumpApp(
  WidgetTester tester, {
  required Size size,
  String location = '/app',
  Map<String, Object> saved = const {},
  FakeAuth? auth,
  FakeAccountApi? api,
  FakeMasterApi? masters,
  FakeInvoiceApi? invoices,
  FakePaymentApi? payments,
  FakeReminderApi? reminders,
  FakePush? push,
  FakeExpenseApi? expenses,
  FakeReportApi? reports,
  Future<void> Function(Uint8List, String, String)? saveFile,
  Future<void> Function(Uint8List, String, String)? sharePdf,
  DateTime? now,
  Future<bool> Function(Uri)? openLink,
  FakeCaptureApi? captures,
  FakeAgentRunsApi? agentRuns,
  VoiceRecorder Function()? recorder,
  Future<PickedPhoto?> Function({required bool camera})? photos,
}) async {
  final masterFake = masters ?? FakeMasterApi();
  final invoiceFake = invoices ?? FakeInvoiceApi(masters: masterFake);
  loadGoogleFonts = false;
  SharedPreferences.setMockInitialValues(saved);
  final prefs = await SharedPreferences.getInstance();
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ProviderScope(
    overrides: [
      sharedPreferencesProvider.overrideWithValue(prefs),
      // Signed in with a business set up, unless a test passes its own fakes.
      authServiceProvider.overrideWithValue(auth ?? FakeAuth(signedIn: FakeAuth.owner)),
      accountApiProvider.overrideWithValue(api ?? FakeAccountApi()),
      masterApiProvider.overrideWithValue(masterFake),
      invoiceApiProvider.overrideWithValue(invoiceFake),
      paymentApiProvider.overrideWithValue(payments ?? FakePaymentApi(bills: invoiceFake, masters: masterFake)),
      reminderApiProvider.overrideWithValue(reminders ?? FakeReminderApi()),
      pushServiceProvider.overrideWithValue(push),
      expenseApiProvider.overrideWithValue(expenses ?? FakeExpenseApi()),
      reportApiProvider.overrideWithValue(reports ?? FakeReportApi()),
      saveFileProvider.overrideWithValue(saveFile ?? (_, _, _) async {}),
      // Null, as on the web, unless a test passes the phone's share sheet.
      sharePdfProvider.overrideWithValue(sharePdf),
      // 11 am in India, so reminders can be sent.
      nowProvider.overrideWithValue(() => now ?? DateTime.utc(2026, 12, 18, 5, 30)),
      openLinkProvider.overrideWithValue(openLink ?? (_) async => true),
      captureApiProvider.overrideWithValue(captures ?? FakeCaptureApi()),
      agentRunsApiProvider.overrideWithValue(agentRuns ?? FakeAgentRunsApi()),
      voiceRecorderProvider.overrideWithValue(recorder ?? FakeRecorder.new),
      photoPickerProvider.overrideWithValue(photos ?? ({required bool camera}) async => null),
    ],
    child: InvoicePalApp(initialLocation: location),
  ));
  await tester.pumpAndSettle();
  return prefs;
}

void main() {
  group('responsive shell', () {
    testWidgets('phone (360 px): bottom bar with raised New bill, no sidebar', (tester) async {
      await pumpApp(tester, size: const Size(360, 780), saved: {'settings.locale': 'en'});
      expect(find.text('Home'), findsOneWidget);
      expect(find.text('More'), findsOneWidget);
      expect(find.bySemanticsLabel('New bill'), findsOneWidget);
      expect(find.text('Reports'), findsNothing);
    });

    testWidgets('tablet (768 px): icon sidebar, labels as tooltips', (tester) async {
      await pumpApp(tester, size: const Size(800, 1024), saved: {'settings.locale': 'en'});
      expect(find.byTooltip('Reports'), findsOneWidget);
      expect(find.text('Home'), findsNothing);
    });

    testWidgets('desktop (1280 px): full sidebar with labels and New bill', (tester) async {
      await pumpApp(tester, size: const Size(1280, 900), saved: {'settings.locale': 'en'});
      expect(find.text('Reports'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'New bill'), findsOneWidget);
      expect(find.text('Search invoices, customers, items'), findsOneWidget);
    });
  });

  testWidgets('New bill opens the three ways to make a bill', (tester) async {
    await pumpApp(tester, size: const Size(1280, 900), saved: {'settings.locale': 'en'});
    await tester.tap(find.widgetWithText(FilledButton, 'New bill'));
    await tester.pumpAndSettle();
    expect(find.text('How do you want to make this bill?'), findsOneWidget);
    expect(find.text('Speak a bill'), findsWidgets);
    expect(find.text('Snap a bill'), findsWidgets);
    expect(find.text('Type a bill'), findsWidgets);
  });

  testWidgets('switching to Hindi and Telugu translates the app and is saved', (tester) async {
    final prefs = await pumpApp(tester, size: const Size(1280, 900), location: '/app/settings', saved: {'settings.locale': 'en'});
    await tester.ensureVisible(find.text('हिन्दी').last);
    await tester.tap(find.text('हिन्दी').last);
    await tester.pumpAndSettle();
    expect(find.text('डैशबोर्ड'), findsOneWidget);
    expect(prefs.getString('settings.locale'), 'hi');

    await tester.tap(find.text('తెలుగు').last);
    await tester.pumpAndSettle();
    expect(find.text('డాష్‌బోర్డ్'), findsOneWidget);
    expect(prefs.getString('settings.locale'), 'te');
  });

  testWidgets('theme toggle switches to dark and is saved', (tester) async {
    final prefs = await pumpApp(tester, size: const Size(1280, 900), saved: {'settings.locale': 'en', 'settings.themeMode': 'light'});
    await tester.tap(find.byTooltip('Switch light or dark theme'));
    await tester.pumpAndSettle();
    expect(prefs.getString('settings.themeMode'), 'dark');
    final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
    expect(Theme.of(tester.element(find.byWidget(scaffold))).brightness, Brightness.dark);
  });

  testWidgets('unknown route shows the friendly 404', (tester) async {
    await pumpApp(tester, size: const Size(1280, 900), location: '/nowhere', saved: {'settings.locale': 'en'});
    expect(find.text('Page not found'), findsOneWidget);
    await tester.tap(find.text('Back to dashboard'));
    await tester.pumpAndSettle();
    expect(find.text('No invoices yet'), findsOneWidget);
  });

  testWidgets('every translation file has every key', (tester) async {
    // gen-l10n fails the build on missing keys; this guards against empty values too.
    for (final code in ['en', 'hi', 'te']) {
      await pumpApp(tester, size: const Size(1280, 900), saved: {'settings.locale': code});
      final emptyLabels = find.byWidgetPredicate((w) => w is Text && (w.data?.trim().isEmpty ?? false));
      expect(emptyLabels, findsNothing, reason: 'empty label in $code');
    }
  });
}
