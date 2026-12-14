/// Whole-number amounts, as the API stores them (decision D12): money in paise, quantities in
/// thousandths of the unit, GST rates in hundredths of a percent. Text is read digit by digit,
/// never through a double, so "60.10" is exactly 6010 paise.
library;

final _plain = RegExp(r'^([0-9]{1,13})(?:\.([0-9]*))?$');

/// "60.5" with 2 decimals → 6050. Null if it is not a plain number or has too many decimals.
int? parseFixed(String text, int decimals) {
  final match = _plain.firstMatch(text.trim().replaceAll(',', ''));
  if (match == null) return null;
  final fraction = match.group(2) ?? '';
  if (fraction.length > decimals) return null;
  var scale = 1;
  for (var i = 0; i < decimals; i++) {
    scale *= 10;
  }
  final whole = int.parse(match.group(1)!);
  return whole * scale + (decimals == 0 ? 0 : int.parse(fraction.padRight(decimals, '0')));
}

int? parseRupees(String text) => parseFixed(text, 2);
int? parseQuantity(String text) => parseFixed(text, 3);

/// "18" → 1800, "0.25" → 25.
int? parseGstRate(String text) => parseFixed(text, 2);

/// 6050 with 2 decimals → "60.50"; with [trim], trailing zeros go ("60.5", "18").
String formatFixed(int value, int decimals, {bool trim = false}) {
  final sign = value < 0 ? '-' : '';
  final digits = value.abs().toString().padLeft(decimals + 1, '0');
  final whole = digits.substring(0, digits.length - decimals);
  var fraction = digits.substring(digits.length - decimals);
  if (trim) fraction = fraction.replaceFirst(RegExp(r'0+$'), '');
  return fraction.isEmpty ? '$sign$whole' : '$sign$whole.$fraction';
}

/// Indian grouping: 1234567 → 12,34,567.
String _groupIndian(String whole) {
  if (whole.length <= 3) return whole;
  final last3 = whole.substring(whole.length - 3);
  var rest = whole.substring(0, whole.length - 3);
  final groups = <String>[];
  while (rest.length > 2) {
    groups.insert(0, rest.substring(rest.length - 2));
    rest = rest.substring(0, rest.length - 2);
  }
  if (rest.isNotEmpty) groups.insert(0, rest);
  return '${groups.join(',')},$last3';
}

/// 12345650 → "₹1,23,456.50".
String formatRupees(int paise) {
  final text = formatFixed(paise.abs(), 2);
  final dot = text.indexOf('.');
  return '${paise < 0 ? '-' : ''}₹${_groupIndian(text.substring(0, dot))}${text.substring(dot)}';
}

/// For an input field: 6050 → "60.50", 6000 → "60".
String rupeesInput(int paise) {
  final text = formatFixed(paise, 2);
  return text.endsWith('.00') ? text.substring(0, text.length - 3) : text;
}

/// 2500 → "2.5", -1000 → "-1".
String formatQuantity(int thousandths) => formatFixed(thousandths, 3, trim: true);

/// 1800 → "18%", 25 → "0.25%".
String formatGstRate(int hundredths) => '${formatFixed(hundredths, 2, trim: true)}%';
