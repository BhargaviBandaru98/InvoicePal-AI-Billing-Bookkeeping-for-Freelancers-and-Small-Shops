import 'dart:async';
import 'dart:convert' show base64Decode;
import 'dart:typed_data';

import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/core/api.dart';
import 'package:invoicepal_app/core/auth.dart';
import 'package:invoicepal_app/core/push.dart';
import 'package:invoicepal_app/domain/invoice_maths.dart' as maths;
import 'package:invoicepal_app/domain/numbers.dart' show formatRupees;
import 'package:invoicepal_app/features/capture/devices.dart';

/// Google sign-in without Firebase: signInWithGoogle signs in the given test user.
class FakeAuth implements AuthService {
  FakeAuth({AuthUser? signedIn}) : _user = signedIn;
  AuthUser? _user;
  final _changes = StreamController<AuthUser?>.broadcast();
  int signOuts = 0;

  static const owner = AuthUser(uid: 'uid-1', email: 'lakshmi@example.com', displayName: 'Lakshmi');

  @override
  Stream<AuthUser?> changes() async* {
    yield _user;
    yield* _changes.stream;
  }

  @override
  AuthUser? get current => _user;

  @override
  Future<void> signInWithGoogle() async => _changes.add(_user = owner);

  @override
  Future<void> signOut() async {
    signOuts++;
    _changes.add(_user = null);
  }

  @override
  Future<String?> idToken() async => _user == null ? null : 'test-token';
}

Session sessionFor({bool withBusiness = true, GstType gstType = GstType.unregistered, bool staff = false}) => Session((b) {
      b.staff = staff;
      b.user
        ..id = 'u1'
        ..name = 'Lakshmi'
        ..email = 'lakshmi@example.com'
        ..appLanguage = Language.en;
      if (withBusiness) b.business.replace(testBusiness(gstType: gstType));
    });

Business testBusiness({GstType gstType = GstType.unregistered}) => Business((b) => b
  ..id = 'b1'
  ..name = 'Lakshmi Kirana'
  ..address.line1 = '12-3 Main Road'
  ..address.city = 'Hyderabad'
  ..address.pincode = '500001'
  ..stateCode = StateCode.n36
  ..gstType = gstType
  ..gstin = gstType == GstType.unregistered ? null : '36AAAAA1111A1ZX'
  ..invoicePrefix = 'INV'
  ..language = Language.te
  ..reminderDefaults.enabled = true
  ..reminderDefaults.daysFromDue.replace([-1, 0, 3, 7])
  ..monthStartDay = 1
  ..keepBills = KeepBills.eightYears);

/// The API without a server. Set [failWith] to make the next call fail.
class FakeAccountApi implements AccountApi {
  FakeAccountApi({this.hasBusiness = true, this.gstType = GstType.unregistered, this.staff = false});
  bool hasBusiness;
  final bool staff;
  final GstType gstType;
  ApiError? failWith;
  BusinessSetup? lastSetup;
  BusinessUpdate? lastUpdate;

  Future<T> _answer<T>(T Function() value) async {
    final error = failWith;
    if (error != null) {
      failWith = null;
      throw error;
    }
    return value();
  }

  @override
  Future<Session> createSession() => _answer(() => sessionFor(withBusiness: hasBusiness, gstType: gstType, staff: staff));

  @override
  Future<Session> setUpBusiness(BusinessSetup setup) => _answer(() {
        lastSetup = setup;
        hasBusiness = true;
        return sessionFor(gstType: gstType, staff: staff);
      });

  @override
  Future<Business> updateBusiness(BusinessUpdate change) => _answer(() {
        lastUpdate = change;
        return testBusiness(gstType: gstType).rebuild((b) => b
          ..name = change.name
          ..address.replace(change.address)
          ..stateCode = change.stateCode
          ..gstType = change.gstType
          ..gstin = change.gstin
          ..billPhone = change.billPhone
          ..billLine = change.billLine
          ..invoicePrefix = change.invoicePrefix
          ..language = change.language
          ..reminderDefaults.replace(change.reminderDefaults)
          ..monthStartDay = change.monthStartDay
          ..keepBills = change.keepBills
          ..keepBillsYears = change.keepBillsYears
          ..billStyle = change.billStyle?.toBuilder());
      });

  int exports = 0;
  String? deletionDate;

  @override
  Future<Uint8List> exportBusiness() => _answer(() {
        exports++;
        return Uint8List.fromList([80, 75, 5, 6]);
      });

  Session _withDeletion(String? date) {
    deletionDate = date;
    return sessionFor(gstType: gstType, staff: staff).rebuild((b) => b.user.deletionDate = date);
  }

  @override
  Future<Session> requestDeletion() => _answer(() => _withDeletion('2027-01-13'));

  @override
  Future<Session> cancelDeletion() => _answer(() => _withDeletion(null));
}

/// Customers and items without a server, kept in memory like the API (search, archived, sorted).
class FakeMasterApi implements MasterApi {
  final customers = <Customer>[];
  final items = <Item>[];
  CustomerCreate? lastCustomerCreate;
  CustomerUpdate? lastCustomerUpdate;
  ItemCreate? lastItemCreate;
  ItemUpdate? lastItemUpdate;
  ApiError? failWith;
  int _next = 1;

  String _id() => (_next++).toRadixString(16).padLeft(24, '0');

  Future<T> _answer<T>(T Function() value) async {
    final error = failWith;
    if (error != null) {
      failWith = null;
      throw error;
    }
    return value();
  }

