import 'dart:async';
import 'package:socket_io_client/socket_io_client.dart' as io;
import 'config.dart';

/// Socket.IO client. Streams: seat availability, live bus position, and new notifications.
class RealtimeService {
  io.Socket? _socket;
  final _rooms = <String>{};

  final _seats = StreamController<Map<String, dynamic>>.broadcast();
  final _bus = StreamController<Map<String, dynamic>>.broadcast();
  final _notes = StreamController<Map<String, dynamic>>.broadcast();
  final _tracking = StreamController<Map<String, dynamic>>.broadcast();
  final _state = StreamController<bool>.broadcast();
  bool connected = false;

  Stream<Map<String, dynamic>> get seatUpdates => _seats.stream;
  Stream<Map<String, dynamic>> get busLocations => _bus.stream;
  Stream<Map<String, dynamic>> get notifications => _notes.stream;

  /// GPS sharing of a watched trip switched on or off by an admin.
  Stream<Map<String, dynamic>> get trackingStatus => _tracking.stream;
  Stream<bool> get connection => _state.stream;

  Map<String, dynamic> _asMap(dynamic d) => d is Map ? d.cast<String, dynamic>() : <String, dynamic>{};

  void connect(String accessToken) {
    disconnect();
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
    s.on('seat:update', (d) => _seats.add(_asMap(d)));
    s.on('bus:location', (d) => _bus.add(_asMap(d)));
    s.on('notification', (d) => _notes.add(_asMap(d)));
    s.on('tracking:status', (d) => _tracking.add(_asMap(d)));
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
    connected = false;
  }

  void dispose() {
    disconnect();
    _seats.close();
    _bus.close();
    _notes.close();
    _tracking.close();
    _state.close();
  }
}
