import 'dart:async';
import 'package:socket_io_client/socket_io_client.dart' as io;
import 'config.dart';

/// Socket.IO link to the backend. The driver is in its own user room automatically and joins the trip room
/// to receive the same live ETA passengers see.
/// Events in: tracking:status (admin switched GPS sharing), trip:status (trip finished on arrival), bus:location.
class RealtimeService {
  io.Socket? _socket;
  final _rooms = <String>{};
  String? _token;

  final _tracking = StreamController<Map<String, dynamic>>.broadcast();
  final _tripStatus = StreamController<Map<String, dynamic>>.broadcast();
  final _bus = StreamController<Map<String, dynamic>>.broadcast();
  final _state = StreamController<bool>.broadcast();
  bool connected = false;

  Stream<Map<String, dynamic>> get trackingStatus => _tracking.stream;
  Stream<Map<String, dynamic>> get tripStatus => _tripStatus.stream;
  Stream<Map<String, dynamic>> get busLocations => _bus.stream;
  Stream<bool> get connection => _state.stream;

  Map<String, dynamic> _asMap(dynamic d) => d is Map ? d.cast<String, dynamic>() : <String, dynamic>{};

  void connect(String accessToken) {
    if (_socket != null && _token == accessToken) return;
    disconnect();
    _token = accessToken;
    final s = io.io(
      AppConfig.apiUrl,
      io.OptionBuilder().setTransports(['websocket']).setAuth({'token': accessToken}).enableReconnection().disableAutoConnect().build(),
    );
    s.onConnect((_) {
      connected = true;
      _state.add(true);
      for (final r in _rooms) {
        s.emit('trip:join', r);
      }
    });
    s.onDisconnect((_) {
      connected = false;
      _state.add(false);
    });
    s.on('tracking:status', (d) => _tracking.add(_asMap(d)));
    s.on('trip:status', (d) => _tripStatus.add(_asMap(d)));
    s.on('bus:location', (d) => _bus.add(_asMap(d)));
    s.connect();
    _socket = s;
  }

  void joinTrip(String tripId) {
    _rooms.add(tripId);
    if (connected) _socket?.emit('trip:join', tripId);
  }

  void leaveTrip(String tripId) {
    _rooms.remove(tripId);
    if (connected) _socket?.emit('trip:leave', tripId);
  }

  void disconnect() {
    _socket?.dispose();
    _socket = null;
    _token = null;
    connected = false;
  }

  void dispose() {
    disconnect();
    _tracking.close();
    _tripStatus.close();
    _bus.close();
    _state.close();
  }
}