  List<T> _list<T>(List<T> rows, String Function(T) name, bool Function(T) archived, String? query,
      bool includeArchived, bool Function(T, String) matches) {
    final found = rows
        .where((r) => includeArchived || !archived(r))
        .where((r) => query == null || matches(r, query.toLowerCase()))
        .toList()
      ..sort((a, b) => name(a).toLowerCase().compareTo(name(b).toLowerCase()));
    return found;
  }

  @override
  Future<CustomerPage> listCustomers({String? query, bool includeArchived = false, int offset = 0}) => _answer(() {
        final rows = _list(customers, (c) => c.name, (c) => c.archived, query, includeArchived,
            (c, q) => c.name.toLowerCase().contains(q) || (c.whatsapp ?? '').contains(q));
        return CustomerPage((b) => b
          ..data.replace(rows)
          ..nextOffset = null);
      });

  @override
  Future<Customer> createCustomer(CustomerCreate c) => _answer(() {
        lastCustomerCreate = c;
        final customer = Customer((b) => b
          ..id = _id()
          ..name = c.name
          ..whatsapp = c.whatsapp
          ..gstin = c.gstin
          ..stateCode = c.stateCode
          ..address = c.address?.toBuilder()
          ..language = c.language ?? Language.te
          ..remindersOff = c.remindersOff ?? false
          ..archived = false
          ..balancePaise = 0
          ..oldestUnpaidDate = null);
        customers.add(customer);
        return customer;
      });

  @override
  Future<Customer> getCustomer(String id) => _answer(() {
        final found = customers.where((c) => c.id == id).firstOrNull;
        if (found == null) throw const ApiError('not_found');
        return found;
      });

  @override
  Future<Customer> saveCustomer(String id, CustomerUpdate c) => _answer(() {
        lastCustomerUpdate = c;
        final index = customers.indexWhere((x) => x.id == id);
        final customer = Customer((b) => b
          ..id = id
          ..name = c.name
          ..whatsapp = c.whatsapp
          ..gstin = c.gstin
          ..stateCode = c.stateCode
          ..address = c.address?.toBuilder()
          ..language = c.language
          ..remindersOff = c.remindersOff
          ..archived = c.archived
          // Only the ledger changes these (D15).
          ..balancePaise = customers[index].balancePaise
          ..oldestUnpaidDate = customers[index].oldestUnpaidDate);
        customers[index] = customer;
        return customer;
      });

  @override
  Future<ItemPage> listItems({String? query, bool includeArchived = false, bool lowStock = false, int offset = 0}) =>
      _answer(() {
        final rows = _list(lowStock ? items.where(isLowStock).toList() : items, (i) => i.name, (i) => i.archived, query, includeArchived,
            (i, q) => [i.name, ...i.aliases].any((n) => n.toLowerCase().contains(q)));
        return ItemPage((b) => b
          ..data.replace(rows)
          ..nextOffset = null);
      });

  @override
  Future<Item> createItem(ItemCreate i) => _answer(() {
        lastItemCreate = i;
        final item = Item((b) => b
          ..id = _id()
          ..name = i.name
          ..aliases.replace(i.aliases ?? const <String>[])
          ..hsnSac = i.hsnSac
          ..unit = i.unit
          ..ratePaise = i.ratePaise
          ..rateIncludesTax = i.rateIncludesTax
          ..gstRate = i.gstRate
          ..trackStock = i.trackStock ?? false
          ..stockQty = i.stockQty ?? 0
          ..lowStockAt = i.lowStockAt
          ..archived = false);
        items.add(item);
        return item;
      });

  @override
  Future<Item> saveItem(String id, ItemUpdate i) => _answer(() {
        lastItemUpdate = i;
        final index = items.indexWhere((x) => x.id == id);
        final item = items[index].rebuild((b) => b
          ..name = i.name
          ..aliases.replace(i.aliases)
          ..hsnSac = i.hsnSac
          ..unit = i.unit
          ..ratePaise = i.ratePaise
          ..rateIncludesTax = i.rateIncludesTax
          ..gstRate = i.gstRate
          ..trackStock = i.trackStock
          ..lowStockAt = i.lowStockAt
          ..archived = i.archived);
        items[index] = item;
        return item;
      });

  static bool isLowStock(Item i) =>
      !i.archived && i.trackStock && i.lowStockAt != null && i.stockQty <= i.lowStockAt!;
  final stockKeys = <String>[];

  @override
  Future<Item> adjustStock(String id, String idempotencyKey, StockAdjust change) => _answer(() {
        final index = items.indexWhere((x) => x.id == id);
        stockKeys.add(idempotencyKey);
        return items[index] = items[index].rebuild((b) => b.stockQty = switch (change.action) {
              StockAction.add => b.stockQty! + change.qty,
              StockAction.remove => b.stockQty! - change.qty,
              _ => change.qty,
            });
      });
}

/// Bills without a server, with the API's rules: a draft has no number, Issue numbers it and copies the
/// customer, Cancel works only on an issued bill. Totals use the app's copy of the maths.
class FakeInvoiceApi implements InvoiceApi {
  FakeInvoiceApi({Business? business, this.masters}) : business = business ?? testBusiness();
  final Business business;
  final FakeMasterApi? masters;
  final invoices = <Invoice>[];
  final keys = <String, String>{};
  InvoiceDraft? lastDraft;
  String? lastKey;
  String? lastCancelReason;
  final shareLanguages = <Language?>[];
  ApiError? failWith;
  int _next = 1;
  int _number = 1;

  /// Set by FakePaymentApi: Issue and Cancel apply the customer's ledger again, as the API does.
  void Function(String customerId)? onLedgerChange;

  Future<T> _answer<T>(T Function() value) async {
    final error = failWith;
    if (error != null) {
      failWith = null;
      throw error;
    }
    return value();
  }

