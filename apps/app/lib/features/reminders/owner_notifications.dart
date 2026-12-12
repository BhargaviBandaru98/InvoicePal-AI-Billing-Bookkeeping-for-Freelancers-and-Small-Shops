import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';

import '../../core/push.dart';
import '../../core/session.dart';
import '../../core/settings.dart';

/// Whether this device tells the owner that reminders are waiting (FR-4.2, D26).
class OwnerNotifications extends AsyncNotifier<bool> {
  Language get _language => Language.valueOf(ref.read(settingsProvider).locale?.languageCode ?? 'en');

  /// Saves the device again each time the app opens, the shop or the language changes: its ID can change, and the
  /// server may have forgotten it.
  @override
  Future<bool> build() async {
    final push = ref.watch(pushServiceProvider);
    ref.watch(settingsProvider.select((s) => s.locale));
    final business = ref.watch(sessionProvider.select((s) => s is SignedIn ? s.session.business?.id : null));
    if (push == null || business == null || !ref.read(notificationsOnProvider)) return false;
    if (!await push.allowed()) return false;
    try {
      await _register(push);
    } catch (_) {
      // Offline, or Firebase is down: the device saved last time still works.
    }
    return true;
  }

  Future<bool> _register(PushService push) async {
    final id = await push.turnOn();
    if (id == null) return false;
    await ref.read(reminderApiProvider).registerDevice(id, _language);
    return true;
  }

  /// Returns false when the owner or the browser did not allow them. Other failures are thrown to the screen.
  Future<bool> turnOn() async {
    if (!await _register(ref.read(pushServiceProvider)!)) return false;
    await ref.read(notificationsOnProvider.notifier).set(true);
    state = const AsyncData(true);
    return true;
  }

  Future<void> turnOff() async {
    await ref.read(pushServiceProvider)!.turnOff();
    await ref.read(notificationsOnProvider.notifier).set(false);
    state = const AsyncData(false);
  }
}

final ownerNotificationsProvider = AsyncNotifierProvider<OwnerNotifications, bool>(OwnerNotifications.new);
