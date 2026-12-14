import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';

import 'api.dart';
import 'auth.dart';
import 'push.dart';
import 'settings.dart';

/// Overridden in main() with the Firebase service, and in tests with a fake.
final authServiceProvider = Provider<AuthService>((ref) => throw UnimplementedError('Override authServiceProvider'));

final accountApiProvider = Provider<AccountApi>((ref) => GeneratedAccountApi(ref.watch(authServiceProvider)));

/// Customers and items. Widget tests replace it with a fake.
final masterApiProvider = Provider<MasterApi>((ref) => GeneratedMasterApi(ref.watch(authServiceProvider)));

final invoiceApiProvider = Provider<InvoiceApi>((ref) => GeneratedInvoiceApi(ref.watch(authServiceProvider)));

/// Counts changes to money owed or paid (D15): payments, udhaar, voids, and issuing or cancelling a bill.
/// Each tab keeps its screens open, so screens that show balances or paid amounts reload when it changes.
class LedgerChanges extends Notifier<int> {
  @override
  int build() => 0;

  void changed() => state++;
}

final ledgerChangesProvider = NotifierProvider<LedgerChanges, int>(LedgerChanges.new);

/// Counts items saved and stock changed by hand (D32), so the dashboard asks for its low-stock figure again.
class StockChanges extends Notifier<int> {
  @override
  int build() => 0;

  void changed() => state++;
}

final stockChangesProvider = NotifierProvider<StockChanges, int>(StockChanges.new);

final paymentApiProvider = Provider<PaymentApi>((ref) => GeneratedPaymentApi(ref.watch(authServiceProvider)));

/// Counts changes to reminders (D25): one sent or skipped, or a schedule or customer changed. Screens that show
/// reminders reload when it changes.
class RemindersChanged extends Notifier<int> {
  @override
  int build() => 0;

  void changed() => state++;
}

final remindersChangedProvider = NotifierProvider<RemindersChanged, int>(RemindersChanged.new);

final reminderApiProvider = Provider<ReminderApi>((ref) => GeneratedReminderApi(ref.watch(authServiceProvider)));

final expenseApiProvider = Provider<ExpenseApi>((ref) => GeneratedExpenseApi(ref.watch(authServiceProvider)));

final reportApiProvider = Provider<ReportApi>((ref) => GeneratedReportApi(ref.watch(authServiceProvider)));

/// AI capture. Widget tests replace it with a fake.
final captureApiProvider = Provider<CaptureApi>((ref) => GeneratedCaptureApi(ref.watch(authServiceProvider)));

/// The staff-only Agent runs page. Widget tests replace it with a fake.
final agentRunsApiProvider = Provider<AgentRunsApi>((ref) => GeneratedAgentRunsApi(ref.watch(authServiceProvider)));

sealed class SessionState {
  const SessionState();
}

/// Firebase is restoring a previous sign-in, or the API is being asked who this is.
class SessionLoading extends SessionState {
  const SessionLoading();
}

class SignedOut extends SessionState {
  const SignedOut();
}

/// Signed in. `session.business` is null until business setup is done.
class SignedIn extends SessionState {
  const SignedIn(this.session);
  final Session session;
}

/// Signed in with Google, but the API could not be reached or refused the session.
class SessionFailed extends SessionState {
  const SessionFailed(this.error);
  final ApiError error;
}

class SessionController extends Notifier<SessionState> {
  StreamSubscription<AuthUser?>? _sub;

  AuthService get _auth => ref.read(authServiceProvider);

  @override
  SessionState build() {
    _sub = _auth.changes().listen(_onAuthChanged);
    ref.onDispose(() => _sub?.cancel());
    return const SessionLoading();
  }

  Future<void> _onAuthChanged(AuthUser? user) async {
    if (user == null) {
      state = const SignedOut();
      return;
    }
    await _loadSession();
  }

  Future<void> _loadSession() async {
    state = const SessionLoading();
    try {
      state = SignedIn(await ref.read(accountApiProvider).createSession());
    } on ApiError catch (e) {
      state = SessionFailed(e);
    }
  }

  /// Opens Google's account chooser. Errors (popup closed, network) are thrown to the screen.
  Future<void> signInWithGoogle() => _auth.signInWithGoogle();

  /// Also turns this device's notifications off (D26), so the next person here does not get this shop's.
  Future<void> signOut() async {
    if (ref.read(notificationsOnProvider)) {
      await ref.read(notificationsOnProvider.notifier).set(false);
      try {
        await ref.read(pushServiceProvider)?.turnOff().timeout(const Duration(seconds: 5));
      } catch (_) {
        // Signing out must work without a connection. A notification names nobody (D26).
      }
    }
    await _auth.signOut();
  }

  Future<void> retry() => _loadSession();

  /// Business setup finished, or the account's deletion was asked for or undone: the API returned the updated session.
  void sessionChanged(Session session) => state = SignedIn(session);

  /// Settings changed the business: the API returned it as saved.
  void businessChanged(Business business) {
    if (state case SignedIn(:final session)) {
      state = SignedIn(session.rebuild((b) => b.business.replace(business)));
    }
  }
}

final sessionProvider = NotifierProvider<SessionController, SessionState>(SessionController.new);
