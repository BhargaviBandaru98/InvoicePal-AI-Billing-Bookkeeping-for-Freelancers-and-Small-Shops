import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import 'package:invoicepal_app/core/api.dart' show ApiError;
import 'package:invoicepal_app/features/capture/capture_screen.dart' show CaptureScreen, pollEvery;
import 'package:invoicepal_app/features/capture/wav.dart';

import 'app_test.dart' show pumpApp;
import 'fakes.dart';
import 'invoices_test.dart' show regularShop;
import 'masters_test.dart' show desktop, en, phone;

typedef Shop = ({FakeMasterApi masters, FakeInvoiceApi invoices, FakeAccountApi account});

Future<void> openCapture(
  WidgetTester tester,
  String how, {
  Shop? shop,
  FakeCaptureApi? captures,
  FakeRecorder? recorder,
  Future<({Uint8List bytes, String? contentType})?> Function({required bool camera})? photos,
  Size size = desktop,
  Map<String, Object> saved = en,
}) async {
  final s = shop ?? regularShop();
  await pumpApp(
    tester,
    size: size,
    saved: saved,
    location: '/app/invoices/capture/$how',
    api: s.account,
    masters: s.masters,
    invoices: s.invoices,
    captures: captures,
    recorder: recorder == null ? null : () => recorder,
    photos: photos,
  );
}

/// The capture screen's own text box (the desktop top bar has a search box too).
final noteField = find.descendant(of: find.byType(CaptureScreen), matching: find.byType(TextField));

/// One poll: the timer fires, then its answer is shown.
Future<void> poll(WidgetTester tester) async {
  await tester.pump(pollEvery);
  await tester.pump();
}

/// Ravi buys rice (matched) and biscuits (not in the list, GST 0), as the Ledger agent drafts it.
Invoice ledgerDraft(Shop shop, String captureId) => shop.invoices.addCaptureDraft(
  captureId,
  InvoiceDraft(
    (b) => b
      ..customerId = 'c' * 24
      ..dueDate = '2026-12-19'
      ..notes = null
      ..lines.addAll([
        InvoiceLineInput(
          (x) => x
            ..itemId = 'a' * 24
            ..name = 'Rice'
            ..hsnSac = '1006'
            ..unit = Unit.KGS
            ..qty = 2000
            ..ratePaise = 6000
            ..rateIncludesTax = true
            ..gstRate = 500
            ..discount = null,
        ),
        InvoiceLineInput(
          (x) => x
            ..itemId = null
            ..name = 'biscuits'
            ..hsnSac = null
            ..unit = Unit.PAC
            ..qty = 2000
            ..ratePaise = 500
            ..rateIncludesTax = true
            ..gstRate = 0
            ..discount = null,
        ),
      ]),
  ),
);