  Invoice _find(String id) => invoices.firstWhere((i) => i.id == id);
  void _put(Invoice invoice) {
    final index = invoices.indexWhere((i) => i.id == invoice.id);
    if (index < 0) {
      invoices.insert(0, invoice);
    } else {
      invoices[index] = invoice;
    }
  }

  PartyCustomer? _customer(String? id) {
    final c = masters?.customers.where((c) => c.id == id).firstOrNull;
    return c == null
        ? null
        : PartyCustomer((b) => b
          ..name = c.name
          ..gstin = c.gstin
          ..stateCode = c.stateCode
          ..address = c.address?.toBuilder());
  }

  Invoice _build(String id, InvoiceDraft d, {Invoice? from}) {
    final customer = _customer(d.customerId);
    final place = customer?.stateCode ?? business.stateCode;
    final supply = (chargesGst: business.gstType == GstType.regular, interState: place != business.stateCode);
    final lines = [
      for (final l in d.lines)
        (
          l,
          maths.lineAmounts((
            qty: l.qty,
            ratePaise: l.ratePaise,
            rateIncludesTax: l.rateIncludesTax,
            gstRate: l.gstRate,
            discount: l.discount == null
                ? null
                : (
                    kind: l.discount!.kind == DiscountKindEnum.amount ? maths.DiscountKind.amount : maths.DiscountKind.percent,
                    value: l.discount!.value,
                  ),
          ), supply),
        ),
    ];
    final t = maths.invoiceTotals(lines.map((x) => x.$2));
    return Invoice((b) => b
      ..id = id
      ..status = from?.status ?? InvoiceStatus.draft
      ..docType = business.gstType == GstType.regular ? DocType.taxInvoice : DocType.billOfSupply
      ..number = from?.number
      ..financialYear = from?.financialYear
      ..invoiceDate = from?.invoiceDate
      ..dueDate = d.dueDate
      ..customerId = d.customerId
      ..customer = customer?.toBuilder()
      ..seller = from?.seller?.toBuilder()
      ..placeOfSupply = place
      ..interState = supply.interState
      ..lines.replace([
        for (final (l, a) in lines)
          InvoiceLine((x) => x
            ..itemId = l.itemId
            ..name = l.name
            ..hsnSac = l.hsnSac
            ..unit = l.unit
            ..qty = l.qty
            ..ratePaise = l.ratePaise
            ..rateIncludesTax = l.rateIncludesTax
            ..gstRate = l.gstRate
            ..discount = l.discount?.toBuilder()
            ..grossPaise = a.grossPaise
            ..discountPaise = a.discountPaise
            ..taxablePaise = a.taxablePaise
            ..cgstPaise = a.cgstPaise
            ..sgstPaise = a.sgstPaise
            ..igstPaise = a.igstPaise
            ..totalPaise = a.totalPaise),
      ])
      ..totals.taxablePaise = t.taxablePaise
      ..totals.cgstPaise = t.cgstPaise
      ..totals.sgstPaise = t.sgstPaise
      ..totals.igstPaise = t.igstPaise
      ..totals.subtotalPaise = t.subtotalPaise
      ..totals.roundOffPaise = t.roundOffPaise
      ..totals.totalPaise = t.totalPaise
      ..paidPaise = from?.paidPaise ?? 0
      ..notes = d.notes
      ..captureId = from?.captureId
      ..language = from?.language
      ..createdAt = from?.createdAt ?? DateTime.utc(2026, 12, 11)
      ..issuedAt = from?.issuedAt
      ..cancelledAt = from?.cancelledAt
      ..cancelReason = from?.cancelReason);
  }

  @override
  Future<InvoicePage> list({InvoiceStatus? status, String? query, int offset = 0}) => _answer(() {
        final q = query?.toLowerCase();
        final rows = invoices
            .where((i) => status == null || i.status == status)
            .where((i) =>
                q == null ||
                (i.number ?? '').toLowerCase().contains(q) ||
                (i.customer?.name ?? '').toLowerCase().contains(q))
            .toList();
        return InvoicePage((b) => b
          ..data.replace(rows)
          ..nextOffset = null);
      });

  @override
  Future<Invoice> get(String id) => _answer(() => _find(id));

  @override
  Future<Invoice> create(String idempotencyKey, InvoiceDraft draft) => _answer(() {
        lastDraft = draft;
        lastKey = idempotencyKey;
        if (keys[idempotencyKey] case final id?) return _find(id);
        final invoice = _build((_next++).toRadixString(16).padLeft(24, '0'), draft);
        keys[idempotencyKey] = invoice.id;
        _put(invoice);
        return invoice;
      });

  /// A draft as the Ledger agent makes it from a capture (D21).
  Invoice addCaptureDraft(String captureId, InvoiceDraft draft) {
    final invoice = _build((_next++).toRadixString(16).padLeft(24, '0'), draft).rebuild((b) => b.captureId = captureId);
    _put(invoice);
    return invoice;
  }

  @override
  Future<Invoice> save(String id, InvoiceDraft draft) => _answer(() {
        lastDraft = draft;
        final old = _find(id);
        if (old.status != InvoiceStatus.draft) throw const ApiError('invalid_state');
        final invoice = _build(id, draft, from: old);
        _put(invoice);
        return invoice;
      });

  PaymentMode? lastPaidNow;

