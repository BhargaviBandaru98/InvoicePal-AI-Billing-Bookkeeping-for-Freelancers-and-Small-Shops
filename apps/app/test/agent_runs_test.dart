// The staff-only Agent runs page (D10, D23): who sees it, the list and its filters, and one run step by step.
import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import 'app_test.dart' show pumpApp;
import 'fakes.dart';

const _path = '/app/settings/agent-runs';
const _phone = Size(360, 780);

// Newest first, as the API sends them.
List<AgentRun> _runs() => [
  testRun(3, step: 'readWithAi', model: 'gemini:m', durationMs: 12000, tokens: 700, output: '{\n  "sure": true\n}'),
  testRun(2, step: 'readWithAi', model: 'groq:m', error: 'groq: rate limited'),
  testRun(1, business: null, output: '{\n  "sure": false\n}'),
];

void main() {
  Future<void> pump(
    WidgetTester tester, {
    String location = _path,
    bool staff = true,
    FakeAgentRunsApi? api,
    String locale = 'en',
    Size size = _phone,
  }) => pumpApp(
    tester,
    size: size,
    location: location,
    saved: {'settings.locale': locale},
    api: FakeAccountApi(staff: staff),
    agentRuns: api ?? FakeAgentRunsApi(_runs()),
  );

  testWidgets('a shop owner has no link to it and cannot open it by address', (tester) async {
    await pump(tester, location: '/app/settings', staff: false);
    expect(find.text('Agent runs'), findsNothing);
    for (final path in [_path, '$_path/run1']) {
      final api = FakeAgentRunsApi(_runs());
      await tester.pumpWidget(const SizedBox());
      await pump(tester, location: path, staff: false, api: api);
      expect(find.textContaining('extractor'), findsNothing);
      expect(api.calls, isEmpty);
    }
  });

  testWidgets('staff open it from Settings and see each try with its time, model or error', (tester) async {
    await pump(tester, location: '/app/settings');
    await tester.ensureVisible(find.text('Agent runs'));
    await tester.tap(find.text('Agent runs'));
    await tester.pumpAndSettle();
    expect(find.text('Lakshmi Kirana · extractor · readWithAi'), findsNWidgets(2));
    expect(find.text('Deleted business · extractor · extract'), findsOneWidget);
    expect(find.textContaining('12.0 s · gemini:m'), findsOneWidget);
    expect(find.textContaining('4 ms · groq: rate limited'), findsOneWidget);
    expect(find.textContaining('No AI model'), findsOneWidget);
    expect(find.text('New bill'), findsNothing); // a read-only list: no Add button
  });

  testWidgets('filters by failed, slow and business name', (tester) async {
    final api = FakeAgentRunsApi(_runs());
    await pump(tester, api: api);
    await tester.tap(find.text('Failed').first);
    await tester.pumpAndSettle();
    expect(find.textContaining('extractor'), findsOneWidget);
    await tester.tap(find.text('Slow (10 s or more)'));
    await tester.pumpAndSettle();
    expect(find.textContaining('gemini:m'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'ravi');
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    expect(api.calls.map((c) => (c.$1, c.$2)), [
      (AgentRunFilter.all, null),
      (AgentRunFilter.failed, null),
      (AgentRunFilter.slow, null),
      (AgentRunFilter.slow, 'ravi'),
    ]);
  });

  testWidgets('a run opens step by step, oldest first, with what was read and each output', (tester) async {
    await pump(tester, size: const Size(1280, 1400));
    await tester.tap(find.textContaining('groq: rate limited'));
    await tester.pumpAndSettle();
    expect(find.text('Ravi ko 2 kilo chawal 60'), findsOneWidget);
    expect(find.textContaining('Ready'), findsOneWidget);
    final first = tester.getTopLeft(find.text('extractor 3 · extract')).dy;
    final steps = find.text('extractor 3 · readWithAi');
    expect(steps, findsNWidgets(2));
    expect(first, lessThan(tester.getTopLeft(steps.first).dy));
    expect(find.text('groq: rate limited'), findsOneWidget);
    expect(find.textContaining('Prompt extract-3 · 700 tokens'), findsOneWidget);
    expect(find.text('{\n  "sure": true\n}'), findsOneWidget);
  });

  testWidgets('says when it cannot load, and tries again', (tester) async {
    final api = FakeAgentRunsApi(_runs())..down = true;
    await pump(tester, location: '$_path/run1', api: api);
    expect(find.text('Try again'), findsOneWidget);
    api.down = false;
    await tester.tap(find.text('Try again'));
    await tester.pumpAndSettle();
    expect(find.text('Ravi ko 2 kilo chawal 60'), findsOneWidget);
  });

  testWidgets('is in Hindi and Telugu, and fits a phone', (tester) async {
    for (final (locale, title) in [('hi', 'एजेंट के काम'), ('te', 'ఏజెంట్ పనులు')]) {
      await tester.pumpWidget(const SizedBox());
      await pump(tester, locale: locale);
      expect(find.text(title), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      await pump(tester, locale: locale, location: '$_path/run1');
      expect(tester.takeException(), isNull);
    }
  });
}
