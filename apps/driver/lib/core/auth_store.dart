import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'api.dart';
import 'config.dart';

/// Sign-in for drivers. Only accounts with role "driver" are let in; the server also checks
/// that the account is linked to an approved driver on every request.
class AuthStore extends ChangeNotifier {
  AuthStore()
      : _raw = Dio(BaseOptions(
          baseUrl: AppConfig.apiUrl,
          connectTimeout: const Duration(seconds: 12),
          receiveTimeout: const Duration(seconds: 25),
          contentType: 'application/json',
        ));

  final Dio _raw;
  final _storage = const FlutterSecureStorage();

  String? accessToken;
  String? refreshToken;
  Map<String, dynamic>? user;
  bool booting = true;
  Future<bool>? _refreshing;

  bool get signedIn => accessToken != null && user != null;
  String get name => '${user?['name'] ?? ''}';

  Future<void> boot() async {
    try {
      refreshToken = await _storage.read(key: 'driver_refresh_token');
      if (refreshToken != null) await refresh();
    } catch (_) {/* start signed out */}
    booting = false;
    notifyListeners();
  }

  /// One refresh at a time, so parallel 401s share a single call. Refresh tokens work once.
  Future<bool> refresh() => _refreshing ??= _doRefresh().whenComplete(() => _refreshing = null);

  Future<bool> _doRefresh() async {
    final rt = refreshToken;
    if (rt == null) return false;
    try {
      final r = await _raw.post('/auth/refresh', data: {'refresh_token': rt});
      await _apply((r.data as Map).cast<String, dynamic>());
      return true;
    } on DioException catch (e) {
      if (e.response?.statusCode == 401) await _clear();
      return false;
    }
  }

  Future<void> _apply(Map<String, dynamic> d) async {
    final u = (d['user'] as Map).cast<String, dynamic>();
    if (u['role'] != 'driver') {
      await _clear();
      throw ApiException(403, 'not_driver', 'This account is not a driver account. Use the Traveller passenger app instead');
    }
    accessToken = d['access_token'] as String?;
    refreshToken = d['refresh_token'] as String?;
    user = u;
    if (refreshToken != null) await _storage.write(key: 'driver_refresh_token', value: refreshToken);
    notifyListeners();
  }

  Future<void> login(String identifier, String password) async {
    try {
      final r = await _raw.post('/auth/login', data: {'identifier': identifier, 'password': password});
      await _apply((r.data as Map).cast<String, dynamic>());
    } on DioException catch (e) {
      throw ApiException.from(e);
    }
  }

  Future<void> logout() async {
    final rt = refreshToken;
    if (rt != null) {
      try {
        await _raw.post('/auth/logout', data: {'refresh_token': rt});
      } catch (_) {/* sign out locally anyway */}
    }
    await _clear();
  }

  Future<void> _clear() async {
    accessToken = null;
    refreshToken = null;
    user = null;
    await _storage.delete(key: 'driver_refresh_token');
    notifyListeners();
  }
}
