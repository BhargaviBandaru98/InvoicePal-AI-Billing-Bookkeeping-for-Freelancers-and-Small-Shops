import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_app/domain/gst.dart';

void main() {
  test('matches the published GST portal example', () {
    expect(gstinCheckChar('27AAPFU0939F1Z'), 'V');
    expect(checkGstin('27AAPFU0939F1ZV'), isNull);
  });

  test('finds format, check digit and state problems', () {
    expect(checkGstin('27AAPFU0939F1Z'), GstinProblem.format);
    expect(checkGstin('27AAPFU0939F1ZA'), GstinProblem.checksum);
    expect(checkGstin('27AAPFU0939F1ZV', stateCode: '36'), GstinProblem.stateMismatch);
  });
}
