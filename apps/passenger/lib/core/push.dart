import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'api.dart';

@pragma('vm:entry-point')
Future<void> firebaseBackgroundHandler(RemoteMessage message) async {
  await Firebase.initializeApp();
}

/// Push notifications through FCM. If Firebase is not configured yet (no google-services.json),
/// the app still runs: in-app notifications keep working through the socket and the inbox.
class PushService {
  bool ready = false;

  Future<void> init() async {
    try {
      await Firebase.initializeApp();
      FirebaseMessaging.onBackgroundMessage(firebaseBackgroundHandler);
      await FirebaseMessaging.instance.requestPermission();
      ready = true;
    } catch (e) {
      debugPrint('Push disabled: $e');
    }
  }

  /// Call after sign in. Sends the device token to the server and keeps it fresh.
  Future<void> register(Api api) async {
    if (!ready) return;
    try {
      final token = await FirebaseMessaging.instance.getToken();
      if (token != null) await api.put('/me/device', body: {'fcm_token': token});
      FirebaseMessaging.instance.onTokenRefresh.listen((t) {
        api.put('/me/device', body: {'fcm_token': t}).catchError((_) => <String, dynamic>{});
      });
    } catch (e) {
      debugPrint('Could not register push token: $e');
    }
  }
}