void main() {
  test('a WAV header says 16-bit PCM at the rate recorded', () {
    final wav = wavFromPcm16([
      Uint8List.fromList([1, 2]),
      Uint8List.fromList([3, 4, 5, 6]),
    ], sampleRate: 16000);
    final h = ByteData.sublistView(wav);
    expect(String.fromCharCodes(wav.sublist(0, 4)), 'RIFF');
    expect(h.getUint32(4, Endian.little), 36 + 6);
    expect(String.fromCharCodes(wav.sublist(8, 16)), 'WAVEfmt ');
    expect(h.getUint16(20, Endian.little), 1);
    expect(h.getUint16(22, Endian.little), 1);
    expect(h.getUint32(24, Endian.little), 16000);
    expect(h.getUint32(28, Endian.little), 32000);
    expect(h.getUint16(34, Endian.little), 16);
    expect(String.fromCharCodes(wav.sublist(36, 40)), 'data');
    expect(h.getUint32(40, Endian.little), 6);
    expect(wav.sublist(44), [1, 2, 3, 4, 5, 6]);
  });

  testWidgets('a typed bill ticks through the steps and opens the draft with what to check', (tester) async {
    final shop = regularShop();
    final draft = ledgerDraft(shop, 'cap000000000000000000001');
    const said = 'Ravi ko 2 kg chawal 60, 2 packet biscuits 10';
    final captures = FakeCaptureApi()
      ..answers.addAll([
        testCapture(status: CaptureStatus.processing, step: CaptureStep.matching),
        testCapture(
          status: CaptureStatus.ready,
          text: said,
          items: ['chawal', 'biscuits'],
          invoiceId: draft.id,
          flags: [
            flag(CaptureFlagCodeEnum.customerMatchLow, said: 'Ravi'),
            flag(CaptureFlagCodeEnum.itemNotMatched, line: 1, said: 'biscuits'),
          ],
        ),
      ]);
    await openCapture(tester, 'text', shop: shop, captures: captures);
    expect(find.text('AI bills left today: 17 of 20'), findsOneWidget);

    await tester.enterText(noteField, said);
    await tester.pump();
    await tester.tap(find.text('Make the bill'));
    await tester.pump();
    expect(captures.created.single.toString(), allOf(contains('text'), contains('sale'), contains(said)));
    expect(find.text('Reading items and prices'), findsOneWidget);
    expect(find.text('Uploading'), findsNothing);

    await poll(tester);
    expect(find.text('Matching to your lists'), findsOneWidget);
    await poll(tester);
    await tester.pumpAndSettle();

    // The draft opened in place of the capture screen, with what to check highlighted.
    expect(find.text('Check before you issue'), findsOneWidget);
    expect(find.text('You wrote: $said'), findsOneWidget);
    expect(find.text('Check the customer. You said "Ravi".'), findsOneWidget);
    expect(find.text('"biscuits" is not in your items, so it has GST 0% and no HSN. Choose an item.'), findsOneWidget);

    // Choosing the item puts Rice on the line, keeps the quantity and the price said, and clears the flag.
    await tester.tap(find.widgetWithText(TextButton, 'Choose item'));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: find.byType(BottomSheet), matching: find.text('Rice')));
    await tester.pumpAndSettle();
    expect(find.textContaining('is not in your items'), findsNothing);
    expect(find.text('Rice'), findsNWidgets(2));
    expect(find.widgetWithText(TextFormField, '5'), findsOneWidget);

    // Choosing the customer clears the customer's flag; nothing is left to check.
    await tester.tap(find.text('Ravi'));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: find.byType(BottomSheet), matching: find.text('Ravi')));
    await tester.pumpAndSettle();
    expect(find.text('Check the customer. You said "Ravi".'), findsNothing);
    expect(find.text('Everything matched your lists. Check the bill and issue it.'), findsOneWidget);
  });

  testWidgets('a voice note is recorded, put in storage, and a failed reading leaves the form', (tester) async {
    final recorder = FakeRecorder();
    final captures = FakeCaptureApi()
      ..answers.add(
        testCapture(kind: CaptureKind.audio, status: CaptureStatus.failed, error: CaptureError.transcriptionFailed),
      );
    await openCapture(tester, 'voice', captures: captures, recorder: recorder);
    await tester.tap(find.text('Start recording'));
    await tester.pump();
    expect(recorder.recording, isTrue);
    expect(find.text('0:00 of 2:00'), findsOneWidget);
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('0:01 of 2:00'), findsOneWidget);

    await tester.tap(find.text('Stop and send'));
    await tester.pump();
    await tester.pump();
    expect(captures.uploads.single, (kind: UploadKind.audio, contentType: 'audio/wav', size: 1000));
    expect(captures.puts.single, hasLength(1000));
    expect(captures.created.single.kind, CaptureKind.audio);
    expect(captures.created.single.fileKey, 'captures/b1/audio/f1.wav');
    expect(captures.created.single.language, Language.en);
    expect(find.text('Listening to your note'), findsOneWidget);

    await poll(tester);
    expect(find.text('We could not hear a bill in the note. Try again, or type it.'), findsOneWidget);
    await tester.tap(find.text('Fill in the bill yourself'));
    await tester.pumpAndSettle();
    expect(find.text('Walk-in customer'), findsOneWidget);
  });

  testWidgets('a voice note stops itself at two minutes', (tester) async {
    final captures = FakeCaptureApi();
    await openCapture(tester, 'voice', captures: captures, recorder: FakeRecorder());
    await tester.tap(find.text('Start recording'));
    await tester.pump();
    for (var i = 0; i < 120; i++) {
      await tester.pump(const Duration(seconds: 1));
    }
    await tester.pump();
    expect(captures.created.single.kind, CaptureKind.audio);
  });

  testWidgets('without the microphone the owner is told to type', (tester) async {
    await openCapture(tester, 'voice', recorder: FakeRecorder(allowed: false));
    await tester.tap(find.text('Start recording'));
    await tester.pump();
    expect(find.text('Allow the microphone to record a note, or type the bill.'), findsOneWidget);
  });

  FakeCaptureApi aiOff() => FakeCaptureApi()
    ..usageNow = AiUsage(
      (b) => b
        ..enabled = false
        ..limit = 20
        ..used = 0
        ..left = 20,
    );

  testWidgets('with AI off a photo cannot be sent', (tester) async {
    await openCapture(tester, 'photo', captures: aiOff());
    expect(find.text('Take photo'), findsNothing);
    expect(find.text('AI reading is switched off. Type the bill or fill in the form.'), findsOneWidget);
    expect(find.text('Fill in the full form'), findsOneWidget);
  });

  testWidgets('with AI off a typed bill is still read by our own parser', (tester) async {
    await openCapture(tester, 'text', captures: aiOff());
    expect(find.text('Make the bill'), findsOneWidget);
    expect(find.textContaining('AI'), findsNothing);
  });

  testWidgets('a photo must be a JPG or PNG of at most 10 MB; a busy AI is shown', (tester) async {
    final picks = [
      (bytes: Uint8List(10), contentType: null),
      (bytes: Uint8List(10 * 1024 * 1024 + 1), contentType: 'image/jpeg'),
      (bytes: Uint8List(10), contentType: 'image/png'),
    ];
    final captures = FakeCaptureApi()
      ..answers.add(
        testCapture(
          kind: CaptureKind.image,
          status: CaptureStatus.processing,
          step: CaptureStep.extracting,
          aiBusyUntil: DateTime(2026, 12, 12, 15, 45),
        ),
      );
    await openCapture(tester, 'photo', captures: captures, photos: ({required bool camera}) async => picks.removeAt(0));
    await tester.tap(find.text('Choose photo'));
    await tester.pump();
    expect(find.text('Choose a JPG or PNG photo.'), findsOneWidget);
    await tester.tap(find.text('Take photo'));
    await tester.pump();
    expect(find.text('The file is over 10 MB.'), findsOneWidget);
    expect(captures.uploads, isEmpty);

    await tester.tap(find.text('Choose photo'));
    await tester.pump();
    await tester.pump();
    expect(captures.uploads.single.contentType, 'image/png');
    expect(captures.created.single.kind, CaptureKind.image);
    await poll(tester);
    expect(find.textContaining('AI is busy right now. We will try again at 3:45 PM.'), findsOneWidget);
    expect(find.text('Fill in the bill yourself'), findsOneWidget);
  });

  testWidgets('a failed send can be tried again with the same key; a long wait says so', (tester) async {
    final captures = FakeCaptureApi()..failCreate = const ApiError('network');
    await openCapture(tester, 'text', captures: captures, size: phone);
    await tester.enterText(noteField, '2 kg chawal');
    await tester.pump();
    await tester.tap(find.text('Make the bill'));
    await tester.pump();
    expect(find.text('Could not send. Check the internet and try again.'), findsOneWidget);
    await tester.tap(find.text('Try again'));
    await tester.pump();
    expect(captures.keys, hasLength(2));
    expect(captures.keys.toSet(), hasLength(1));
    expect(captures.created, hasLength(1));

    for (var i = 0; i < 59; i++) {
      await poll(tester);
    }
    expect(find.textContaining('taking longer than usual'), findsNothing);
    await poll(tester);
    expect(find.text('This is taking longer than usual. Keep waiting, or fill in the bill yourself.'), findsOneWidget);
  });

  testWidgets('360 px Telugu: the capture screen and its steps fit', (tester) async {
    await openCapture(tester, 'voice', size: phone, saved: {'settings.locale': 'te'}, recorder: FakeRecorder());
    expect(find.text('రికార్డింగ్ మొదలుపెట్టండి'), findsOneWidget);
    await tester.tap(find.text('రికార్డింగ్ మొదలుపెట్టండి'));
    await tester.pump();
    await tester.tap(find.text('ఆపి పంపండి'));
    await tester.pump();
    await tester.pump();
    expect(find.text('మీ నోట్ వింటున్నాం'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a reopened draft shows only the flags its saved lines leave open', (tester) async {
    final shop = regularShop();
    const id = 'cap000000000000000000009';
    final draft = ledgerDraft(shop, id); // line 0 has an item and a price, line 1 no item
    final captures = FakeCaptureApi()
      ..saved[id] = testCapture(
        id: id,
        status: CaptureStatus.ready,
        text: 'x',
        items: ['chawal', 'biscuits'],
        invoiceId: draft.id,
        flags: [
          flag(CaptureFlagCodeEnum.customerNotMatched, said: 'Ravee'),
          flag(CaptureFlagCodeEnum.itemNotMatched, line: 0, said: 'chawal'),
          flag(CaptureFlagCodeEnum.noRate, line: 0),
          flag(CaptureFlagCodeEnum.itemNotMatched, line: 1, said: 'biscuits'),
        ],
      );
    await pumpApp(
      tester,
      size: desktop,
      saved: en,
      location: '/app/invoices/${draft.id}',
      api: shop.account,
      masters: shop.masters,
      invoices: shop.invoices,
      captures: captures,
    );
    expect(find.textContaining('"biscuits" is not in your items'), findsOneWidget);
    expect(find.textContaining('"chawal" is not in your items'), findsNothing);
    expect(find.textContaining('Ravee'), findsNothing);
    expect(find.byIcon(Icons.error_outline), findsOneWidget);
  });

  testWidgets('a photo nothing could read ticks no step and leaves the form', (tester) async {
    final captures = FakeCaptureApi()..answers.add(testCapture(kind: CaptureKind.image, status: CaptureStatus.ready));
    await openCapture(
      tester,
      'photo',
      captures: captures,
      photos: ({required bool camera}) async => (bytes: Uint8List(10), contentType: 'image/jpeg'),
    );
    await tester.tap(find.text('Take photo'));
    await tester.pump();
    await tester.pump();
    await poll(tester);
    expect(find.text('We could not read this bill. Fill it in yourself.'), findsOneWidget);
    expect(find.byIcon(Icons.check_circle), findsNothing);
    expect(find.text('Fill in the bill yourself'), findsOneWidget);
  });
}