  @override
  Future<Invoice> issue(String id, {PaymentMode? paidNow}) => _answer(() {
        final old = _find(id);
        if (old.status != InvoiceStatus.draft) throw const ApiError('invalid_state');
        if (old.lines.isEmpty) throw const ApiError('validation_failed', fields: {'lines': 'Add at least one line'});
        // Udhaar needs a customer with a number (D40).
        final buyer = masters?.customers.where((c) => c.id == old.customerId).firstOrNull;
        if (paidNow == null && old.customerId == null) {
          throw const ApiError('validation_failed', fields: {'customerId': 'Paid now or a customer'});
        }
        if (paidNow == null && buyer != null && buyer.whatsapp == null) {
          throw const ApiError('validation_failed', fields: {'customerWhatsapp': 'Add a number'});
        }
        lastPaidNow = paidNow;
        final number = 'INV/2026-27/${(_number++).toString().padLeft(4, '0')}';
        final invoice = old.rebuild((b) => b
          ..status = InvoiceStatus.issued
          ..number = number
          ..financialYear = '2026-27'
          ..invoiceDate = '2026-12-11'
          ..seller.name = business.name
          ..seller.address = business.address.toBuilder()
          ..seller.stateCode = business.stateCode
          ..seller.gstType = business.gstType
          ..seller.gstin = business.gstin
          ..language = masters?.customers.where((c) => c.id == old.customerId).firstOrNull?.language ?? business.language
          ..issuedAt = DateTime.utc(2026, 12, 11, 5)
          ..status = paidNow == null ? InvoiceStatus.issued : InvoiceStatus.paid
          ..paidPaise = paidNow == null ? 0 : old.totals.totalPaise);
        _put(invoice);
        if (invoice.customerId case final c?) onLedgerChange?.call(c);
        return _find(id);
      });

  @override
  Future<Invoice> cancel(String id, String? reason) => _answer(() {
        lastCancelReason = reason;
        final old = _find(id);
        if (old.status == InvoiceStatus.partiallyPaid || old.status == InvoiceStatus.paid) {
          throw const ApiError('has_payments');
        }
        if (old.status != InvoiceStatus.issued) throw const ApiError('invalid_state');
        final invoice = old.rebuild((b) => b
          ..status = InvoiceStatus.cancelled
          ..cancelledAt = DateTime.utc(2026, 12, 11, 6)
          ..cancelReason = reason);
        _put(invoice);
        if (invoice.customerId case final c?) onLedgerChange?.call(c);
        return _find(id);
      });

  /// Messages as the API words them, enough to tell the languages apart.
  @override
  Future<ShareLink> share(String id, Language? language) => _answer(() {
        shareLanguages.add(language);
        final bill = _find(id);
        if (bill.status == InvoiceStatus.draft || bill.status == InvoiceStatus.cancelled) {
          throw const ApiError('invalid_state');
        }
        final lang = language ?? bill.language ?? Language.en;
        final url = 'https://bills.test/i/${'t' * 32}${lang == bill.language ? '' : '?lang=${lang.name}'}';
        final message = switch (lang) {
          Language.hi => '${business.name}: बिल ${bill.number} $url',
          Language.te => '${business.name}: బిల్ ${bill.number} $url',
          _ => '${business.name}: bill ${bill.number} $url',
        };
        return ShareLink((b) => b
          ..url = url
          ..language = lang
          ..message = message
          ..whatsappUrl = 'https://wa.me/?text=${Uri.encodeComponent(message)}');
      });

  /// How many times the PDF is still being made before it is there.
  int pdfWaits = 0;

  @override
  Future<Uint8List?> pdf(ShareLink link) =>
      _answer(() => pdfWaits-- > 0 ? null : Uint8List.fromList('%PDF-'.codeUnits));
}

/// Payments, udhaar and the ledger without a server, with the API's rules (D15): a payment against a bill
/// pays that bill, anything else pays the oldest debts first, and every change applies the ledger again.
class FakePaymentApi implements PaymentApi {
  FakePaymentApi({required this.bills, this.masters}) {
    bills.onLedgerChange = (customerId) => _apply(customerId, null);
  }
  final FakeInvoiceApi bills;
  final FakeMasterApi? masters;
  final entries = <LedgerEntry>[];
  final _keys = <String, LedgerEntry>{};
  final statementLanguages = <Language?>[];
  ApiError? failWith;
  int _next = 1;

  Future<T> _answer<T>(T Function() value) async {
    final error = failWith;
    if (error != null) {
      failWith = null;
      throw error;
    }
    return value();
  }

  static const _open = [InvoiceStatus.issued, InvoiceStatus.partiallyPaid, InvoiceStatus.paid];
  bool _owed(LedgerEntry e) => e.kind == LedgerKind.bill || e.kind == LedgerKind.udhaar;

  LedgerEntry _billEntry(Invoice i) => LedgerEntry((b) => b
    ..id = i.id
    ..kind = LedgerKind.bill
    ..date = i.invoiceDate ?? ''
    ..amountPaise = i.totals.totalPaise
    ..paidPaise = i.paidPaise
    ..invoiceId = i.id
    ..invoiceNumber = i.number
    ..customerId = i.customerId
    ..voided = i.status == InvoiceStatus.cancelled
    ..voidReason = i.status == InvoiceStatus.cancelled ? i.cancelReason : null
    ..createdAt = i.issuedAt ?? DateTime.utc(2026));

  /// The customer's (or a walk-in bill's) bills and entries, oldest first.
  List<LedgerEntry> _group(String? customerId, String? walkInBill) {
    final rows = [
      ...bills.invoices
          .where((i) => i.status != InvoiceStatus.draft)
          .where((i) => customerId != null ? i.customerId == customerId : i.id == walkInBill)
          .map(_billEntry),
      ...entries.where((e) => customerId != null ? e.customerId == customerId : e.invoiceId == walkInBill),
    ]..sort((a, b) {
        final byDate = a.date.compareTo(b.date);
        return byDate != 0 ? byDate : a.createdAt.compareTo(b.createdAt);
      });
    return rows;
  }

