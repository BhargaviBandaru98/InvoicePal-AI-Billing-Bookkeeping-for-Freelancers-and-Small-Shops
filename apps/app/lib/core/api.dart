import 'dart:typed_data';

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

/// The calls sign-in, setup and settings need. Widget tests replace it with a fake.
abstract class AccountApi {
  Future<Session> createSession();
  Future<Session> setUpBusiness(BusinessSetup setup);
  Future<Business> updateBusiness(BusinessUpdate change);

  /// A ZIP file with everything the shop recorded (D36).
  Future<Uint8List> exportBusiness();

  /// Deletes the account 30 days from now; [cancelDeletion] keeps it after all.
  Future<Session> requestDeletion();
  Future<Session> cancelDeletion();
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

/// Customers and items of the owner's business (F3). Saving sends the whole record (decision D12).
abstract class MasterApi {
  Future<CustomerPage> listCustomers({String? query, bool includeArchived = false, int offset = 0});
  Future<Customer> getCustomer(String id);
  Future<Customer> createCustomer(CustomerCreate customer);
  Future<Customer> saveCustomer(String id, CustomerUpdate customer);
  Future<ItemPage> listItems({String? query, bool includeArchived = false, bool lowStock = false, int offset = 0});
  Future<Item> createItem(ItemCreate item);
  Future<Item> saveItem(String id, ItemUpdate item);

  /// [idempotencyKey] is made once per change the owner enters, so a retry never changes the stock twice (D32).
  Future<Item> adjustStock(String id, String idempotencyKey, StockAdjust change);
}

/// Bills (F2). The API works out all tax; a draft has no number until [issue].
abstract class InvoiceApi {
  Future<InvoicePage> list({InvoiceStatus? status, String? query, int offset = 0});
  Future<Invoice> get(String id);

  /// [idempotencyKey] is made once per new bill, so a retried request never makes a second draft.
  Future<Invoice> create(String idempotencyKey, InvoiceDraft draft);
  Future<Invoice> save(String id, InvoiceDraft draft);
  /// [paidNow]: the whole bill is paid now, in this way (D40). Without it the bill is udhaar.
  Future<Invoice> issue(String id, {PaymentMode? paidNow});
  Future<Invoice> cancel(String id, String? reason);

  /// The customer's link, a prefilled message and a WhatsApp link; [language] null = the bill's own.
  Future<ShareLink> share(String id, Language? language);

  /// The PDF behind a customer's link; null while it is still being made.
  Future<Uint8List?> pdf(ShareLink link);
}

/// Payments, adjustments, udhaar and the dashboard (F5, D15). Widget tests replace it with a fake.
abstract class PaymentApi {
  /// [idempotencyKey] is made once per payment the owner enters, so a retry never records it twice.
  Future<LedgerEntry> record(String idempotencyKey, PaymentCreate payment);
  Future<LedgerEntry> addUdhaar(String customerId, String idempotencyKey, UdhaarCreate udhaar);
  Future<LedgerEntry> voidEntry(String id, String reason);

  /// Payments and adjustments recorded against the bill, newest first.
  Future<List<LedgerEntry>> invoicePayments(String invoiceId);
  Future<Ledger> ledger(String customerId);

  /// What the customer owes as a WhatsApp message; [language] null = the customer's own.
  Future<Statement> statement(String customerId, Language? language);
  Future<Dashboard> dashboard();
}

/// Payment reminders (F4, D25). Tests replace it with a fake.
abstract class ReminderApi {
  /// What to send now, the longest overdue first.
  Future<DueReminders> due();
  Future<InvoiceReminders> ofInvoice(String invoiceId);

  /// The bill's own schedule; null for the shop's.
  Future<InvoiceReminders> change(String invoiceId, ReminderSchedule? own);

  /// Records the reminder that is due. A repeat keeps the first answer.
  Future<InvoiceReminders> record(String invoiceId, int daysFromDue, ReminderRecord status);

  /// Notify the owner on this device each morning that reminders are waiting (D26).
  Future<void> registerDevice(String installationId, Language language);
}

/// The expense log (F6, D27). Tests replace it with a fake.
abstract class ExpenseApi {
  /// All expenses of [month] (YYYY-MM), newest first, with its totals.
  Future<ExpenseMonth> month(String month);

  /// [idempotencyKey] is made once per expense the owner enters, so a retry never records it twice.
  Future<Expense> create(String idempotencyKey, ExpenseFields expense);
  Future<Expense> save(String id, ExpenseFields expense);
  Future<void> delete(String id);

