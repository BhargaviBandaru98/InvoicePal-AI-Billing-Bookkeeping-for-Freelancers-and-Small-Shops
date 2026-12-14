import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:invoicepal_app/domain/invoice_maths.dart';

/// The same cases the API is tested on, so the totals shown while typing match what the API saves.
void main() {
  final vectors = jsonDecode(
    File('../../packages/contract/test-vectors/invoice-maths.json').readAsStringSync(),
  ) as Map<String, dynamic>;

  Supply supplyOf(Map<String, dynamic> s) => (chargesGst: s['chargesGst'] as bool, interState: s['interState'] as bool);
  LineInput lineOf(Map<String, dynamic> l) {
    final d = l['discount'] as Map<String, dynamic>?;
    return (
      qty: l['qty'] as int,
      ratePaise: l['ratePaise'] as int,
      rateIncludesTax: l['rateIncludesTax'] as bool,
      gstRate: l['gstRate'] as int,
      discount: d == null ? null : (kind: DiscountKind.values.byName(d['kind'] as String), value: d['value'] as int),
    );
  }

  LineAmounts amountsOf(Map<String, dynamic> e) => (
    grossPaise: e['grossPaise'] as int,
    discountPaise: e['discountPaise'] as int,
    taxablePaise: e['taxablePaise'] as int,
    cgstPaise: e['cgstPaise'] as int,
    sgstPaise: e['sgstPaise'] as int,
    igstPaise: e['igstPaise'] as int,
    totalPaise: e['totalPaise'] as int,
  );

  group('lines', () {
    for (final c in (vectors['lines'] as List).cast<Map<String, dynamic>>()) {
      test(c['note'], () {
        final got = lineAmounts(
          lineOf(c['line'] as Map<String, dynamic>),
          supplyOf(c['supply'] as Map<String, dynamic>),
        );
        expect(got, amountsOf(c['expect'] as Map<String, dynamic>));
      });
    }
    for (final c in (vectors['errors'] as List).cast<Map<String, dynamic>>()) {
      test('refuses: ${c['note']}', () {
        expect(
          () => lineAmounts(lineOf(c['line'] as Map<String, dynamic>), supplyOf(c['supply'] as Map<String, dynamic>)),
          throwsA(isA<InvoiceMathsError>().having((e) => e.code, 'code', c['code'])),
        );
      });
    }
  });

  group('totals', () {
    for (final c in (vectors['totals'] as List).cast<Map<String, dynamic>>()) {
      test(c['note'], () {
        final e = c['expect'] as Map<String, dynamic>;
        final got = invoiceTotals((c['lines'] as List).cast<Map<String, dynamic>>().map(amountsOf));
        expect(got, (
          taxablePaise: e['taxablePaise'],
          cgstPaise: e['cgstPaise'],
          sgstPaise: e['sgstPaise'],
          igstPaise: e['igstPaise'],
          subtotalPaise: e['subtotalPaise'],
          roundOffPaise: e['roundOffPaise'],
          totalPaise: e['totalPaise'],
        ));
      });
    }
  });
}
