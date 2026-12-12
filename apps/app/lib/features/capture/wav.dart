import 'dart:typed_data';

/// A WAV file from 16-bit little-endian PCM chunks, as the recorder streams them. Whisper reads WAV (D20), and a
/// two-minute note at 16 kHz mono is about 3.8 MB, under the 10 MB upload limit.
Uint8List wavFromPcm16(List<Uint8List> chunks, {required int sampleRate, int channels = 1}) {
  final dataLength = chunks.fold<int>(0, (n, c) => n + c.length);
  final out = Uint8List(44 + dataLength);
  final header = ByteData.sublistView(out, 0, 44);
  void ascii(int at, String text) {
    for (var i = 0; i < text.length; i++) {
      out[at + i] = text.codeUnitAt(i);
    }
  }

  ascii(0, 'RIFF');
  header.setUint32(4, 36 + dataLength, Endian.little);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  header.setUint32(16, 16, Endian.little); // size of the fmt chunk
  header.setUint16(20, 1, Endian.little); // PCM
  header.setUint16(22, channels, Endian.little);
  header.setUint32(24, sampleRate, Endian.little);
  header.setUint32(28, sampleRate * channels * 2, Endian.little); // bytes a second
  header.setUint16(32, channels * 2, Endian.little); // bytes a frame
  header.setUint16(34, 16, Endian.little); // bits a sample
  ascii(36, 'data');
  header.setUint32(40, dataLength, Endian.little);
  var at = 44;
  for (final chunk in chunks) {
    out.setAll(at, chunk);
    at += chunk.length;
  }
  return out;
}