  /// The vendors with their category, and the owner's own categories.
  Future<ExpenseChoices> choices();
}

/// The monthly summary and the items sold most (F7, FR-9.3, D33). Tests replace it with a fake.
abstract class ReportApi {
  /// [month] is YYYY-MM; the text about it is in [language].
  Future<MonthlyReport> month(String month, Language language);

  /// Asks for the text about the month; [MonthlyReport.explanation] has it when it is ready.
  Future<Explanation> explain(String month, Language language);

  /// The month as a file for the CA; null while the PDF is still being made.
  Future<Uint8List?> file(String month, Language language, ReportFormat format);
  Future<Insights> insights();
}

/// AI capture (F1, D18 to D21): a voice note, photo or typed note becomes a draft bill. Tests replace it with a fake.
abstract class CaptureApi {
  /// A link to put a voice note or photo straight into storage (D20).
  Future<Upload> upload(UploadKind kind, String contentType, int size);

  /// Puts the file to [upload]'s link with exactly its headers, never the sign-in token.
  Future<void> putFile(Upload upload, Uint8List bytes);

  /// [idempotencyKey] is made once per capture, so a retry never reads the bill twice.
  Future<Capture> create(String idempotencyKey, CaptureCreate capture);
  Future<Capture> get(String id);

  /// The bill photo of capture [id] (D30).
  Future<Uint8List> photo(String id);

  /// The business's AI captures today (D19).
  Future<AiUsage> usage();
}

/// The staff-only Agent runs page (D10, D23). Tests replace it with a fake.
abstract class AgentRunsApi {
  /// Tries of every business, newest first; [query] is part of the business's name.
  Future<AgentRunPage> runs({required AgentRunFilter show, String? query, int offset = 0});

  /// The whole run the try [id] belongs to.
  Future<AgentRunDetail> run(String id);
}

/// A free server that slept takes about a minute to answer (D37).
const _patience = Duration(seconds: 90);

InvoicepalApi _client(AuthService auth) => InvoicepalApi(
      dio: Dio(BaseOptions(baseUrl: AppConfig.apiBaseUrl, connectTimeout: _patience, receiveTimeout: _patience)),
      interceptors: [_FirebaseTokenInterceptor(auth)],
    );

/// Uses the Dart client generated from packages/contract/openapi.yaml.
class GeneratedAccountApi implements AccountApi {
  GeneratedAccountApi(AuthService auth) : _api = _client(auth);
  final InvoicepalApi _api;

  @override
  Future<Session> createSession() => _call(() => _api.getAuthApi().createSession());

  @override
  Future<Session> setUpBusiness(BusinessSetup setup) =>
      _call(() => _api.getBusinessApi().setUpBusiness(businessSetup: setup));

  @override
  Future<Business> updateBusiness(BusinessUpdate change) =>
      _call(() => _api.getBusinessApi().updateBusiness(businessUpdate: change));

  @override
  Future<Uint8List> exportBusiness() => _call(() => _api.getBusinessApi().exportBusiness());

  @override
  Future<Session> requestDeletion() =>
      _call(() => _api.getAuthApi().requestAccountDeletion(accountDeletion: AccountDeletion((b) => b.confirm = true)));

  @override
  Future<Session> cancelDeletion() => _call(() => _api.getAuthApi().cancelAccountDeletion());
}

class GeneratedMasterApi implements MasterApi {
  GeneratedMasterApi(AuthService auth) : _api = _client(auth).getMastersApi();
  final MastersApi _api;

  @override
  Future<CustomerPage> listCustomers({String? query, bool includeArchived = false, int offset = 0}) =>
      _call(() => _api.listCustomers(q: query, includeArchived: includeArchived, offset: offset));

  @override
  Future<Customer> getCustomer(String id) => _call(() => _api.getCustomer(id: id));

  @override
  Future<Customer> createCustomer(CustomerCreate customer) => _call(() => _api.createCustomer(customerCreate: customer));

  @override
  Future<Customer> saveCustomer(String id, CustomerUpdate customer) =>
      _call(() => _api.updateCustomer(id: id, customerUpdate: customer));

  @override
  Future<ItemPage> listItems({String? query, bool includeArchived = false, bool lowStock = false, int offset = 0}) =>
      _call(() => _api.listItems(q: query, includeArchived: includeArchived, lowStock: lowStock, offset: offset));

  @override
  Future<Item> createItem(ItemCreate item) => _call(() => _api.createItem(itemCreate: item));

