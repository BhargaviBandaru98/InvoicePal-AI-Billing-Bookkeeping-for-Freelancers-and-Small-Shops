import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/core/api.dart';
import 'package:invoicepal_app/core/router.dart';
import 'package:invoicepal_app/core/session.dart';
import 'package:material_ui/material_ui.dart';

import 'app_test.dart' show pumpApp;
import 'fakes.dart';

const desktop = Size(1280, 900);
const phone = Size(360, 780);
const en = {'settings.locale': 'en'};

Future<void> enter(WidgetTester tester, String label, String text) async {
  await tester.enterText(find.widgetWithText(TextFormField, label), text);
}

Future<void> tapText(WidgetTester tester, String text) async {
  await tester.ensureVisible(find.text(text).last);
  await tester.tap(find.text(text).last);
  await tester.pumpAndSettle();
}

/// Fills step 1 (business) and moves to step 2.
Future<void> fillBusinessStep(WidgetTester tester) async {
  await enter(tester, 'Business name', 'Lakshmi Kirana');
  await enter(tester, 'Address', '12-3 Main Road');
  await enter(tester, 'City or town', 'Hyderabad');
  await enter(tester, 'PIN code', '500001');
  await tester.tap(find.text('State'));
  await tester.pumpAndSettle();
  // Telangana is far down the list of 37: scroll the open menu to it.
  await tester.scrollUntilVisible(find.text('Telangana'), 300, scrollable: find.byType(Scrollable).last);
  await tester.tap(find.text('Telangana').last);
  await tester.pumpAndSettle();
  await tapText(tester, 'Next');
}

