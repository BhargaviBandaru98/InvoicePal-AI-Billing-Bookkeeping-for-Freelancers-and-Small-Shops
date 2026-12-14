import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'config.dart';

/// Notifications on this device, through Firebase (D26). Widget tests replace it with a fake.
abstract class PushService {
  /// Whether the owner has allowed them; never asks.
  Future<bool> allowed();

  /// Asks the owner if needed and registers the device. Returns its installation ID, null when not allowed.
  Future<String?> turnOn();

  /// Ends the registration at Firebase; the server then forgets the device by itself.
  Future<void> turnOff();
}

/// Null where notifications cannot work: see [FirebasePushService.start]. Overridden in main().
final pushServiceProvider = Provider<PushService?>((ref) => null);

class FirebasePushService implements PushService {
  FirebasePushService._(this._messaging);
  final FirebaseMessaging _messaging;

  /// Null with the sign-in emulator (Firebase has none for notifications), without the key, outside the web
  /// (Android and iOS come later), and in a browser that cannot show them.
  static Future<FirebasePushService?> start() async {
    if (!kIsWeb || AppConfig.authEmulator.isNotEmpty || AppConfig.firebaseVapidKey.isEmpty) return null;
    try {
      final messaging = FirebaseMessaging.instance;
      return await messaging.isSupported() ? FirebasePushService._(messaging) : null;
    } catch (_) {
      return null; // The app works without them.
    }
  }

  @override
  Future<bool> allowed() async => _isAllowed(await _messaging.getNotificationSettings());

  static bool _isAllowed(NotificationSettings settings) =>
      settings.authorizationStatus == AuthorizationStatus.authorized;

  @override
  Future<String?> turnOn() async {
    if (!_isAllowed(await _messaging.requestPermission())) return null;
    // The ID arrives on this stream, which must have a listener before register().
    final id = _messaging.onRegistered.first;
    await _messaging.register(vapidKey: AppConfig.firebaseVapidKey);
    return id.timeout(const Duration(seconds: 15));
  }

  @override
  Future<void> turnOff() => _messaging.unregister();
}
