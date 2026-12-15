import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'api.dart';
import 'config.dart';
import 'fix_buffer.dart';
import 'realtime.dart';

/// What the driver sees about location sharing. Kept apart on purpose:
/// [disabledByAdmin] is the server's switch; [gpsOff] and [noPermission] are this phone; [offline] is the network.
enum ShareState { idle, starting, live, offline, gpsOff, noPermission, disabledByAdmin, ended }

/// Runs during a trip: reads the phone's GPS, saves every fix to the offline buffer first, and sends the buffer
/// to the server oldest first. Obeys the server's GPS-sharing switch, which arrives over Socket.IO and in
/// every positions reply. On Android a foreground service notification keeps it running with the screen off.
class TrackingService extends ChangeNotifier {
  TrackingService(this.api, this.realtime, {FixBuffer? buffer}) : buffer = buffer ?? FixBuffer(PrefsBufferStore()) {
    _trackSub = realtime.trackingStatus.listen((m) {
      if (m['trip_id'] == tripId) _applyServerSwitch(m['enabled'] != false);
    });
    _tripSub = realtime.tripStatus.listen((m) {
      if (m['trip_id'] == tripId && m['status'] == 'completed') _ended();
    });
  }

  final Api api;
  final RealtimeService realtime;
  final FixBuffer buffer;

  String? tripId;
  ShareState state = ShareState.idle;
  bool serverEnabled = true;
  Position? lastPosition;
  DateTime? lastSentOk;
  int pending = 0;
  String? message;

  StreamSubscription<Position>? _posSub;
  StreamSubscription<ServiceStatus>? _svcSub;
  StreamSubscription<Map<String, dynamic>>? _trackSub;
  StreamSubscription<Map<String, dynamic>>? _tripSub;
  Timer? _tick;
  Timer? _pollSwitch;
  bool _flushing = false;
  DateTime? _lastQueuedAt;
  String? _reportedDevice;

  bool get running => tripId != null && state != ShareState.ended && state != ShareState.idle;

  void _set(ShareState s, [String? msg]) {
    state = s;
    message = msg;
    notifyListeners();
  }

