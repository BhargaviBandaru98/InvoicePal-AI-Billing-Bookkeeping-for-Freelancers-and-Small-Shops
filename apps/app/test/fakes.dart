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