  ({Map<String, int> paid, int balance, int advance, String? oldest}) _applied(List<LedgerEntry> rows) {
    final live = rows.where((e) => !e.voided).toList();
    final debts = live.where(_owed).toList();
    final paid = {for (final d in debts) d.id: 0};
    var pool = 0;
    for (final c in live.where((e) => !_owed(e))) {
      final bill = debts.where((d) => d.id == c.invoiceId).firstOrNull;
      final used = bill == null ? 0 : (bill.amountPaise - paid[bill.id]!).clamp(0, c.amountPaise);
      if (bill != null) paid[bill.id] = paid[bill.id]! + used;
      pool += c.amountPaise - used;
    }
    for (final d in debts) {
      final used = (d.amountPaise - paid[d.id]!).clamp(0, pool);
      paid[d.id] = paid[d.id]! + used;
      pool -= used;
    }
    final owed = debts.fold(0, (sum, d) => sum + d.amountPaise);
    final received = live.where((e) => !_owed(e)).fold(0, (sum, e) => sum + e.amountPaise);
    final oldest = debts.where((d) => paid[d.id]! < d.amountPaise).firstOrNull?.date;
    return (paid: paid, balance: owed - received, advance: pool, oldest: oldest);
  }

  void _apply(String? customerId, String? walkInBill) {
    final result = _applied(_group(customerId, walkInBill));
    for (final bill in [...bills.invoices]) {
      final paid = result.paid[bill.id];
      if (paid == null || !_open.contains(bill.status)) continue;
      bills._put(bill.rebuild((b) => b
        ..paidPaise = paid
        ..status = paid == 0
            ? InvoiceStatus.issued
            : paid >= bill.totals.totalPaise
            ? InvoiceStatus.paid
            : InvoiceStatus.partiallyPaid));
    }
    for (final (i, e) in entries.indexed) {
      if (result.paid[e.id] case final paid?) entries[i] = e.rebuild((b) => b..paidPaise = paid);
    }
    final customers = masters?.customers;
    final index = customers?.indexWhere((c) => c.id == customerId) ?? -1;
    if (customers != null && index >= 0) {
      customers[index] = customers[index].rebuild((b) => b
        ..balancePaise = result.balance
        ..oldestUnpaidDate = result.oldest);
    }
  }

  LedgerEntry _add(String key, void Function(LedgerEntryBuilder) fill) {
    final entry = LedgerEntry((b) {
      b
        ..id = 'e${(_next++).toString().padLeft(23, '0')}'
        ..paidPaise = 0
        ..voided = false
        ..createdAt = DateTime.utc(2026, 12, 11, 7, 0, _next);
      fill(b);
    });
    _keys[key] = entry;
    entries.add(entry);
    _apply(entry.customerId, entry.customerId == null ? entry.invoiceId : null);
    return entry;
  }

  @override
  Future<LedgerEntry> record(String idempotencyKey, PaymentCreate p) => _answer(() {
        if (_keys[idempotencyKey] case final first?) return first;
        var customerId = p.customerId;
        String? number;
        if (p.invoiceId case final id?) {
          final bill = bills._find(id);
          if (!_open.contains(bill.status)) throw const ApiError('invalid_state');
          if (p.amountPaise > bill.totals.totalPaise - bill.paidPaise) {
            throw const ApiError('validation_failed', fields: {'amountPaise': 'More than is left'});
          }
          customerId = bill.customerId;
          number = bill.number;
        }
        return _add(idempotencyKey, (b) => b
          ..kind = p.kind == PaymentCreateKindEnum.adjustment ? LedgerKind.adjustment : LedgerKind.payment
          ..date = p.date
          ..amountPaise = p.amountPaise
          ..mode = p.mode
          ..note = p.note
          ..invoiceId = p.invoiceId
          ..invoiceNumber = number
          ..customerId = customerId);
      });

  @override
  Future<LedgerEntry> addUdhaar(String customerId, String idempotencyKey, UdhaarCreate u) => _answer(() {
        if (_keys[idempotencyKey] case final first?) return first;
        return _add(idempotencyKey, (b) => b
          ..kind = LedgerKind.udhaar
          ..date = u.date
          ..amountPaise = u.amountPaise
          ..note = u.note
          ..customerId = customerId);
      });

  @override
  Future<LedgerEntry> voidEntry(String id, String reason) => _answer(() {
        final index = entries.indexWhere((e) => e.id == id);
        if (index < 0) throw const ApiError('not_found');
        if (entries[index].voided) throw const ApiError('invalid_state');
        entries[index] = entries[index].rebuild((b) => b
          ..voided = true
          ..voidReason = reason);
        final e = entries[index];
        _apply(e.customerId, e.customerId == null ? e.invoiceId : null);
        return entries[index];
      });

  @override
  Future<List<LedgerEntry>> invoicePayments(String invoiceId) =>
      _answer(() => entries.where((e) => e.invoiceId == invoiceId).toList().reversed.toList());

  @override
  Future<Ledger> ledger(String customerId) => _answer(() {
        final rows = _group(customerId, null);
        final result = _applied(rows);
        return Ledger((b) => b
          ..customerId = customerId
          ..balancePaise = result.balance
          ..advancePaise = result.advance
          ..oldestUnpaidDate = result.oldest
          ..entries.replace(rows.reversed));
      });

  @override
  Future<Statement> statement(String customerId, Language? language) => _answer(() {
        statementLanguages.add(language);
        final result = _applied(_group(customerId, null));
        if (result.balance <= 0) throw const ApiError('nothing_due');
        final lang = language ?? Language.en;
        final message = 'Lakshmi Kirana (${lang.name}): ${formatRupees(result.balance)} since ${result.oldest}';
        return Statement((b) => b
          ..language = lang
          ..message = message
          ..whatsappUrl = 'https://wa.me/?text=${Uri.encodeComponent(message)}');
      });

