import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_app/domain/numbers.dart';

void main() {
  test('reads rupees into exact paise', () {
    expect(parseRupees('60'), 6000);
    expect(parseRupees('60.5'), 6050);
    expect(parseRupees('60.10'), 6010);
    expect(parseRupees(' 1,250.75 '), 125075);
    expect(parseRupees('0.07'), 7);
    expect(parseRupees('60.'), 6000);
    for (final bad in ['', '.5', '60.505', '-5', '6e2', '1.2.3', 'abc', '12345678901234']) {
      expect(parseRupees(bad), isNull, reason: bad);
    }
  });

  test('reads quantities in thousandths and GST rates in hundredths', () {
    expect(parseQuantity('2.5'), 2500);
    expect(parseQuantity('0.125'), 125);
    expect(parseQuantity('0.1255'), isNull);
    expect(parseGstRate('18'), 1800);
    expect(parseGstRate('0.25'), 25);
    expect(parseGstRate('1.5'), 150);
  });

  test('formats with Indian grouping', () {
    expect(formatRupees(0), '₹0.00');
    expect(formatRupees(7), '₹0.07');
    expect(formatRupees(6050), '₹60.50');
    expect(formatRupees(12345650), '₹1,23,456.50');
    expect(formatRupees(123456789012), '₹1,23,45,67,890.12');
    expect(formatRupees(-150), '-₹1.50');
  });

  test('formats for display and input', () {
    expect(rupeesInput(6000), '60');
    expect(rupeesInput(6050), '60.50');
    expect(formatQuantity(2500), '2.5');
    expect(formatQuantity(3000), '3');
    expect(formatQuantity(-1500), '-1.5');
    expect(formatQuantity(5), '0.005');
    expect(formatGstRate(1800), '18%');
    expect(formatGstRate(25), '0.25%');
    expect(formatGstRate(0), '0%');
  });
}