void main() {
  group('sign-in gate', () {
    test('sends each session state to the right page and keeps deep links', () {
      final signedIn = SignedIn(sessionFor());
      final noBusiness = SignedIn(sessionFor(withBusiness: false));
      Uri u(String s) => Uri.parse(s);

      expect(sessionRedirect(const SessionLoading(), u('/app/invoices')), '/loading?from=%2Fapp%2Finvoices');
      expect(sessionRedirect(const SignedOut(), u('/loading?from=%2Fapp%2Finvoices')), '/login?from=%2Fapp%2Finvoices');
      expect(sessionRedirect(noBusiness, u('/login?from=%2Fapp%2Finvoices')), '/setup?from=%2Fapp%2Finvoices');
      expect(sessionRedirect(signedIn, u('/setup?from=%2Fapp%2Finvoices')), '/app/invoices');
      expect(sessionRedirect(signedIn, u('/app/settings')), isNull);
      expect(sessionRedirect(const SignedOut(), u('/login')), isNull);
    });

    test('never sends the user to another site after sign-in', () {
      final signedIn = SignedIn(sessionFor());
      for (final from in ['https://evil.example/app', '//evil.example/app', 'app', '/login']) {
        final uri = Uri(path: '/login', queryParameters: {'from': from});
        expect(sessionRedirect(signedIn, uri), '/app', reason: from);
      }
    });
  });

  testWidgets('signed out: the login page, then Google sign-in opens the app', (tester) async {
    await pumpApp(tester, size: phone, saved: en, auth: FakeAuth());
    expect(find.text('Continue with Google'), findsOneWidget);
    expect(find.text('Terms of use'), findsOneWidget);

    await tapText(tester, 'Continue with Google');
    expect(find.text('No invoices yet'), findsOneWidget);
  });

  testWidgets('login page is translated', (tester) async {
    await pumpApp(tester, size: phone, saved: {'settings.locale': 'te'}, auth: FakeAuth());
    expect(find.text('Googleతో కొనసాగండి'), findsOneWidget);
    await tapText(tester, 'हिन्दी');
    expect(find.text('Google से जारी रखें'), findsOneWidget);
  });

  testWidgets('API unreachable after Google sign-in: retry or sign out', (tester) async {
    final api = FakeAccountApi()..failWith = const ApiError('network');
    final auth = FakeAuth(signedIn: FakeAuth.owner);
    await pumpApp(tester, size: phone, saved: en, auth: auth, api: api);
    expect(find.text("Can't reach InvoicePal"), findsOneWidget);

    await tapText(tester, 'Try again');
    expect(find.text('No invoices yet'), findsOneWidget);
  });

  testWidgets('first sign-in: three-step setup, then the dashboard', (tester) async {
    final api = FakeAccountApi(hasBusiness: false);
    await pumpApp(tester, size: phone, saved: en, api: api);
    expect(find.text('Set up your business'), findsOneWidget);
    expect(find.textContaining('Step 1 of 3'), findsOneWidget);

    // Step 1 checks its fields before moving on.
    await tapText(tester, 'Next');
    expect(find.text('Fill this in'), findsWidgets);
    expect(find.text('Choose your state'), findsOneWidget);
    await fillBusinessStep(tester);

    // Step 2: GSTIN is checked on the device, including its state.
    expect(find.textContaining('Step 2 of 3'), findsOneWidget);
    // Nothing is chosen for the owner: the answer decides what every bill looks like (D28).
    await tapText(tester, 'Next');
    expect(find.text('Fill this in'), findsOneWidget);
    await tapText(tester, 'Yes, I charge GST');
    await enter(tester, 'GSTIN', '27AAPFU0939F1ZV');
    await tapText(tester, 'Next');
    expect(find.text('This GSTIN belongs to another state'), findsOneWidget);
    await enter(tester, 'GSTIN', '36AAPFU0939F1ZA');
    await tapText(tester, 'Next');
    expect(find.text('Check this GSTIN; one character looks wrong'), findsOneWidget);
    await tapText(tester, 'No GST number');
    expect(find.widgetWithText(TextFormField, 'GSTIN'), findsNothing);
    await tapText(tester, 'Next');

    // Step 3: phone and consent are required.
    expect(find.textContaining('Step 3 of 3'), findsOneWidget);
    await tapText(tester, 'Start billing');
    expect(find.text('Enter a 10-digit mobile number'), findsOneWidget);
    expect(find.text('Please agree to continue'), findsOneWidget);
    await enter(tester, 'Your WhatsApp number', '9876543210');
    await tapText(tester, '10 years');
    await tapText(tester, 'I agree to the Terms of use and Privacy policy');
    await tapText(tester, 'Start billing');

    expect(find.text('No invoices yet'), findsOneWidget);
    final sent = api.lastSetup!;
    expect(sent.name, 'Lakshmi Kirana');
    expect(sent.stateCode, StateCode.n36);
    expect(sent.gstType, GstType.unregistered);
    expect(sent.gstin, isNull);
    expect(sent.invoicePrefix, 'INV');
    expect(sent.ownerPhone, '9876543210');
    expect(sent.billPhone, '9876543210');
    expect(sent.appLanguage, Language.en);
    expect(sent.keepBills, KeepBills.tenYears);
  });

  testWidgets('a field the API rejects is shown on its step', (tester) async {
    final api = FakeAccountApi(hasBusiness: false);
    await pumpApp(tester, size: desktop, saved: en, api: api);
    await fillBusinessStep(tester);
    await tapText(tester, 'No GST number');
    await tapText(tester, 'Next');
    await enter(tester, 'Your WhatsApp number', '9876543210');
    await tapText(tester, 'I agree to the Terms of use and Privacy policy');
    api.failWith = const ApiError('validation_failed', fields: {'address.pincode': 'PIN code must be 6 digits'});
    await tapText(tester, 'Start billing');

    expect(find.textContaining('Step 1 of 3'), findsOneWidget);
    expect(find.text('Check this'), findsOneWidget);
  });

  testWidgets('sign out from Settings returns to the login page', (tester) async {
    final auth = FakeAuth(signedIn: FakeAuth.owner);
    await pumpApp(tester, size: phone, location: '/app/settings', saved: en, auth: auth);
    expect(find.text('Signed in as lakshmi@example.com'), findsOneWidget);
    await tapText(tester, 'Sign out');
    expect(auth.signOuts, 1);
    expect(find.text('Continue with Google'), findsOneWidget);
  });

  testWidgets('a deep link opens after sign-in', (tester) async {
    await pumpApp(tester, size: desktop, location: '/app/settings', saved: en, auth: FakeAuth());
    await tapText(tester, 'Continue with Google');
    expect(find.text('Appearance'), findsOneWidget);
  });

  testWidgets('every setup step fits a 360 px phone in Telugu', (tester) async {
    // Any overflow is reported as a test failure, so walking the steps is the check.
    await pumpApp(tester, size: phone, saved: {'settings.locale': 'te'}, api: FakeAccountApi(hasBusiness: false));
    expect(find.text('మీ వ్యాపారాన్ని సెటప్ చేయండి'), findsOneWidget);
    await enter(tester, 'వ్యాపారం పేరు', 'లక్ష్మి కిరాణా');
    await enter(tester, 'చిరునామా', '12-3');
    await enter(tester, 'నగరం లేదా పట్టణం', 'హైదరాబాద్');
    await enter(tester, 'పిన్ కోడ్', '500001');
    await tester.tap(find.text('రాష్ట్రం'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('తెలంగాణ'), 300, scrollable: find.byType(Scrollable).last);
    await tester.tap(find.text('తెలంగాణ').last);
    await tester.pumpAndSettle();
    await tapText(tester, 'తర్వాత');
    expect(find.textContaining('దశ 2 / 3'), findsOneWidget);
    await tapText(tester, 'ఉంది, కంపోజిషన్ స్కీమ్');
    await tapText(tester, 'GST నంబర్ లేదు');
    await tapText(tester, 'తర్వాత');
    expect(find.textContaining('దశ 3 / 3'), findsOneWidget);
    expect(find.text('బిల్లింగ్ మొదలుపెట్టండి'), findsOneWidget);
  });

}
