/// The app's copy of the invoice maths in services/api/src/domain/invoice.ts, used for the totals
/// shown while a bill is typed (and offline in Phase 7). The API works everything out again and its
/// numbers are the ones saved. Both are tested on packages/contract/test-vectors/invoice-maths.json.
///
/// Money in paise, quantity in thousandths, rates in hundredths of a percent; no floats.
library;

/// The largest amount one line may come to before discount: ₹100 crore.
const lineMaxPaise = 10000000000;

enum DiscountKind { amount, percent }

typedef LineDiscount = ({DiscountKind kind, int value});

typedef LineInput = ({int qty, int ratePaise, bool rateIncludesTax, int gstRate, LineDiscount? discount});

typedef Supply = ({bool chargesGst, bool interState});

typedef LineAmounts = ({
  int grossPaise,
  int discountPaise,
  int taxablePaise,
  int cgstPaise,
  int sgstPaise,
  int igstPaise,
  int totalPaise,
});

typedef Totals = ({
  int taxablePaise,
  int cgstPaise,
  int sgstPaise,
  int igstPaise,
  int subtotalPaise,
  int roundOffPaise,
  int totalPaise,
});

class InvoiceMathsError implements Exception {
  const InvoiceMathsError(this.code);

  /// line_too_large or discount_too_large, as in the API.
  final String code;
  @override
  String toString() => code;
}

/// a / b rounded to the nearest whole number, halves up. a >= 0, b > 0.
BigInt _roundDiv(BigInt a, BigInt b) => (BigInt.two * a + b) ~/ (BigInt.two * b);

LineAmounts lineAmounts(LineInput line, Supply supply) {
  final gross = _roundDiv(BigInt.from(line.qty) * BigInt.from(line.ratePaise), BigInt.from(1000));
  if (gross > BigInt.from(lineMaxPaise)) throw const InvoiceMathsError('line_too_large');

  var discount = BigInt.zero;
  final d = line.discount;
  if (d != null) {
    discount = d.kind == DiscountKind.amount
        ? BigInt.from(d.value)
        : _roundDiv(gross * BigInt.from(d.value), BigInt.from(10000));
  }
  if (discount > gross) throw const InvoiceMathsError('discount_too_large');
  final net = gross - discount;

  final rate = BigInt.from(supply.chargesGst ? line.gstRate : 0);
  final taxable = supply.chargesGst && line.rateIncludesTax
      ? _roundDiv(net * BigInt.from(10000), BigInt.from(10000) + rate)
      : net;

  var cgst = BigInt.zero, sgst = BigInt.zero, igst = BigInt.zero;
  if (supply.interState) {
    igst = _roundDiv(taxable * rate, BigInt.from(10000));
  } else {
    cgst = _roundDiv(taxable * rate, BigInt.from(20000));
    sgst = cgst;
  }
  return (
    grossPaise: gross.toInt(),
    discountPaise: discount.toInt(),
    taxablePaise: taxable.toInt(),
    cgstPaise: cgst.toInt(),
    sgstPaise: sgst.toInt(),
    igstPaise: igst.toInt(),
    totalPaise: (taxable + cgst + sgst + igst).toInt(),
  );
}

Totals invoiceTotals(Iterable<LineAmounts> lines) {
  int sum(int Function(LineAmounts l) pick) => lines.fold(0, (s, l) => s + pick(l));
  final taxable = sum((l) => l.taxablePaise);
  final cgst = sum((l) => l.cgstPaise);
  final sgst = sum((l) => l.sgstPaise);
  final igst = sum((l) => l.igstPaise);
  final subtotal = taxable + cgst + sgst + igst;
  final total = ((subtotal + 50) ~/ 100) * 100;
  return (
    taxablePaise: taxable,
    cgstPaise: cgst,
    sgstPaise: sgst,
    igstPaise: igst,
    subtotalPaise: subtotal,
    roundOffPaise: total - subtotal,
    totalPaise: total,
  );
}