  @override
  Future<Dashboard> dashboard() => _answer(() {
        final open = bills.invoices.where((i) => _open.contains(i.status)).toList();
        final unpaid = open.where((i) => i.status != InvoiceStatus.paid).toList();
        final overdue = unpaid.where((i) => i.dueDate.compareTo('2026-12-11') < 0).toList();
        int left(Invoice i) => i.totals.totalPaise - i.paidPaise;
        final udhaar = entries.where((e) => e.kind == LedgerKind.udhaar && !e.voided);
        return Dashboard((b) => b
          ..today = '2026-12-11'
          ..todaySalesPaise = open.where((i) => i.invoiceDate == '2026-12-11').fold(0, (s, i) => s! + i.totals.totalPaise)
          ..todayBillCount = open.where((i) => i.invoiceDate == '2026-12-11').length
          ..receivablePaise =
              unpaid.fold(0, (s, i) => s + left(i)) + udhaar.fold(0, (s, e) => s + e.amountPaise - e.paidPaise)
          ..overduePaise = overdue.fold(0, (s, i) => s! + left(i))
          ..overdueBillCount = overdue.length
          ..lowStockCount = masters?.items.where(FakeMasterApi.isLowStock).length ?? 0);
      });
}

/// A bill of Ravi's, due on 18 December, whose reminder is waiting.
DueReminder dueReminder({String invoiceId = 'bill1', int daysFromDue = 0, bool hasWhatsapp = true}) => DueReminder(
  (b) => b
    ..invoiceId = invoiceId
    ..invoiceNumber = 'INV/2026-27/0001'
    ..customerName = 'Ravi'
    ..dueDate = '2026-12-18'
    ..daysFromDue = daysFromDue
    ..amountPaise = 4100
    ..hasWhatsapp = hasWhatsapp
    ..message = 'Please pay'
    ..whatsappUrl = 'https://wa.me/919123456789?text=Please%20pay',
);

/// Reminders without a server: [waiting] is the list to send, [log] what every bill answers.
class FakeReminderApi implements ReminderApi {
  FakeReminderApi({List<DueReminder> waiting = const [], InvoiceReminders? log})
    : waiting = [...waiting],
      log = log ?? InvoiceReminders((b) => b.offReason = ReminderOff.noCustomer);
  final List<DueReminder> waiting;
  InvoiceReminders log;
  final recorded = <(String, int, ReminderRecord)>[];
  final changes = <ReminderSchedule?>[];
  ApiError? failWith;

  @override
  Future<DueReminders> due() async => DueReminders(
    (b) => b
      ..total = waiting.length
      ..data.replace(waiting),
  );

  @override
  Future<InvoiceReminders> ofInvoice(String invoiceId) async => log;

  @override
  Future<InvoiceReminders> change(String invoiceId, ReminderSchedule? own) async {
    changes.add(own);
    return log = log.rebuild((b) => b.own = own?.toBuilder());
  }

  @override
  Future<InvoiceReminders> record(String invoiceId, int daysFromDue, ReminderRecord status) async {
    if (failWith case final error?) throw error;
    recorded.add((invoiceId, daysFromDue, status));
    waiting.removeWhere((r) => r.invoiceId == invoiceId);
    return log;
  }

  final devices = <(String, Language)>[];

  @override
  Future<void> registerDevice(String installationId, Language language) async {
    if (failWith case final error?) throw error;
    devices.add((installationId, language));
  }
}

/// Expenses without a server: the month's totals are added up as the API does (D27).
class FakeExpenseApi implements ExpenseApi {
  FakeExpenseApi({List<Expense> expenses = const [], this.vendors = const [], this.own = const []})
    : expenses = [...expenses];
  final List<Expense> expenses;
  final List<ExpenseVendor> vendors;
  final List<String> own;
  final keys = <String>[];
  ApiError? failWith;

  Expense _expense(String id, ExpenseFields f) => Expense(
    (b) => b
      ..id = id
      ..date = f.date
      ..vendor = f.vendor
      ..amountPaise = f.amountPaise
      ..gstPaise = f.gstPaise
      ..category = f.category
      ..ownCategory = f.ownCategory
      ..mode = f.mode
      ..note = f.note
      ..captureId = f.captureId
      // The fake knows no items: the name is the ID (D39).
      ..stockLines.replace([
        for (final s in f.stockLines ?? <StockLineInput>[])
          StockLine(
            (l) => l
              ..itemId = s.itemId
              ..name = s.itemId
              ..unit = Unit.KGS
              ..qty = s.qty,
          ),
      ]),
  );

  void _check() {
    final error = failWith;
    failWith = null;
    if (error != null) throw error;
  }

  @override
  Future<ExpenseMonth> month(String month) async {
    _check();
    final rows = expenses.where((e) => e.date.startsWith(month)).toList()..sort((a, b) => b.date.compareTo(a.date));
    final sums = <(ExpenseCategory, String?), List<int>>{};
    for (final e in rows) {
      (sums[(e.category, e.ownCategory)] ??= []).add(e.amountPaise);
    }
    int add(Iterable<int> amounts) => amounts.fold(0, (a, b) => a + b);
    return ExpenseMonth(
      (b) => b
        ..month = month
        ..totalPaise = add(rows.map((e) => e.amountPaise))
        ..gstPaise = add(rows.map((e) => e.gstPaise))
        ..expenses.replace(rows)
        ..categories.replace([
          for (final MapEntry(:key, :value) in sums.entries)
            ExpenseCategoryTotal(
              (c) => c
                ..category = key.$1
                ..ownCategory = key.$2
                ..amountPaise = add(value)
                ..count = value.length,
            ),
        ]),
    );
  }