  /// Checks that location is on and allowed, asking the driver if needed. Returns a problem to show, or null.
  Future<String?> ensurePermission() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      return 'Location is turned off on this phone. Turn it on to start the trip.';
    }
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
    if (p == LocationPermission.denied) return 'The app needs location permission to share where the bus is.';
    if (p == LocationPermission.deniedForever) return 'Location permission is blocked. Allow it for this app in the phone settings.';
    return null;
  }

  LocationSettings _settings() {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      return AndroidSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: AppConfig.distanceFilterMeters,
        intervalDuration: const Duration(seconds: 5),
        foregroundNotificationConfig: ForegroundNotificationConfig(
          notificationTitle: 'TRaveller trip running',
          notificationText: 'Sharing the bus location with passengers',
          enableWakeLock: true,
          setOngoing: true,
        ),
      );
    }
    if (!kIsWeb && (defaultTargetPlatform == TargetPlatform.iOS || defaultTargetPlatform == TargetPlatform.macOS)) {
      return AppleSettings(
        accuracy: LocationAccuracy.high,
        activityType: ActivityType.automotiveNavigation,
        distanceFilter: AppConfig.distanceFilterMeters,
        pauseLocationUpdatesAutomatically: false,
        showBackgroundLocationIndicator: true,
        allowBackgroundLocationUpdates: true,
      );
    }
    return const LocationSettings(accuracy: LocationAccuracy.high, distanceFilter: AppConfig.distanceFilterMeters);
  }

  /// Starts sharing for a running trip. Safe to call again for the same trip (for example after the app restarts).
  Future<void> start(String id) async {
    if (tripId == id && running) return;
    if (tripId != null && tripId != id) await stop();
    tripId = id;
    serverEnabled = true;
    _set(ShareState.starting, 'Getting your location...');
    await buffer.load();
    pending = buffer.countFor(id);
    realtime.joinTrip(id);
    try {
      // Tells us the moment the driver turns location off or on. Not available in a web browser.
      _svcSub ??= Geolocator.getServiceStatusStream().listen((s) {
        if (tripId == null || state == ShareState.ended) return;
        if (s == ServiceStatus.disabled) {
          _set(ShareState.gpsOff, 'Location is turned off on this phone.');
          _report('gps_off');
        } else if (serverEnabled) {
          _set(ShareState.starting, 'Getting your location...');
          _openStream();
        }
      }, onError: (_) {});
    } catch (_) {/* not supported on this platform */}
    final problem = await ensurePermission();
    if (problem != null) {
      final off = problem.startsWith('Location is turned off');
      _set(off ? ShareState.gpsOff : ShareState.noPermission, problem);
      _report(off ? 'gps_off' : 'no_permission');
    } else {
      _openStream();
    }
    _tick?.cancel();
    _tick = Timer.periodic(const Duration(seconds: AppConfig.sendEverySeconds), (_) => _onTick());
    unawaited(flush());
  }

  void _openStream() {
    if (!serverEnabled || tripId == null) return;
    _posSub?.cancel();
    _posSub = Geolocator.getPositionStream(locationSettings: _settings()).listen(
      (p) {
        lastPosition = p;
        if (state == ShareState.starting || state == ShareState.gpsOff || state == ShareState.noPermission) {
          _set(ShareState.live);
          _report('ok');
        } else {
          notifyListeners();
        }
      },
      onError: (Object e) {
        if (e is LocationServiceDisabledException) {
          _set(ShareState.gpsOff, 'Location is turned off on this phone.');
          _report('gps_off');
        } else if (e is PermissionDeniedException) {
          _set(ShareState.noPermission, 'Location permission was taken away.');
          _report('no_permission');
        }
      },
    );
  }

  /// Every few seconds: queue the newest fix (if there is a new one), then try to send everything waiting.
  Future<void> _onTick() async {
    final id = tripId;
    final p = lastPosition;
    if (id == null || !serverEnabled) return;
    final fresh = p != null && DateTime.now().difference(p.timestamp).inSeconds <= 30;
    final isNew = p != null && (_lastQueuedAt == null || p.timestamp.isAfter(_lastQueuedAt!));
    if (p != null && fresh && isNew) {
      await buffer.add(Fix(
        clientId: newClientId(),
        tripId: id,
        lat: p.latitude,
        lng: p.longitude,
        recordedAt: p.timestamp.toUtc(), // the time the phone took the fix, kept even if it is sent late
        speedKmh: p.speed >= 0 ? p.speed * 3.6 : null,
        headingDeg: p.heading > 0 && p.heading <= 360 ? p.heading : null,
        accuracyM: p.accuracy >= 0 ? p.accuracy : null,
      ));
      _lastQueuedAt = p.timestamp;
    } else if (!fresh && state == ShareState.live) {
      // No new fix for 30 s (tunnel, indoors, weak signal). Say so rather than pretend.
      _set(ShareState.starting, 'Waiting for a GPS signal. Move to open sky if this lasts.');
    }
    pending = buffer.countFor(id);
    await flush();
  }

  /// Sends waiting fixes, oldest first, in batches. Deletes each fix the server acknowledges.
  Future<void> flush() async {
    if (_flushing) return;
    _flushing = true;
    try {
      for (final id in {...buffer.tripIds}) {
        for (var round = 0; round < 20; round++) {
          final batch = await buffer.oldest(id, AppConfig.batchSize);
          if (batch.isEmpty) break;
          final r = await api.post('/driver/trips/$id/positions', body: {'fixes': batch.map((f) => f.toApi()).toList()});
          final acked = ((r['acked'] as List?) ?? const []).map((e) => '$e');
          await buffer.remove(acked);
          if (id == tripId) {
            lastSentOk = DateTime.now();
            if (r['trip_status'] == 'completed' || r['trip_status'] == 'cancelled') {
              _ended();
            } else {
              _applyServerSwitch(r['tracking_enabled'] != false);
              if (state == ShareState.offline) _set(serverEnabled ? ShareState.live : ShareState.disabledByAdmin);
            }
          }
          if (acked.isEmpty) break; // nothing taken now (trip not started yet): try again later
        }
      }
    } on ApiException catch (e) {
      if (e.code == 'offline') {
        if (tripId != null && state != ShareState.disabledByAdmin && state != ShareState.ended) {
          _set(ShareState.offline, 'No internet. Locations are saved on this phone and will be sent when the connection is back.');
        }
      } else if (e.code == 'not_your_trip' || e.code == 'not_found') {
        // This trip was reassigned or removed: its saved fixes will never be accepted.
        for (final id in {...buffer.tripIds}) {
          if (id != tripId) continue;
          await buffer.clearTrip(id);
        }
        if (tripId != null) _ended('This trip is no longer assigned to you.');
      } else if (e.status == 422) {
        // A malformed fix would block the queue forever, so the oldest batch is dropped.
        final id = tripId;
        if (id != null) await buffer.remove((await buffer.oldest(id, AppConfig.batchSize)).map((f) => f.clientId));
      }
    } catch (_) {/* try again on the next tick */} finally {
      _flushing = false;
      if (tripId != null) {
        pending = buffer.countFor(tripId!);
        notifyListeners();
      }
    }
  }

  void _applyServerSwitch(bool enabled) {
    if (enabled == serverEnabled) return;
    serverEnabled = enabled;
    if (!enabled) {
      // Sharing switched off by an admin: stop reading GPS (also saves battery), keep checking for the switch back on.
      _posSub?.cancel();
      _posSub = null;
      _set(ShareState.disabledByAdmin, 'An admin has turned off GPS sharing for this trip.');
      _pollSwitch?.cancel();
      _pollSwitch = Timer.periodic(const Duration(seconds: 15), (_) => _checkSwitch());
    } else {
      _pollSwitch?.cancel();
      _pollSwitch = null;
      if (state == ShareState.disabledByAdmin) _set(ShareState.starting, 'GPS sharing is back on.');
      _openStream();
    }
  }

  /// Fallback for when the socket misses the switch: ask the server.
  Future<void> _checkSwitch() async {
    final id = tripId;
    if (id == null) return;
    try {
      final r = await api.get('/driver/trips/$id');
      final trip = (r['trip'] as Map).cast<String, dynamic>();
      if (trip['status'] != 'active') {
        _ended();
        return;
      }
      _applyServerSwitch(trip['tracking_enabled'] != false);
    } catch (_) {/* offline: try again later */}
  }

  Future<void> _report(String deviceState) async {
    final id = tripId;
    if (id == null || _reportedDevice == deviceState) return;
    try {
      await api.post('/driver/trips/$id/device', body: {'state': deviceState});
      _reportedDevice = deviceState;
    } catch (_) {/* offline: the server will see it from the missing fixes */}
  }

  void _ended([String? why]) {
    if (state == ShareState.ended) return;
    _posSub?.cancel();
    _posSub = null;
    _tick?.cancel();
    _pollSwitch?.cancel();
    _set(ShareState.ended, why ?? 'This trip has finished.');
    // Saved fixes of the finished trip are still sent: the server keeps those taken before the end as history.
    Future<void>.delayed(const Duration(seconds: 3), flush);
  }

  /// Ends the trip on the server after sending what is waiting. Throws if the server cannot be reached.
  Future<void> endTrip() async {
    final id = tripId;
    if (id == null) return;
    await flush();
    await api.post('/driver/trips/$id/end');
    _ended();
    realtime.leaveTrip(id);
  }

  /// Stops reading GPS (for example when signing out). Saved fixes stay on the phone and are sent later.
  Future<void> stop() async {
    _posSub?.cancel();
    _posSub = null;
    _tick?.cancel();
    _pollSwitch?.cancel();
    if (tripId != null) realtime.leaveTrip(tripId!);
    tripId = null;
    _reportedDevice = null;
    _lastQueuedAt = null;
    lastPosition = null;
    _set(ShareState.idle);
  }

  @override
  void dispose() {
    _posSub?.cancel();
    _svcSub?.cancel();
    _trackSub?.cancel();
    _tripSub?.cancel();
    _tick?.cancel();
    _pollSwitch?.cancel();
    super.dispose();
  }
}
