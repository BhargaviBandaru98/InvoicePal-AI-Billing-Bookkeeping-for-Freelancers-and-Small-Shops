import 'dart:async';

import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:invoicepal_app/core/api.dart';
import 'package:invoicepal_app/core/auth.dart';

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

Session sessionFor({bool withBusiness = true}) => Session((b) {
      b.user
        ..id = 'u1'
        ..name = 'Lakshmi'
        ..email = 'lakshmi@example.com'
        ..appLanguage = Language.en;
      if (withBusiness) b.business.replace(testBusiness());
    });

Business testBusiness() => Business((b) => b
  ..id = 'b1'
  ..name = 'Lakshmi Kirana'
  ..address.line1 = '12-3 Main Road'
  ..address.city = 'Hyderabad'
  ..address.pincode = '500001'
  ..stateCode = StateCode.n36
  ..gstType = GstType.unregistered
  ..invoicePrefix = 'INV'
  ..language = Language.te
  ..reminderDefaults.enabled = true);

/// The API without a server. Set [failWith] to make the next call fail.
class FakeAccountApi implements AccountApi {
  FakeAccountApi({this.hasBusiness = true});
  bool hasBusiness;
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
  Future<Session> createSession() => _answer(() => sessionFor(withBusiness: hasBusiness));

  @override
  Future<Session> setUpBusiness(BusinessSetup setup) => _answer(() {
        lastSetup = setup;
        hasBusiness = true;
        return sessionFor();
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
