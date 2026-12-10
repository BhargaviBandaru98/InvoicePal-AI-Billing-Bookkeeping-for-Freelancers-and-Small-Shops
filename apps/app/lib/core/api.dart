import 'package:dio/dio.dart';
import 'package:invoicepal_api/invoicepal_api.dart';

import 'auth.dart';
import 'config.dart';

/// An API failure the screens can act on. [code] is the contract's error code, or 'network'.
class ApiError implements Exception {
  const ApiError(this.code, {this.fields = const {}});
  final String code;

  /// For validation_failed: field path (e.g. address.pincode) → English message from the API.
  final Map<String, String> fields;

  @override
  String toString() => 'ApiError($code)';
}

/// The calls sign-in and setup need. Widget tests replace it with a fake.
abstract class AccountApi {
  Future<Session> createSession();
  Future<Session> setUpBusiness(BusinessSetup setup);
}

/// Adds a fresh Firebase ID token to every request (tokens last one hour; Firebase refreshes them).
class _FirebaseTokenInterceptor extends QueuedInterceptor {
  _FirebaseTokenInterceptor(this._auth);
  final AuthService _auth;

  @override
  Future<void> onRequest(RequestOptions options, RequestInterceptorHandler handler) async {
    final token = await _auth.idToken();
    if (token != null) options.headers['Authorization'] = 'Bearer $token';
    handler.next(options);
  }
}

/// Uses the Dart client generated from packages/contract/openapi.yaml.
class GeneratedAccountApi implements AccountApi {
  GeneratedAccountApi(AuthService auth)
      : _api = InvoicepalApi(
          basePathOverride: AppConfig.apiBaseUrl,
          interceptors: [_FirebaseTokenInterceptor(auth)],
        );
  final InvoicepalApi _api;

  @override
  Future<Session> createSession() => _call(() => _api.getAuthApi().createSession());

  @override
  Future<Session> setUpBusiness(BusinessSetup setup) =>
      _call(() => _api.getBusinessApi().setUpBusiness(businessSetup: setup));

  Future<T> _call<T>(Future<Response<T>> Function() request) async {
    try {
      final data = (await request()).data;
      if (data == null) throw const ApiError('internal');
      return data;
    } on DioException catch (e) {
      throw _toApiError(e);
    }
  }

  static ApiError _toApiError(DioException e) {
    final body = e.response?.data;
    if (body is Map && body['error'] is Map) {
      final error = body['error'] as Map;
      final fields = <String, String>{};
      if (error['details'] case final List details) {
        for (final d in details) {
          if (d case {'path': final String path, 'message': final String message}) fields[path] = message;
        }
      }
      return ApiError('${error['code']}', fields: fields);
    }
    return const ApiError('network');
  }
}
