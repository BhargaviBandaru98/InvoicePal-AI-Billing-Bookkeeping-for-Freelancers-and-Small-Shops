/// GSTIN check, the same rule as services/api/src/domain/gst.ts, so the setup form can point at
/// a mistyped GSTIN before it is sent. The API checks again.
library;

const _chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
final _format = RegExp(r'^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');

/// The 15th character of a GSTIN, from the first 14 (base 36, weights 1 and 2 alternating).
String gstinCheckChar(String first14) {
  var sum = 0;
  for (var i = 0; i < 14; i++) {
    final value = _chars.indexOf(first14[i]);
    if (value < 0) throw ArgumentError('GSTIN contains an invalid character');
    final product = value * (i.isEven ? 1 : 2);
    sum += product ~/ 36 + product % 36;
  }
  return _chars[(36 - sum % 36) % 36];
}

enum GstinProblem { format, checksum, stateMismatch }

/// Null when valid.
GstinProblem? checkGstin(String gstin, {String? stateCode}) {
  if (!_format.hasMatch(gstin)) return GstinProblem.format;
  if (gstinCheckChar(gstin.substring(0, 14)) != gstin[14]) return GstinProblem.checksum;
  if (stateCode != null && !gstin.startsWith(stateCode)) return GstinProblem.stateMismatch;
  return null;
}
