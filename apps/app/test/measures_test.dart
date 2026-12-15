import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/domain/measures.dart';

void main() {
  test('knows the units that are weighed or measured', () {
    expect(measureOf(Unit.GMS), (big: Unit.KGS, small: Unit.GMS));
    expect(measureOf(Unit.LTR), (big: Unit.LTR, small: Unit.MLT));
    expect(measureOf(Unit.PCS), isNull);
    expect(measureOf(Unit.QTL), isNull);
  });

  test('changes a quantity exactly, or not at all', () {
    expect(quantityIn(200000, Unit.GMS, Unit.KGS), 200);
    expect(quantityIn(1500, Unit.KGS, Unit.GMS), 1500000);
    expect(quantityIn(2500, Unit.KGS, Unit.KGS), 2500);
    expect(quantityIn(500, Unit.GMS, Unit.KGS), isNull);
  });

  test('200 g of peanuts for ₹200 is ₹1,000 a kilo, however the price is typed', () {
    expect(priceIn(100000, PriceFor.big, Unit.KGS, 200), 100000);
    expect(priceIn(100, PriceFor.small, Unit.KGS, 200), 100000);
    expect(priceIn(20000, PriceFor.total, Unit.KGS, 200), 100000);
    // An item sold by the gram.
    expect(priceIn(100000, PriceFor.big, Unit.GMS, 200000), 100);
    expect(priceIn(20000, PriceFor.total, Unit.GMS, 200000), 100);
    // 300 g for ₹200.
    expect(priceIn(20000, PriceFor.total, Unit.KGS, 300), 66667);
  });
}
