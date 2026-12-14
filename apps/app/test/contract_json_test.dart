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
      ..reminderDefaults.daysFromDue.replace([-1, 0])
      ..ownerPhone = '9876543210'
      ..appLanguage = Language.en
      ..acceptTerms = true);

    final json = standardSerializers.serializeWith(BusinessSetup.serializer, setup) as Map<String, Object?>;

    expect(json['acceptTerms'], isA<bool>());
    expect(json['acceptTerms'], true);
    expect(json['stateCode'], '36');
    expect(json['gstType'], 'unregistered');
    expect(json['language'], 'te');
    expect(json['reminderDefaults'], {
      'enabled': true,
      'daysFromDue': [-1, 0],
    });
  });

  test('reminder changes send null for the shop\'s schedule (D25); the business goes whole, null where empty (D28)', () {
    final shop = InvoiceReminderChange((b) => b.own = null);
    expect(standardSerializers.serializeWith(InvoiceReminderChange.serializer, shop), {'own': null});

    final settings = BusinessUpdate(
      (b) => b
        ..name = 'Lakshmi Kirana'
        ..address.line1 = '12-3'
        ..address.city = 'Hyderabad'
        ..address.pincode = '500001'
        ..stateCode = StateCode.n36
        ..gstType = GstType.unregistered
        ..gstin = null
        ..billPhone = null
        ..billLine = null
        ..invoicePrefix = 'INV'
        ..language = Language.te
        ..reminderDefaults.enabled = false
        ..reminderDefaults.daysFromDue.replace([3])
        ..monthStartDay = 15
        ..keepBills = KeepBills.tenYears,
    );
    expect(standardSerializers.serializeWith(BusinessUpdate.serializer, settings), {
      'name': 'Lakshmi Kirana',
      'address': {'line1': '12-3', 'city': 'Hyderabad', 'pincode': '500001'},
      'stateCode': '36',
      'gstType': 'unregistered',
      'gstin': null,
      'billPhone': null,
      'billLine': null,
      'invoicePrefix': 'INV',
      'language': 'te',
      'reminderDefaults': {
        'enabled': false,
        'daysFromDue': [3],
      },
      'monthStartDay': 15,
      'keepBills': 'ten_years',
    });
  });

  test('an expense sends every field, null where it is empty (D27)', () {
    final expense = ExpenseFields(
      (b) => b
        ..date = '2026-12-18'
        ..vendor = null
        ..amountPaise = 105000
        ..gstPaise = 0
        ..category = ExpenseCategory.stockPurchase
        ..ownCategory = null
        ..mode = PaymentMode.upi
        ..note = null
        ..captureId = null,
    );
    expect(standardSerializers.serializeWith(ExpenseFields.serializer, expense), {
      'date': '2026-12-18',
      'vendor': null,
      'amountPaise': 105000,
      'gstPaise': 0,
      'category': 'stock_purchase',
      'ownCategory': null,
      'mode': 'upi',
      'note': null,
      'captureId': null,
    });
  });

  test('saving a customer or item sends null for a cleared field (why edits use PUT, D12)', () {
    final customer = CustomerUpdate((b) => b
      ..name = 'Ravi'
      ..whatsapp = null
      ..gstin = null
      ..stateCode = StateCode.n36
      ..address = null
      ..language = Language.te
      ..remindersOff = false
      ..archived = true);
    final json = standardSerializers.serializeWith(CustomerUpdate.serializer, customer) as Map<String, Object?>;
    for (final key in ['whatsapp', 'gstin', 'address']) {
      expect(json.containsKey(key), isTrue, reason: key);
      expect(json[key], isNull, reason: key);
    }
    expect(json['archived'], true);
    expect(json['remindersOff'], false);

    final item = ItemUpdate((b) => b
      ..name = 'Rice'
      ..hsnSac = null
      ..unit = Unit.KGS
      ..ratePaise = 6050
      ..rateIncludesTax = true
      ..gstRate = 500
      ..trackStock = false
      ..lowStockAt = null
      ..archived = false);
    final itemJson = standardSerializers.serializeWith(ItemUpdate.serializer, item) as Map<String, Object?>;
    expect(itemJson.containsKey('hsnSac') && itemJson['hsnSac'] == null, isTrue);
    expect(itemJson.containsKey('lowStockAt') && itemJson['lowStockAt'] == null, isTrue);
    expect(itemJson['aliases'], <String>[]);
    expect(itemJson['unit'], 'KGS');
    expect(itemJson.containsKey('stockQty'), isFalse);
  });
}
