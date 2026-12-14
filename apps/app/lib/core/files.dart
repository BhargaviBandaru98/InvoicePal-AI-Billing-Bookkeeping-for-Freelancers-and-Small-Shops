import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';

/// Opens the phone's share sheet (WhatsApp, Files, Gmail, ...) with a file made in memory.
Future<void> _share(Uint8List bytes, String name, String type, String? text) => SharePlus.instance.share(
  ShareParams(text: text, files: [XFile.fromData(bytes, mimeType: type)], fileNameOverrides: [name]),
);

/// Saves a file where the browser keeps downloads; a phone asks where it goes. Widget tests replace it.
final saveFileProvider = Provider<Future<void> Function(Uint8List bytes, String name, String type)>(
  (ref) => (bytes, name, type) =>
      kIsWeb ? XFile.fromData(bytes, name: name, mimeType: type).saveTo(name) : _share(bytes, name, type, null),
);

/// Sends a bill's PDF with its message. Null on the web, where WhatsApp takes only a link. Widget tests replace it.
final sharePdfProvider = Provider<Future<void> Function(Uint8List bytes, String name, String text)?>(
  (ref) => kIsWeb ? null : (bytes, name, text) => _share(bytes, name, 'application/pdf', text),
);
