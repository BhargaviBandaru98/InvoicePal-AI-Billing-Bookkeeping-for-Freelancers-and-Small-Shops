import 'dart:async';

import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/core/api.dart';
import 'package:invoicepal_app/core/auth.dart';
import 'package:invoicepal_app/domain/invoice_maths.dart' as maths;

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

Session sessionFor({bool withBusiness = true, GstType gstType = GstType.unregistered}) => Session((b) {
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
  ..gstin = gstType == GstType.unregistered ? null : '36AABCU9603R1ZM'
  ..invoicePrefix = 'INV'
  ..language = Language.te
  ..reminderDefaults.enabled = true);

/// The API without a server. Set [failWith] to make the next call fail.
class FakeAccountApi implements AccountApi {
  FakeAccountApi({this.hasBusiness = true, this.gstType = GstType.unregistered});
  bool hasBusiness;
  final GstType gstType;
  ApiError? failWith;
  BusinessSetup? lastSetup;

  Future<T> _answer<T>(T Function() value) async {
    final error = failWith;
    if (error != null) {
      failWith = null;
      throw error;
    }
    return value();
  }

  @override
  Future<Session> createSession() => _answer(() => sessionFor(withBusiness: hasBusiness, gstType: gstType));

  @override
  Future<Session> setUpBusiness(BusinessSetup setup) => _answer(() {
        lastSetup = setup;
        hasBusiness = true;
        return sessionFor(gstType: gstType);
      });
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
          ..archived = false);
        customers.add(customer);
        return customer;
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
          ..archived = c.archived);
        customers[index] = customer;
        return customer;
      });

  @override
  Future<ItemPage> listItems({String? query, bool includeArchived = false, int offset = 0}) => _answer(() {
        final rows = _list(items, (i) => i.name, (i) => i.archived, query, includeArchived,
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
      ..notes = d.notes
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

  @override
  Future<Invoice> save(String id, InvoiceDraft draft) => _answer(() {
        lastDraft = draft;
        final old = _find(id);
        if (old.status != InvoiceStatus.draft) throw const ApiError('invalid_state');
        final invoice = _build(id, draft, from: old);
        _put(invoice);
        return invoice;
      });

  @override
  Future<Invoice> issue(String id) => _answer(() {
        final old = _find(id);
        if (old.status != InvoiceStatus.draft) throw const ApiError('invalid_state');
        if (old.lines.isEmpty) throw const ApiError('validation_failed', fields: {'lines': 'Add at least one line'});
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
          ..issuedAt = DateTime.utc(2026, 12, 11, 5));
        _put(invoice);
        return invoice;
      });

  @override
  Future<Invoice> cancel(String id, String? reason) => _answer(() {
        lastCancelReason = reason;
        final old = _find(id);
        if (old.status != InvoiceStatus.issued) throw const ApiError('invalid_state');
        final invoice = old.rebuild((b) => b
          ..status = InvoiceStatus.cancelled
          ..cancelledAt = DateTime.utc(2026, 12, 11, 6)
          ..cancelReason = reason);
        _put(invoice);
        return invoice;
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
}
