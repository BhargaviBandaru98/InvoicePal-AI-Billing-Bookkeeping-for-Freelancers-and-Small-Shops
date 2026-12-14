import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:record/record.dart';

import 'wav.dart';

/// The microphone, behind an interface so widget tests can fake it.
abstract class VoiceRecorder {
  /// False when the owner did not allow the microphone or there is none.
  Future<bool> start();

  /// The note as a WAV file, or null if nothing was recorded.
  Future<Uint8List?> stop();
  Future<void> cancel();
  Future<void> dispose();
}

/// Records 16 kHz mono 16-bit sound, enough for speech, and wraps it as WAV.
class MicRecorder implements VoiceRecorder {
  final _recorder = AudioRecorder();
  final _chunks = <Uint8List>[];
  StreamSubscription<Uint8List>? _listening;
  Completer<void>? _ended;
  int _sampleRate = 16000;
  int _channels = 1;

  @override
  Future<bool> start() async {
    if (!await _recorder.hasPermission()) return false;
    _chunks.clear();
    // The platform may change the format to what the device can do; the WAV header must say what was recorded.
    await _recorder.setOnConfigChanged((config) {
      _sampleRate = config.sampleRate;
      _channels = config.numChannels;
    });
    try {
      final stream = await _recorder.startStream(
        const RecordConfig(encoder: AudioEncoder.pcm16bits, sampleRate: 16000, numChannels: 1, noiseSuppress: true),
      );
      final ended = _ended = Completer<void>();
      _listening = stream.listen(_chunks.add, onDone: ended.complete, onError: (_) => ended.complete());
      return true;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<Uint8List?> stop() async {
    await _recorder.stop();
    // Stopping closes the stream; its last chunks arrive before onDone.
    await _ended?.future.timeout(const Duration(seconds: 2), onTimeout: () {});
    await _listening?.cancel();
    _listening = null;
    if (_chunks.isEmpty) return null;
    return wavFromPcm16(_chunks, sampleRate: _sampleRate, channels: _channels);
  }

  @override
  Future<void> cancel() async {
    await _listening?.cancel();
    _listening = null;
    _chunks.clear();
    await _recorder.cancel();
  }

  @override
  Future<void> dispose() => _recorder.dispose();
}

final voiceRecorderProvider = Provider<VoiceRecorder Function()>((ref) => MicRecorder.new);

/// A photo the owner took or chose. [contentType] is null when it is not a JPG or PNG.
typedef PickedPhoto = ({Uint8List bytes, String? contentType});

/// The camera or the photo library; null when the owner closed it. Widget tests replace it.
final photoPickerProvider = Provider<Future<PickedPhoto?> Function({required bool camera})>(
  (ref) => ({required bool camera}) async {
    final file = await ImagePicker().pickImage(
      source: camera ? ImageSource.camera : ImageSource.gallery,
      // Shrunk on the phone: sharp enough to read a bill, and quick to send on mobile data (D29).
      maxWidth: 2000,
      maxHeight: 2000,
      imageQuality: 85,
    );
    if (file == null) return null;
    final name = file.name.toLowerCase();
    final type =
        file.mimeType ??
        (name.endsWith('.png')
            ? 'image/png'
            : name.endsWith('.jpg') || name.endsWith('.jpeg')
            ? 'image/jpeg'
            : null);
    return (
      bytes: await file.readAsBytes(),
      contentType: const {'image/jpeg', 'image/png'}.contains(type) ? type : null,
    );
  },
);
