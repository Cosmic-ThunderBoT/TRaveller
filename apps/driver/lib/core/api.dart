import 'package:dio/dio.dart';
import 'auth_store.dart';
import 'config.dart';

class ApiException implements Exception {
  ApiException(this.status, this.code, this.message, [this.details]);
  final int status;
  final String code;
  final String message;
  final Map<String, dynamic>? details;

  factory ApiException.from(DioException e) {
    final data = e.response?.data;
    if (data is Map && data['error'] is Map) {
      final err = (data['error'] as Map).cast<String, dynamic>();
      return ApiException(e.response?.statusCode ?? 0, '${err['code']}', '${err['message']}',
          err['details'] is Map ? (err['details'] as Map).cast<String, dynamic>() : null);
    }
    if (e.type == DioExceptionType.connectionError || e.type == DioExceptionType.connectionTimeout ||
        e.type == DioExceptionType.receiveTimeout || e.type == DioExceptionType.sendTimeout) {
      return ApiException(0, 'offline', 'Cannot reach the server. Check your connection and try again');
    }
    return ApiException(e.response?.statusCode ?? 0, 'unknown', 'Something went wrong. Try again');
  }

  @override
  String toString() => message;
}

String errText(Object e) => e is ApiException ? e.message : 'Something went wrong. Try again';

const _publicPaths = {'/auth/login', '/auth/register', '/auth/refresh', '/auth/forgot', '/auth/reset', '/auth/logout'};

class Api {
  Api(this.auth)
      : dio = Dio(BaseOptions(
          baseUrl: AppConfig.apiUrl,
          connectTimeout: const Duration(seconds: 12),
          receiveTimeout: const Duration(seconds: 25),
          contentType: 'application/json',
        )) {
    dio.interceptors.add(InterceptorsWrapper(
      onRequest: (o, h) {
        final t = auth.accessToken;
        if (t != null && !_publicPaths.contains(o.path)) o.headers['Authorization'] = 'Bearer $t';
        h.next(o);
      },
      onError: (e, h) async {
        final req = e.requestOptions;
        final retry = e.response?.statusCode == 401 &&
            req.extra['retried'] != true &&
            auth.refreshToken != null &&
            !_publicPaths.contains(req.path);
        if (retry && await auth.refresh()) {
          req.extra['retried'] = true;
          req.headers['Authorization'] = 'Bearer ${auth.accessToken}';
          try {
            return h.resolve(await dio.fetch(req));
          } on DioException catch (e2) {
            return h.next(e2);
          }
        }
        h.next(e);
      },
    ));
  }

  final AuthStore auth;
  final Dio dio;

  Future<Map<String, dynamic>> _go(Future<Response<dynamic>> Function() call) async {
    try {
      final r = await call();
      return (r.data as Map).cast<String, dynamic>();
    } on DioException catch (e) {
      throw ApiException.from(e);
    }
  }

  Future<Map<String, dynamic>> get(String path, {Map<String, dynamic>? query}) =>
      _go(() => dio.get(path, queryParameters: query));
  Future<Map<String, dynamic>> post(String path, {Object? body, Map<String, String>? headers}) =>
      _go(() => dio.post(path, data: body ?? {}, options: Options(headers: headers)));
  Future<Map<String, dynamic>> put(String path, {Object? body}) => _go(() => dio.put(path, data: body ?? {}));
  Future<Map<String, dynamic>> patch(String path, {Object? body}) => _go(() => dio.patch(path, data: body ?? {}));
  Future<Map<String, dynamic>> delete(String path) => _go(() => dio.delete(path));
}
