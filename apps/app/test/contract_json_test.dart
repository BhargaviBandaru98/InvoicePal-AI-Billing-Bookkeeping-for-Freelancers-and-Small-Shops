import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_api/invoicepal_api.dart';

/// What the generated client actually sends must match the contract's JSON types.
/// (A `const: true` in the contract once made acceptTerms go out as the string "true".)
void main() {
  test('business setup JSON has the types the API expects', () {
    final setup = BusinessSetup((b) => b
      ..name = 'Lakshmi Kirana'
      ..address.line1 = '12-3 Main Road'
      ..address.city = 'Hyderabad'
      ..address.pincode = '500001'
      ..stateCode = StateCode.n36
      ..gstType = GstType.unregistered
      ..invoicePrefix = 'INV'
      ..language = Language.te
      ..reminderDefaults.enabled = true
      ..ownerPhone = '9876543210'
      ..appLanguage = Language.en
      ..acceptTerms = true);

    final json = standardSerializers.serializeWith(BusinessSetup.serializer, setup) as Map<String, Object?>;

    expect(json['acceptTerms'], isA<bool>());
    expect(json['acceptTerms'], true);
    expect(json['stateCode'], '36');
    expect(json['gstType'], 'unregistered');
    expect(json['language'], 'te');
    expect((json['reminderDefaults'] as Map)['enabled'], true);
  });
}