  @override
  Future<Item> saveItem(String id, ItemUpdate item) => _call(() => _api.updateItem(id: id, itemUpdate: item));

  @override
  Future<Item> adjustStock(String id, String idempotencyKey, StockAdjust change) =>
      _call(() => _api.adjustStock(id: id, idempotencyKey: idempotencyKey, stockAdjust: change));
}

class GeneratedInvoiceApi implements InvoiceApi {
  GeneratedInvoiceApi(AuthService auth) : _api = _client(auth).getInvoicesApi();
  final InvoicesApi _api;

  @override
  Future<InvoicePage> list({InvoiceStatus? status, String? query, int offset = 0}) =>
      _call(() => _api.listInvoices(status: status, q: query, offset: offset));

  @override
  Future<Invoice> get(String id) => _call(() => _api.getInvoice(id: id));

  @override
  Future<Invoice> create(String idempotencyKey, InvoiceDraft draft) =>
      _call(() => _api.createInvoice(idempotencyKey: idempotencyKey, invoiceDraft: draft));

  @override
  Future<Invoice> save(String id, InvoiceDraft draft) => _call(() => _api.updateInvoice(id: id, invoiceDraft: draft));

  @override
  Future<Invoice> issue(String id, {PaymentMode? paidNow}) => _call(
    () => _api.issueInvoice(
      id: id,
      issueOptions: paidNow == null ? null : IssueOptions((o) => o.paidNow.mode = paidNow),
    ),
  );

  @override
  Future<Invoice> cancel(String id, String? reason) =>
      _call(() => _api.cancelInvoice(id: id, invoiceCancel: InvoiceCancel((b) => b.reason = reason)));

  // The link is public: no token goes with it. 202 means that the PDF is being made.
  @override
  Future<Uint8List?> pdf(ShareLink link) async {
    final page = Uri.parse(link.url);
    try {
      final response = await Dio().getUri<Uint8List>(
        page.replace(path: '${page.path}/pdf'),
        options: Options(responseType: ResponseType.bytes),
      );
      return response.statusCode == 200 ? response.data : null;
    } on DioException catch (e) {
      throw _toApiError(e);
    }
  }

  @override
  Future<ShareLink> share(String id, Language? language) =>
      _call(() => _api.shareInvoice(id: id, invoiceShare: InvoiceShare((b) => b.language = language)));
}

class GeneratedPaymentApi implements PaymentApi {
  GeneratedPaymentApi(AuthService auth) : _api = _client(auth).getPaymentsApi();
  final PaymentsApi _api;

  @override
  Future<LedgerEntry> record(String idempotencyKey, PaymentCreate payment) =>
      _call(() => _api.recordPayment(idempotencyKey: idempotencyKey, paymentCreate: payment));

  @override
  Future<LedgerEntry> addUdhaar(String customerId, String idempotencyKey, UdhaarCreate udhaar) =>
      _call(() => _api.addUdhaar(id: customerId, idempotencyKey: idempotencyKey, udhaarCreate: udhaar));

  @override
  Future<LedgerEntry> voidEntry(String id, String reason) =>
      _call(() => _api.voidLedgerEntry(id: id, ledgerVoid: LedgerVoid((b) => b.reason = reason)));

  @override
  Future<List<LedgerEntry>> invoicePayments(String invoiceId) async =>
      (await _call(() => _api.listInvoicePayments(id: invoiceId))).toList();

  @override
  Future<Ledger> ledger(String customerId) => _call(() => _api.getCustomerLedger(id: customerId));

  @override
  Future<Statement> statement(String customerId, Language? language) =>
      _call(() => _api.shareStatement(id: customerId, invoiceShare: InvoiceShare((b) => b.language = language)));

  @override
  Future<Dashboard> dashboard() => _call(() => _api.getDashboard());
}

class GeneratedReminderApi implements ReminderApi {
  GeneratedReminderApi(AuthService auth) : _api = _client(auth).getRemindersApi();
  final RemindersApi _api;

  @override
  Future<DueReminders> due() => _call(() => _api.listDueReminders());

  @override
  Future<InvoiceReminders> ofInvoice(String invoiceId) => _call(() => _api.getInvoiceReminders(id: invoiceId));

  @override
  Future<InvoiceReminders> change(String invoiceId, ReminderSchedule? own) => _call(
    () => _api.setInvoiceReminders(
      id: invoiceId,
      invoiceReminderChange: InvoiceReminderChange((b) => b.own = own?.toBuilder()),
    ),
  );

