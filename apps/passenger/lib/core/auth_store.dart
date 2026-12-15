import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'api.dart';
import 'config.dart';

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

  /// Codes returned by a development server. Shown only in debug builds.
  Map<String, dynamic>? devOtp;

  Future<bool>? _refreshing;

  bool get signedIn => accessToken != null && user != null;
  bool get verified => user != null && user!['email_verified'] == true && user!['phone_verified'] == true;
  String get userId => '${user?['id']}';
  String get name => '${user?['name'] ?? ''}';
  Map<String, dynamic>? get home {
    final h = user == null ? null : user!['home'];
    return h is Map ? h.cast<String, dynamic>() : null;
  }

  Future<void> boot() async {
    try {
      refreshToken = await _storage.read(key: 'refresh_token');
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
    accessToken = d['access_token'] as String?;
    refreshToken = d['refresh_token'] as String?;
    user = (d['user'] as Map).cast<String, dynamic>();
    if (refreshToken != null) await _storage.write(key: 'refresh_token', value: refreshToken);
    notifyListeners();
  }

  Future<Map<String, dynamic>> _publicPost(String path, Map<String, dynamic> body) async {
    try {
      final r = await _raw.post(path, data: body);
      return (r.data as Map).cast<String, dynamic>();
    } on DioException catch (e) {
      throw ApiException.from(e);
    }
  }

  Future<void> login(String identifier, String password) async {
    final d = await _publicPost('/auth/login', {'identifier': identifier, 'password': password});
    devOtp = null;
    await _apply(d);
  }

  Future<void> register({required String name, required String email, required String phone, required String password}) async {
    final d = await _publicPost('/auth/register', {'name': name, 'email': email, 'phone': phone, 'password': password});
    devOtp = d['dev_otp'] is Map ? (d['dev_otp'] as Map).cast<String, dynamic>() : null;
    await _apply(d);
  }

  Future<void> forgot(String email) async {
    final d = await _publicPost('/auth/forgot', {'email': email});
    devOtp = d['dev_otp'] != null ? {'reset': d['dev_otp']} : null;
    notifyListeners();
  }

  Future<void> reset(String email, String code, String password) async {
    await _publicPost('/auth/reset', {'email': email, 'code': code, 'password': password});
  }

  void updateUser(Map<String, dynamic> u) {
    user = u;
    notifyListeners();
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
    devOtp = null;
    await _storage.delete(key: 'refresh_token');
    notifyListeners();
  }
}
