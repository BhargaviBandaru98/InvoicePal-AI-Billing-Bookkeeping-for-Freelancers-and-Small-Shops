import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/api.dart';
import '../../core/session.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../expenses/expense_form.dart';
import '../invoices/invoice_common.dart' show chargesGst, currentBusiness, newIdempotencyKey;
import 'devices.dart';

/// How the owner gives the bill.
enum CaptureHow { voice, photo, text }

/// The longest voice note (FR-1.1).
const maxNote = Duration(minutes: 2);

/// Files above this are refused by the API (FR-1.1, D20).
const maxFileBytes = 10 * 1024 * 1024;

/// How often the app asks how the capture is going (requirements: about every 1.5 s).
const pollEvery = Duration(milliseconds: 1500);

/// After this with no answer and no "AI is busy", the owner is told it is taking long (a stuck job, D18).
const takingLongAfter = Duration(seconds: 90);

/// Screen ID `capture.new`: speak, snap or type a sale (F1). The API reads it and the Ledger agent drafts the bill
/// (D18 to D21); the steps tick as the capture moves, and the draft opens for review when it is ready.
/// Screen ID `expenses.capture`: snap a purchase bill (D30), or speak or type an expense (D31); what was read fills the
/// expense form on this page.
class CaptureScreen extends ConsumerStatefulWidget {
  const CaptureScreen({super.key, required this.how, this.intent = CaptureIntent.sale});
  final CaptureHow how;
  final CaptureIntent intent;

  @override
  ConsumerState<CaptureScreen> createState() => _CaptureScreenState();
}

class _CaptureScreenState extends ConsumerState<CaptureScreen> {
  final _text = TextEditingController();
  AiUsage? _usage;

  VoiceRecorder? _recorder;
  bool _recording = false;
  Duration _elapsed = Duration.zero;
  Timer? _clock;

  /// A message under the composer: a microphone or file problem, or a failed send.
  String? _problem;
  bool _sending = false;

  /// Sends the same note, photo or text again with the same key, after a failed send.
  Future<void> Function()? _retry;

  Capture? _capture;

  /// Polls since the capture was made; counted rather than timed, so tests can move time on.
  int _polls = 0;
  Timer? _poll;

  /// The expense form is open, with what was read, if anything.
  bool _form = false;

  bool get _expense => widget.intent == CaptureIntent.expense;

  CaptureApi get _api => ref.read(captureApiProvider);

  @override
  void initState() {
    super.initState();
    _loadUsage();
  }

  Future<void> _loadUsage() async {
    try {
      final usage = await _api.usage();
      if (mounted) setState(() => _usage = usage);
    } catch (_) {
      // Only a hint; the capture itself says when AI is not available.
    }
  }

  @override
  void dispose() {
    _clock?.cancel();
    _poll?.cancel();
    final recorder = _recorder;
    if (recorder != null) {
      if (_recording) unawaited(recorder.cancel());
      unawaited(recorder.dispose());
    }
    _text.dispose();
    super.dispose();
  }

  // Voice note: record up to two minutes, then send it as a WAV file.
  Future<void> _startRecording() async {
    final l = AppLocalizations.of(context);
    final recorder = _recorder ??= ref.read(voiceRecorderProvider)();
    setState(() => _problem = null);
    if (!await recorder.start()) {
      if (mounted) setState(() => _problem = l.micDenied);
      return;
    }
    if (!mounted) return;
    setState(() {
      _recording = true;
      _elapsed = Duration.zero;
    });
    _clock = Timer.periodic(const Duration(seconds: 1), (_) {
      setState(() => _elapsed += const Duration(seconds: 1));
      if (_elapsed >= maxNote) _stopAndSend();
    });
  }

  Future<void> _stopAndSend() async {
    _clock?.cancel();
    final l = AppLocalizations.of(context);
    setState(() => _recording = false);
    final bytes = await _recorder?.stop();
    if (!mounted) return;
    if (bytes == null || bytes.length <= 44) {
      setState(() => _problem = l.nothingRecorded);
      return;
    }
    await _sendFile(UploadKind.audio, 'audio/wav', bytes);
  }