  @override
  Future<InvoiceReminders> record(String invoiceId, int daysFromDue, ReminderRecord status) => _call(
    () => _api.recordReminder(
      id: invoiceId,
      reminderAction: ReminderAction(
        (b) => b
          ..daysFromDue = daysFromDue
          ..status = status,
      ),
    ),
  );

  @override
  Future<void> registerDevice(String installationId, Language language) => _call(
    () => _api.registerDevice(
      device: Device(
        (b) => b
          ..installationId = installationId
          ..language = language,
      ),
    ),
  );
}

class GeneratedExpenseApi implements ExpenseApi {
  GeneratedExpenseApi(AuthService auth) : _api = _client(auth).getExpensesApi();
  final ExpensesApi _api;

  @override
  Future<ExpenseMonth> month(String month) => _call(() => _api.listExpenses(month: month));

  @override
  Future<Expense> create(String idempotencyKey, ExpenseFields expense) =>
      _call(() => _api.createExpense(idempotencyKey: idempotencyKey, expenseFields: expense));

  @override
  Future<Expense> save(String id, ExpenseFields expense) =>
      _call(() => _api.updateExpense(id: id, expenseFields: expense));

  // Answers 204 with no body, so there is nothing for _call to return.
  @override
  Future<void> delete(String id) async {
    try {
      await _api.deleteExpense(id: id);
    } on DioException catch (e) {
      throw _toApiError(e);
    }
  }

  @override
  Future<ExpenseChoices> choices() => _call(() => _api.getExpenseChoices());
}

class GeneratedReportApi implements ReportApi {
  GeneratedReportApi(AuthService auth) : _api = _client(auth).getReportsApi();
  final ReportsApi _api;

  @override
  Future<MonthlyReport> month(String month, Language language) =>
      _call(() => _api.getMonthlyReport(month: month, language: language));

  @override
  Future<Explanation> explain(String month, Language language) => _call(
    () => _api.explainMonth(
      explainMonth: ExplainMonth(
        (b) => b
          ..month = month
          ..language = language,
      ),
    ),
  );

  // 202 with no body means that the PDF is being made.
  @override
  Future<Uint8List?> file(String month, Language language, ReportFormat format) async {
    try {
      final response = await _api.getMonthlyReportFile(month: month, language: language, format: format);
      return response.statusCode == 200 ? response.data : null;
    } on DioException catch (e) {
      throw _toApiError(e);
    }
  }

  @override
  Future<Insights> insights() => _call(() => _api.getInsights());
}

class GeneratedCaptureApi implements CaptureApi {
  GeneratedCaptureApi(AuthService auth) : _api = _client(auth).getCapturesApi();
  final CapturesApi _api;
  // A plain client for storage: the Firebase token must not go to the bucket.
  final _storage = Dio();

  @override
  Future<Upload> upload(UploadKind kind, String contentType, int size) => _call(
    () => _api.createUpload(
      uploadCreate: UploadCreate(
        (b) => b
          ..kind = kind
          ..contentType = contentType
          ..size = size,
      ),
    ),
  );

  @override
  Future<void> putFile(Upload upload, Uint8List bytes) async {
    try {
      await _storage.put<void>(upload.uploadUrl, data: bytes, options: Options(headers: upload.headers.toMap()));
    } on DioException {
      throw const ApiError('network');
    }
  }

  @override
  Future<Capture> create(String idempotencyKey, CaptureCreate capture) =>
      _call(() => _api.createCapture(idempotencyKey: idempotencyKey, captureCreate: capture));

  @override
  Future<Capture> get(String id) => _call(() => _api.getCapture(id: id));

  @override
  Future<Uint8List> photo(String id) => _call(() => _api.getCapturePhoto(id: id));

  @override
  Future<AiUsage> usage() => _call(() => _api.getAiUsage());
}

class GeneratedAgentRunsApi implements AgentRunsApi {
  GeneratedAgentRunsApi(AuthService auth) : _api = _client(auth).getStaffApi();
  final StaffApi _api;

  @override
  Future<AgentRunPage> runs({required AgentRunFilter show, String? query, int offset = 0}) =>
      _call(() => _api.listAgentRuns(show_: show, q: query, offset: offset));

  @override
  Future<AgentRunDetail> run(String id) => _call(() => _api.getAgentRun(id: id));
}

Future<T> _call<T>(Future<Response<T>> Function() request) async {
  try {
    final data = (await request()).data;
    if (data == null) throw const ApiError('internal');
    return data;
  } on DioException catch (e) {
    throw _toApiError(e);
  }
}

ApiError _toApiError(DioException e) {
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