  @override
  Future<Expense> create(String idempotencyKey, ExpenseFields expense) async {
    keys.add(idempotencyKey);
    _check();
    final made = _expense('new${expenses.length}', expense);
    expenses.add(made);
    return made;
  }

  @override
  Future<Expense> save(String id, ExpenseFields expense) async {
    _check();
    return expenses[expenses.indexWhere((e) => e.id == id)] = _expense(id, expense);
  }

  @override
  Future<void> delete(String id) async {
    _check();
    expenses.removeWhere((e) => e.id == id);
  }

  @override
  Future<ExpenseChoices> choices() async => ExpenseChoices(
    (b) => b
      ..vendors.replace(vendors)
      ..ownCategories.replace(own),
  );
}

/// Notifications without a browser (D26).
class FakePush implements PushService {
  FakePush({this.allow = true});
  bool allow;
  int turnOns = 0;
  int turnOffs = 0;

  @override
  Future<bool> allowed() async => allow;

  @override
  Future<String?> turnOn() async {
    turnOns++;
    return allow ? 'device-0123456789' : null;
  }

  @override
  Future<void> turnOff() async => turnOffs++;
}

/// AI capture without the API: get() answers from [answers] in turn, the last one again and again.
class FakeCaptureApi implements CaptureApi {
  AiUsage usageNow = AiUsage(
    (b) => b
      ..enabled = true
      ..limit = 20
      ..used = 3
      ..left = 17,
  );
  final uploads = <({UploadKind kind, String contentType, int size})>[];
  final puts = <Uint8List>[];
  final created = <CaptureCreate>[];
  final keys = <String>[];
  final answers = <Capture>[];
  final saved = <String, Capture>{};
  ApiError? failCreate;
  int gets = 0;

  @override
  Future<AiUsage> usage() async => usageNow;

  @override
  Future<Upload> upload(UploadKind kind, String contentType, int size) async {
    uploads.add((kind: kind, contentType: contentType, size: size));
    return Upload(
      (b) => b
        ..fileKey = 'captures/b1/${kind.name}/f${uploads.length}.wav'
        ..uploadUrl = 'https://storage.example/put'
        ..headers.replace({'Content-Type': contentType})
        ..expiresAt = DateTime.utc(2026, 12, 12, 6),
    );
  }

  @override
  Future<void> putFile(Upload upload, Uint8List bytes) async => puts.add(bytes);

  @override
  Future<Capture> create(String idempotencyKey, CaptureCreate capture) async {
    keys.add(idempotencyKey);
    final error = failCreate;
    if (error != null) {
      failCreate = null;
      throw error;
    }
    created.add(capture);
    return testCapture(kind: capture.kind, text: capture.text, fileKey: capture.fileKey);
  }

  /// A photo of one pixel.
  @override
  Future<Uint8List> photo(String id) async {
    photos.add(id);
    return base64Decode(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    );
  }

  final photos = <String>[];

  @override
  Future<Capture> get(String id) async {
    gets++;
    if (saved[id] case final c?) return c;
    if (answers.isEmpty) return testCapture(status: CaptureStatus.processing, step: CaptureStep.extracting);
    return answers.length > 1 ? answers.removeAt(0) : answers.first;
  }
}

/// A sale capture; [items] names the reading's items, one draft line each.
Capture testCapture({
  String id = 'cap000000000000000000001',
  CaptureKind kind = CaptureKind.text,
  CaptureStatus status = CaptureStatus.queued,
  CaptureStep? step,
  String? text,
  String? fileKey,
  String? transcript,
  List<String>? items,
  String? invoiceId,
  List<CaptureFlag> flags = const [],
  CaptureError? error,
  DateTime? aiBusyUntil,
  CaptureExpense? expense,
  bool? sure,
}) => Capture(
  (b) => b
    ..id = id
    ..kind = kind
    ..intent = CaptureIntent.sale
    ..status = status
    ..step = step
    ..text = text
    ..fileKey = fileKey
    ..transcript = transcript
    ..extraction = items == null
        ? null
        : (ExtractionBuilder()
            ..intent = CaptureIntent.sale
            ..language = ExtractionLanguageEnum.hi
            ..party.name = 'Ravi'
            ..party.confidence = 0.9
            ..items.replace([
              for (final name in items)
                ExtractionItem(
                  (x) => x
                    ..name = name
                    ..quantity = 2
                    ..unit = 'kg'
                    ..rate = 60
                    ..discount = null
                    ..confidence = 0.9,
                ),
            ])
            ..statedTotal = null
            ..notes = null)
    ..expense = expense?.toBuilder()
    ..sure = sure ?? (items == null ? null : flags.isEmpty)
    ..aiBusyUntil = aiBusyUntil
    ..invoiceId = invoiceId
    ..flags.replace(flags)
    ..error = error
    ..createdAt = DateTime.utc(2026, 12, 12, 5)
    ..updatedAt = DateTime.utc(2026, 12, 12, 5),
);

CaptureFlag flag(CaptureFlagCodeEnum code, {int? line, String? said}) => CaptureFlag(
  (b) => b
    ..code = code
    ..line = line
    ..said = said,
);

/// A microphone that records [note], or refuses when [allowed] is false.
class FakeRecorder implements VoiceRecorder {
  FakeRecorder({this.allowed = true, Uint8List? note}) : note = note ?? Uint8List(1000);
  final bool allowed;
  final Uint8List note;
  bool recording = false;

  @override
  Future<bool> start() async => recording = allowed;