  // Photo: a JPG or PNG of at most 10 MB.
  Future<void> _pickPhoto({required bool camera}) async {
    final l = AppLocalizations.of(context);
    setState(() => _problem = null);
    final PickedPhoto? photo;
    try {
      photo = await ref.read(photoPickerProvider)(camera: camera);
    } catch (_) {
      if (mounted) setState(() => _problem = l.sendFailed);
      return;
    }
    if (photo == null || !mounted) return;
    final type = photo.contentType;
    if (type == null) {
      setState(() => _problem = l.photoWrongType);
    } else if (photo.bytes.length > maxFileBytes) {
      setState(() => _problem = l.fileTooLarge);
    } else {
      await _sendFile(UploadKind.image, type, photo.bytes);
    }
  }

  Future<void> _sendText() async {
    final text = _text.text.trim();
    if (text.isEmpty) return;
    await _send(
      newIdempotencyKey(),
      () async => CaptureCreate(
        (b) => b
          ..kind = CaptureKind.text
          ..intent = widget.intent
          ..text = text,
      ),
    );
  }

  /// Puts the file straight into storage (D20), then makes the capture from it.
  Future<void> _sendFile(UploadKind kind, String contentType, Uint8List bytes) async {
    String? fileKey;
    final language = Language.valueOf(Localizations.localeOf(context).languageCode);
    await _send(newIdempotencyKey(), () async {
      // A retry after the upload worked makes the capture from the same file.
      if (fileKey == null) {
        final upload = await _api.upload(kind, contentType, bytes.length);
        await _api.putFile(upload, bytes);
        fileKey = upload.fileKey;
      }
      return CaptureCreate(
        (b) => b
          ..kind = kind == UploadKind.audio ? CaptureKind.audio : CaptureKind.image
          ..intent = widget.intent
          ..fileKey = fileKey
          // Helps when the speech model guesses the language of a voice note wrong (D20).
          ..language = kind == UploadKind.audio ? language : null,
      );
    });
  }

  Future<void> _send(String key, Future<CaptureCreate> Function() make) async {
    final l = AppLocalizations.of(context);
    Future<void> attempt() async {
      setState(() {
        _sending = true;
        _problem = null;
        _retry = null;
      });
      try {
        final capture = await _api.create(key, await make());
        if (!mounted) return;
        setState(() {
          _capture = capture;
          _polls = 0;
        });
        _poll = Timer.periodic(pollEvery, (_) {
          _polls++;
          _check();
        });
      } on ApiError catch (_) {
        if (mounted) {
          setState(() {
            _problem = l.sendFailed;
            _retry = attempt;
          });
        }
      } finally {
        if (mounted) setState(() => _sending = false);
      }
    }

    await attempt();
  }

  bool _checking = false;

  Future<void> _check() async {
    final id = _capture?.id;
    if (id == null || _checking) return;
    _checking = true;
    try {
      final capture = await _api.get(id);
      if (!mounted) return;
      setState(() => _capture = capture);
      if (capture.status == CaptureStatus.ready || capture.status == CaptureStatus.failed) _poll?.cancel();
      if (capture.status == CaptureStatus.ready && _expense) {
        setState(() => _form = true);
      } else if (capture.status == CaptureStatus.ready && capture.invoiceId != null) {
        // The draft replaces this screen, so Back goes to where the owner started.
        context.replace('/app/invoices/${capture.invoiceId}');
      }
    } catch (_) {
      // A missed answer is asked again at the next tick.
    } finally {
      _checking = false;
    }
  }

  void _startAgain() {
    _poll?.cancel();
    setState(() {
      _capture = null;
      _polls = 0;
      _problem = null;
      _retry = null;
    });
  }

