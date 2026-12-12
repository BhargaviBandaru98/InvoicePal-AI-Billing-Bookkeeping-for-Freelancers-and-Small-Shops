import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/core/api.dart';
import 'package:invoicepal_app/features/reports/reports_screen.dart' show reportPollEvery;
import 'package:material_ui/material_ui.dart';

import 'app_test.dart' show pumpApp;
import 'fakes.dart';
import 'masters_test.dart' show desktop, en, phone, tapText;

// Today in these tests is 18 December 2026.
const _page = '/app/reports';

typedef _Saved = ({String text, String name, String type});

void main() {
  /// Opens Reports; files saved by the page end up in the list returned.
  Future<List<_Saved>> open(WidgetTester tester, FakeReportApi api, {Size size = desktop, String locale = 'en'}) async {
    final saved = <_Saved>[];
    await pumpApp(
      tester,
      size: size,
      saved: {...en, 'settings.locale': locale},
      location: _page,
      reports: api,
      saveFile: (Uint8List bytes, name, type) async =>
          saved.add((text: String.fromCharCodes(bytes), name: name, type: type)),
    );
    return saved;
  }

  Future<void> poll(WidgetTester tester) async {
    await tester.pump(reportPollEvery);
    await tester.pump();
    await tester.pump();
  }

  testWidgets('a month shows sales, GST, expenses and profit; the arrows change the month (FR-7.1)', (tester) async {
    final api = FakeReportApi()..reports['2026-12'] = monthlyReport();
    await open(tester, api);
    expect(api.asked, [('2026-12', Language.en)]);
    expect(find.text('Sales before GST'), findsOneWidget);
    expect(find.text('₹1,000.00'), findsOneWidget);
    expect(find.text('Expenses before GST'), findsOneWidget);
    expect(find.text('₹600.00'), findsOneWidget); // profit
    expect(find.text('SGST/UTGST'), findsOneWidget);
    expect(find.text('₹68.00'), findsOneWidget); // all GST
    expect(find.text('Puja'), findsOneWidget);
    expect(find.text('A summary, not a GST return.'), findsOneWidget);
    expect(tester.widget<IconButton>(find.widgetWithIcon(IconButton, Icons.chevron_right)).onPressed, isNull);

    await tester.tap(find.byTooltip('Previous month'));
    await tester.pumpAndSettle();
    expect(api.asked.last.$1, '2026-11');
    expect(find.text('Nothing in this month'), findsOneWidget);
    expect(find.text('Save PDF'), findsNothing);
  });

  testWidgets('a shop that charges no GST sees no GST, and a loss is called a loss', (tester) async {
    final api = FakeReportApi()
      ..reports['2026-12'] = monthlyReport(gstIsCost: true, profitPaise: -5000, state: ExplanationState.off);
    await open(tester, api, size: phone);
    expect(find.text('Loss'), findsOneWidget);
    expect(find.text('₹50.00'), findsOneWidget);
    expect(find.text('CGST'), findsNothing);
    expect(find.text('Sales less everything you paid.'), findsOneWidget);
    // AI is off: no card that cannot work.
    expect(find.text('In simple words'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('the month is explained when asked, and the text appears by itself (FR-7.2)', (tester) async {
    final api = FakeReportApi()..reports['2026-12'] = monthlyReport();
    await open(tester, api);
    await tester.ensureVisible(find.text('Explain this month'));
    await tester.tap(find.text('Explain this month'));
    await tester.pump();
    await tester.pump();
    expect(find.text('Writing…'), findsOneWidget);
    await poll(tester);
    expect(find.text('Writing…'), findsOneWidget);
    api.reports['2026-12'] = monthlyReport(state: ExplanationState.ready, text: 'So far you sold ₹1,000.');
    await poll(tester);
    expect(find.text('So far you sold ₹1,000.'), findsOneWidget);
    expect(find.text('AI wrote the words. The figures are from your bills and expenses.'), findsOneWidget);
    expect(find.text('Explain this month'), findsNothing);
  });

  testWidgets('a text that failed can be asked for again; a used-up limit is said', (tester) async {
    final api = FakeReportApi()..reports['2026-12'] = monthlyReport(state: ExplanationState.failed);
    await open(tester, api);
    expect(find.text('It could not be written now. Try again later.'), findsOneWidget);
    api.failWith = const ApiError('rate_limited');
    await tapText(tester, 'Try again');
    expect(find.text("Today's AI limit is used up. Try again tomorrow."), findsOneWidget);
  });

  testWidgets('the CA gets a CSV at once and a PDF when it is made (FR-7.3)', (tester) async {
    final api = FakeReportApi()..reports['2026-12'] = monthlyReport();
    final saved = await open(tester, api);
    await tapText(tester, 'Save CSV (Excel)');
    expect(saved.single, (text: 'csv en', name: 'monthly-summary-2026-12.csv', type: 'text/csv'));

    api.pdfWaits = 1;
    await tester.ensureVisible(find.text('Save PDF'));
    await tester.tap(find.text('Save PDF'));
    await tester.pump();
    expect(find.text('Making the file…'), findsOneWidget);
    expect(saved, hasLength(1));
    await poll(tester);
    await tester.pumpAndSettle();
    expect(saved.last, (text: 'pdf en', name: 'monthly-summary-2026-12.pdf', type: 'application/pdf'));
    expect(find.text('Save PDF'), findsOneWidget);

    api.failWith = const ApiError('network');
    await tapText(tester, 'Save PDF');
    expect(find.text('The file could not be made. Try again in a minute.'), findsOneWidget);
  });

  testWidgets('top sellers: this week or month, by money or by quantity (FR-9.3)', (tester) async {
    final api = FakeReportApi()
      ..weekItems = [soldItem('Saffron', 200, 200000), soldItem('Rice', 9000, 9000)]
      ..monthItems = [soldItem('Oil', 1000, 500)];
    await open(tester, api);
    double top(String text) => tester.getTopLeft(find.text(text)).dy;
    expect(top('Saffron') < top('Rice'), isTrue);
    expect(find.text('₹2,000.00'), findsOneWidget);
    await tapText(tester, 'By quantity');
    expect(top('Rice') < top('Saffron'), isTrue);
    expect(find.text('9 kg'), findsOneWidget);
    await tapText(tester, 'This month');
    expect(find.text('Oil'), findsOneWidget);
    expect(find.text('Rice'), findsNothing);
  });

  testWidgets("the owner's month can start on another day (D34)", (tester) async {
    final api = FakeReportApi()..reports['2026-12'] = monthlyReport();
    await open(tester, api);
    expect(find.text('December 2026'), findsOneWidget);
    await tapText(tester, 'Month starts on day 1');
    expect(find.textContaining('keep day 1'), findsOneWidget);
    await tester.tap(find.byType(DropdownButtonFormField<int>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('5').last);
    await tester.pumpAndSettle();
    await tapText(tester, 'Save');
    // Today is the 18th, so this month began on 5 December.
    expect(find.text('05-12-2026 – 04-01-2027'), findsOneWidget);
    expect(find.text('Month starts on day 5'), findsOneWidget);
    expect(api.asked.map((a) => a.$1), ['2026-12', '2026-12']);

    await tapText(tester, 'Month starts on day 5');
    await tester.tap(find.byType(DropdownButtonFormField<int>));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('20'), 100, scrollable: find.byType(Scrollable).last);
    await tester.tap(find.text('20').last);
    await tester.pumpAndSettle();
    await tapText(tester, 'Save');
    // ... and one that starts on the 20th began in November.
    expect(find.text('20-11-2026 – 19-12-2026'), findsOneWidget);
    expect(api.asked.last.$1, '2026-11');
    expect(tester.widget<IconButton>(find.widgetWithIcon(IconButton, Icons.chevron_right)).onPressed, isNull);
  });

  testWidgets('a failed load can be tried again', (tester) async {
    final api = FakeReportApi()..failWith = const ApiError('network');
    await open(tester, api);
    expect(find.text("Couldn't load the list."), findsOneWidget);
    api.reports['2026-12'] = monthlyReport();
    await tapText(tester, 'Try again');
    expect(find.text('Sales before GST'), findsOneWidget);
  });

  for (final locale in ['hi', 'te']) {
    testWidgets('the whole page fits a 360 px phone in $locale, and asks for that language', (tester) async {
      final api = FakeReportApi()
        ..reports['2026-12'] = monthlyReport()
        ..weekItems = [soldItem('Rice', 9000, 9000)];
      await open(tester, api, size: phone, locale: locale);
      expect(api.asked.single.$2.name, locale);
      expect(tester.takeException(), isNull);
    });
  }
}