  @override
  Future<Uint8List?> stop() async {
    recording = false;
    return note;
  }

  @override
  Future<void> cancel() async => recording = false;

  @override
  Future<void> dispose() async {}
}

AgentRun testRun(
  int n, {
  String? business = 'Lakshmi Kirana',
  String step = 'extract',
  String? model,
  int? tokens,
  int durationMs = 4,
  String? error,
  String? output,
}) => AgentRun(
  (b) => b
    ..id = 'run$n'
    ..businessId = 'b1'
    ..businessName = business
    ..agent = 'extractor'
    ..version = '3'
    ..step = step
    ..captureId = 'cap1'
    ..model = model
    ..promptVersion = model == null ? null : 'extract-3'
    ..tokens = tokens
    ..costPaise = 0
    ..durationMs = durationMs
    ..error = error
    ..output = output
    ..createdAt = DateTime.utc(2026, 12, 12, 6),
);

/// Agent runs in memory, newest first; opening any of them gives the whole run, oldest first.
class FakeAgentRunsApi implements AgentRunsApi {
  FakeAgentRunsApi([this.all = const []]);
  final List<AgentRun> all;
  final calls = <(AgentRunFilter, String?, int)>[];
  bool down = false;

  @override
  Future<AgentRunPage> runs({required AgentRunFilter show, String? query, int offset = 0}) async {
    calls.add((show, query, offset));
    if (down) throw const ApiError('network');
    final rows = all
        .where(
          (r) => switch (show) {
            AgentRunFilter.failed => r.error != null,
            AgentRunFilter.slow => r.durationMs >= 10000,
            _ => true,
          },
        )
        .where((r) => query == null || (r.businessName ?? '').toLowerCase().contains(query.toLowerCase()));
    return AgentRunPage((b) => b..data.replace(rows));
  }

  @override
  Future<AgentRunDetail> run(String id) async {
    if (down) throw const ApiError('network');
    return AgentRunDetail(
      (b) => b
        ..capture.id = 'cap1'
        ..capture.kind = CaptureKind.text
        ..capture.intent = CaptureIntent.sale
        ..capture.status = CaptureStatus.ready
        ..capture.input = 'Ravi ko 2 kilo chawal 60'
        ..capture.createdAt = DateTime.utc(2026, 12, 12, 6)
        ..runs.replace(all.reversed),
    );
  }
}

/// ₹1,000 sold and ₹418 spent with ₹18 GST in it, unless a test changes the month.
MonthlyReport monthlyReport({
  bool gstIsCost = false,
  int profitPaise = 60000,
  ExplanationState state = ExplanationState.none,
  String? text,
}) => MonthlyReport(
  (b) => b
    ..month = '2026-12'
    ..from = '2026-12-01'
    ..to = '2026-12-31'
    ..sales.billCount = 3
    ..sales.taxablePaise = 100000
    ..sales.cgstPaise = 2500
    ..sales.sgstPaise = 2500
    ..sales.igstPaise = 1800
    ..sales.gstPaise = 6800
    ..expenses.totalPaise = 41800
    ..expenses.gstPaise = 1800
    ..expenses.countedPaise = 40000
    ..expenses.categories.replace([
      for (final (category, own, paise) in [
        (ExpenseCategory.stockPurchase, null, 31800),
        (ExpenseCategory.other, 'Puja', 10000),
      ])
        ExpenseCategoryTotal(
          (c) => c
            ..category = category
            ..ownCategory = own
            ..amountPaise = paise
            ..count = 1,
        ),
    ])
    ..gstIsCost = gstIsCost
    ..profitPaise = profitPaise
    ..explanation.state = state
    ..explanation.text = text,
);

SoldItem soldItem(String name, int qty, int paise) => SoldItem(
  (b) => b
    ..name = name
    ..unit = Unit.KGS
    ..qty = qty
    ..revenuePaise = paise,
);

/// Reports by month; a month without one is empty. The text stays "writing" until a test changes the report.
class FakeReportApi implements ReportApi {
  final reports = <String, MonthlyReport>{};
  final asked = <(String, Language)>[];
  List<SoldItem> weekItems = [];
  List<SoldItem> monthItems = [];

  /// How often the PDF is "still being made".
  int pdfWaits = 0;
  ApiError? failWith;

  void _check() {
    final error = failWith;
    failWith = null;
    if (error != null) throw error;
  }

  @override
  Future<MonthlyReport> month(String month, Language language) async {
    _check();
    asked.add((month, language));
    return reports[month] ??
        monthlyReport().rebuild(
          (b) => b
            ..month = month
            ..sales.billCount = 0
            ..expenses.categories.clear(),
        );
  }

  @override
  Future<Explanation> explain(String month, Language language) async {
    _check();
    final report = reports[month]!.rebuild((b) => b.explanation.state = ExplanationState.writing);
    reports[month] = report;
    return report.explanation;
  }

  @override
  Future<Uint8List?> file(String month, Language language, ReportFormat format) async {
    _check();
    if (format == ReportFormat.pdf && pdfWaits-- > 0) return null;
    return Uint8List.fromList('${format.name} ${language.name}'.codeUnits);
  }

  @override
  Future<Insights> insights() async {
    TopSellersBuilder period(String from, List<SoldItem> items) => TopSellersBuilder()
      ..from = from
      ..byRevenue.replace([...items]..sort((a, b) => b.revenuePaise - a.revenuePaise))
      ..byQuantity.replace([...items]..sort((a, b) => b.qty - a.qty));
    return Insights(
      (b) => b
        ..today = '2026-12-18'
        ..week = period('2026-12-14', weekItems)
        ..month = period('2026-12-01', monthItems),
    );
  }
}