  void _fillYourself() {
    if (!_expense) return context.replace('/app/invoices/new');
    // An uploaded photo is kept with the expense, read or not.
    _poll?.cancel();
    setState(() => _form = true);
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final phone = screenSizeOf(context) == ScreenSize.phone;
    final title = switch (widget.how) {
      CaptureHow.voice => _expense ? l.expenseVoiceTitle : l.captureVoiceTitle,
      CaptureHow.photo => l.capturePhotoTitle,
      CaptureHow.text => _expense ? l.expenseTextTitle : l.captureTextTitle,
    };
    final capture = _capture;
    return SingleChildScrollView(
      padding: EdgeInsets.all(phone ? Space.lg : Space.xxl - 4),
      child: Align(
        alignment: Alignment.topLeft,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 640),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Wrap(
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: Space.sm,
                children: [
                  IconButton(
                    onPressed: () => context.canPop() ? context.pop() : context.go(_expense ? '/app/expenses' : '/app/invoices'),
                    icon: const BackButtonIcon(),
                    tooltip: l.back,
                  ),
                  if (!_form) Text(title, style: phone ? t.headlineSmall : t.headlineMedium),
                ],
              ),
              const SizedBox(height: Space.lg),
              if (_form)
                ExpenseForm(capture: capture)
              else if (capture == null && !_sending)
                ..._composer(context)
              else
                _progress(context, capture),
            ],
          ),
        ),
      ),
    );
  }

  /// A typed bill is read by our own parser first, so it never needs AI; a note about an expense does (D31).
  bool get _needsAi => widget.how != CaptureHow.text || _expense;

  /// What AI allows today.
  String? _aiNote(AppLocalizations l) {
    final usage = _usage;
    if (usage == null) return null;
    if (_expense && (!usage.enabled || usage.left <= 0)) return l.expenseAiOff;
    if (!usage.enabled) return _needsAi ? l.aiOff : null;
    if (usage.left <= 0) return _needsAi ? l.aiUsedUp : null;
    return l.aiLeft('${usage.left}', '${usage.limit}');
  }

  List<Widget> _composer(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final usage = _usage;
    // Without the model it needs, only another way is offered (D20).
    final aiBlocked = _needsAi && usage != null && (!usage.enabled || usage.left <= 0);
    final note = _aiNote(l);
    return [
      switch (widget.how) {
        CaptureHow.voice => Text(_expense ? l.expenseVoiceHowTo : l.voiceHowTo, style: t.bodyLarge),
        CaptureHow.photo => Text(_expense ? l.expensePhotoHowTo : l.photoHowTo, style: t.bodyLarge),
        CaptureHow.text => Text(_expense ? l.expenseTextHowTo : l.textHowTo, style: t.bodyLarge),
      },
      const SizedBox(height: Space.lg),
      if (!aiBlocked)
        switch (widget.how) {
          CaptureHow.voice => _voice(context),
          CaptureHow.photo => Wrap(
            spacing: Space.md,
            runSpacing: Space.sm,
            children: [
              AccentButton(
                label: l.takePhoto,
                icon: Icons.photo_camera_outlined,
                onPressed: () => _pickPhoto(camera: true),
              ),
              OutlinedButton.icon(
                onPressed: () => _pickPhoto(camera: false),
                icon: const Icon(Icons.photo_library_outlined),
                label: Text(l.choosePhoto),
              ),
            ],
          ),
          CaptureHow.text => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextField(
                controller: _text,
                minLines: 2,
                maxLines: 5,
                maxLength: 1000,
                autofocus: true,
                decoration: InputDecoration(hintText: _expense ? l.expenseTextExample : l.textExample),
                onChanged: (_) => setState(() {}),
              ),
              const SizedBox(height: Space.sm),
              Align(
                alignment: Alignment.centerLeft,
                child: FilledButton(
                  onPressed: _text.text.trim().isEmpty ? null : _sendText,
                  child: Text(_expense ? l.readExpenseNote : l.makeTheBill),
                ),
              ),
            ],
          ),
        },
      if (_problem case final problem?) ...[
        const SizedBox(height: Space.md),
        Text(problem, style: t.bodyMedium?.copyWith(color: Theme.of(context).colorScheme.error)),
        if (_retry case final retry?)
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(onPressed: retry, child: Text(l.tryAgain)),
          ),
      ],
      if (note != null) ...[
        const SizedBox(height: Space.lg),
        Text(note, style: t.bodyMedium?.copyWith(color: AppColors.of(context).muted)),
      ],
      const SizedBox(height: Space.xl),
      Wrap(
        spacing: Space.md,
        runSpacing: Space.sm,
        children: [
          if (_expense && widget.how == CaptureHow.voice && !aiBlocked)
            OutlinedButton.icon(
              onPressed: _recording ? null : () => context.replace('/app/expenses/text'),
              icon: const Icon(Icons.keyboard_outlined),
              label: Text(l.typeInstead),
            ),
          OutlinedButton.icon(
            onPressed: _recording ? null : _fillYourself,
            icon: const Icon(Icons.edit_note_outlined),
            label: Text(l.fillFullForm),
          ),
        ],
      ),
    ];
  }

  Widget _voice(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    if (!_recording) {
      return Align(
        alignment: Alignment.centerLeft,
        child: AccentButton(label: l.startRecording, icon: Icons.mic_none, onPressed: _startRecording),
      );
    }
    final time = '${_elapsed.inMinutes}:${(_elapsed.inSeconds % 60).toString().padLeft(2, '0')}';
    return Wrap(
      crossAxisAlignment: WrapCrossAlignment.center,
      spacing: Space.lg,
      runSpacing: Space.sm,
      children: [
        Icon(Icons.fiber_manual_record, color: Theme.of(context).colorScheme.error),
        Text(l.recordingTime(time), style: t.titleMedium),
        FilledButton.icon(onPressed: _stopAndSend, icon: const Icon(Icons.stop), label: Text(l.stopAndSend)),
      ],
    );
  }

  Widget _progress(BuildContext context, Capture? capture) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final c = AppColors.of(context);
    final steps = <(String, int)>[
      if (widget.how != CaptureHow.text) (l.stepUploading, 0),
      if (widget.how == CaptureHow.voice) (l.stepListening, 1),
      if (_expense)
        (l.stepReadingExpense, 2)
      else ...[
        (l.stepReading, 2),
        (l.stepMatching, 3),
        (chargesGst(currentBusiness(ref)) ? l.stepGst : l.stepTotals, 4),
        (l.stepReady, 5),
      ],
    ];
    // Where the capture is, on the same scale as the steps above.
    final at = switch (capture) {
      null => 0,
      // Ended without a draft: nothing is ticked, the message says why.
      Capture(status: CaptureStatus.failed) || Capture(status: CaptureStatus.ready, invoiceId: null) => -1,
      Capture(status: CaptureStatus.ready) => 6,
      Capture(step: CaptureStep.transcribing) => 1,
      Capture(step: CaptureStep.matching) => 3,
      Capture(step: CaptureStep.checkingGst) => 4,
      Capture(step: CaptureStep.extracting) => 2,
      // Queued: the first step after the upload.
      _ => widget.how == CaptureHow.voice ? 1 : 2,
    };

    final ended = capture != null && (capture.status == CaptureStatus.ready || capture.status == CaptureStatus.failed);
    final message = switch (capture) {
      Capture(status: CaptureStatus.failed) when _expense => l.expenseNoteNotRead,
      Capture(status: CaptureStatus.failed, :final error) => switch (error) {
        CaptureError.transcriptionFailed => l.captureNotHeard,
        CaptureError.aiUnavailable => l.captureNoAi,
        _ => l.captureFailed,
      },
      Capture(status: CaptureStatus.ready, invoiceId: null) => l.captureNoReading,
      Capture(:final aiBusyUntil?) => l.aiBusy(TimeOfDay.fromDateTime(aiBusyUntil.toLocal()).format(context)),
      _ when pollEvery * _polls >= takingLongAfter => l.takingLong,
      _ => null,
    };

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AppCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final (label, step) in steps)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: Space.xs + 2),
                  child: Row(
                    children: [
                      SizedBox.square(
                        dimension: 22,
                        child: step < at || at == 6
                            ? Icon(Icons.check_circle, color: c.paid, size: 22)
                            : step == at && !ended
                            ? const Padding(
                                padding: EdgeInsets.all(3),
                                child: CircularProgressIndicator(strokeWidth: 2.5),
                              )
                            : Icon(Icons.radio_button_unchecked, color: c.muted, size: 22),
                      ),
                      const SizedBox(width: Space.md),
                      Expanded(
                        child: Text(
                          label,
                          style: t.bodyLarge?.copyWith(color: step <= at || at == 6 ? c.text : c.muted),
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
        if (capture?.transcript case final transcript?) ...[
          const SizedBox(height: Space.md),
          Text(l.youSaid(transcript), style: t.bodyMedium),
        ],
        if (message != null) ...[
          const SizedBox(height: Space.lg),
          Text(message, style: t.bodyLarge),
          const SizedBox(height: Space.md),
          Wrap(
            spacing: Space.md,
            runSpacing: Space.sm,
            children: [
              FilledButton(onPressed: _fillYourself, child: Text(l.fillYourself)),
              if (capture?.status == CaptureStatus.failed)
                OutlinedButton(onPressed: _startAgain, child: Text(l.tryAgain)),
            ],
          ),
        ],
      ],
    );
  }
}
