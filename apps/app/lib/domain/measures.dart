import 'package:invoicepal_api/invoicepal_api.dart';

// A weight or volume as the owner types it: in grams or kilos, priced by either or for the whole line. The bill keeps
// one unit (the item's own), so stock and prices stay right. Whole numbers only, as in domain/numbers.dart.

/// What a typed price is for.
enum PriceFor { big, small, total }

const _small = {Unit.KGS: Unit.GMS, Unit.LTR: Unit.MLT};

/// The kilo and gram (or litre and millilitre) of [unit]; null for units that are only counted.
({Unit big, Unit small})? measureOf(Unit unit) {
  for (final MapEntry(key: big, value: small) in _small.entries) {
    if (unit == big || unit == small) return (big: big, small: small);
  }
  return null;
}

/// A quantity (thousandths) typed in [from], in [to]. Null when it has no whole thousandth there (half a gram in kilos).
int? quantityIn(int qty, Unit from, Unit to) {
  if (from == to) return qty;
  if (_small[from] == to) return qty * 1000;
  return qty % 1000 == 0 ? qty ~/ 1000 : null;
}

/// A typed price in paise, as paise for one [unit]. [qty] is the line's quantity in [unit], for a price of the line.
int priceIn(int paise, PriceFor typedFor, Unit unit, int qty) {
  final isBig = _small.containsKey(unit);
  return switch (typedFor) {
    PriceFor.big => isBig ? paise : (paise + 500) ~/ 1000,
    PriceFor.small => isBig ? paise * 1000 : paise,
    PriceFor.total => (paise * 2000 + qty) ~/ (2 * qty),
  };
}
