import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import '../core/brand_art.dart';
import '../core/theme.dart';

/// Traveller loading screen. Two buses cross on a diagonal road: the yellow bus climbs from the
/// bottom-left corner to the top-right, the teal bus comes down the other way. They pass in
/// separate lanes near the centre, drive off the far corners, and the crossing repeats.
///
/// The screen stays up while the app is loading ([ready] is false). Once [ready] is true it waits
/// for the current crossing to end, so no bus is cut off, then calls [onFinished] once. It also
/// shows at least one full crossing. Skip ends it at once. With "reduce motion" on, the buses are
/// parked and nothing moves.
class LoadingScreen extends StatefulWidget {
  const LoadingScreen({super.key, this.ready = true, this.onFinished, this.tagline = 'Your journey starts here...'});
  final bool ready;
  final VoidCallback? onFinished;
  final String tagline;

  @override
  State<LoadingScreen> createState() => _LoadingScreenState();
}

class _LoadingScreenState extends State<LoadingScreen> with SingleTickerProviderStateMixin {
  static const double period = 3.6; // seconds for one crossing

  final ValueNotifier<double> _t = ValueNotifier<double>(0);
  late final Ticker _ticker = createTicker(_onTick);
  Timer? _reducedTimer;
  int _lastCycle = 0;
  bool _finished = false;
  bool _reduced = false;

  void _onTick(Duration d) {
    if (_finished) return;
    final s = d.inMicroseconds / 1e6;
    _t.value = s;
    final cycle = (s / period).floor();
    // At the end of a crossing both buses are off screen, which is the clean moment to leave
    if (cycle > _lastCycle) {
      _lastCycle = cycle;
      if (cycle >= 1 && widget.ready) _finish();
    }
  }

  void _finish() {
    if (_finished) return;
    _finished = true;
    _ticker.stop(); // freeze the scene so nothing new drives in while the screen fades out
    widget.onFinished?.call();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _reduced = MediaQuery.of(context).disableAnimations;
    if (_reduced) {
      _ticker.stop();
      _reducedTimer ??= Timer(const Duration(milliseconds: 1200), _checkReduced);
    } else if (!_ticker.isActive && !_finished) {
      _ticker.start();
    }
  }

  void _checkReduced() {
    if (!mounted || _finished) return;
    if (widget.ready) {
      _finish();
    } else {
      _reducedTimer = Timer(const Duration(milliseconds: 300), _checkReduced);
    }
  }

  @override
  void dispose() {
    _reducedTimer?.cancel();
    _ticker.dispose();
    _t.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Traveller. Loading.',
      liveRegion: true,
      child: Scaffold(
        backgroundColor: Brand.skyB,
        body: LayoutBuilder(builder: (context, box) {
          final w = box.maxWidth, h = box.maxHeight;
          final safeTop = MediaQuery.of(context).padding.top;
          final nameSize = clampD(math.min(w, h) * 0.085, 34, 54);
          return Stack(children: [
            Positioned.fill(
              child: DecoratedBox(
                decoration: const BoxDecoration(
                  gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Brand.skyA, Brand.skyB], stops: [0, 0.75]),
                ),
              ),
            ),
            Positioned.fill(child: RepaintBoundary(child: CustomPaint(painter: _ScenePainter(_t, _reduced)))),
            Positioned(
              top: clampD(h * 0.08, 36, 96) + safeTop,
              left: 0,
              right: 0,
              child: ExcludeSemantics(
                child: ValueListenableBuilder<double>(
                  valueListenable: _t,
                  builder: (context, sec, _) {
                    // The brand block eases in, and the bar fills over the first crossing
                    final e = _reduced ? 1.0 : Curves.easeOutCubic.transform((sec / 0.7).clamp(0.0, 1.0));
                    final f = _reduced ? 1.0 : const Cubic(0.45, 0.05, 0.55, 0.95).transform((sec / period).clamp(0.0, 1.0));
                    final barW = math.min(220.0, w * 0.6);
                    return Opacity(
                      opacity: e,
                      child: Transform.translate(
                        offset: Offset(0, (1 - e) * 14),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 20),
                          child: Column(mainAxisSize: MainAxisSize.min, children: [
                            Row(mainAxisSize: MainAxisSize.min, children: [
                              LogoMark(size: clampD(nameSize * 1.05, 40, 56)),
                              const SizedBox(width: 12),
                              Text('Traveller', style: display(size: nameSize, letterSpacing: -1.4)),
                            ]),
                            const SizedBox(height: 10),
                            Text(widget.tagline, textAlign: TextAlign.center, style: TextStyle(fontSize: clampD(math.min(w, h) * 0.04, 15.5, 18.4), color: Brand.muted)),
                            const SizedBox(height: 16),
                            Container(
                              width: barW,
                              height: 5,
                              decoration: BoxDecoration(color: const Color(0x2614202A), borderRadius: BorderRadius.circular(99)),
                              alignment: Alignment.centerLeft,
                              child: Container(width: barW * f, decoration: BoxDecoration(color: Brand.route, borderRadius: BorderRadius.circular(99))),
                            ),
                          ]),
                        ),
                      ),
                    );
                  },
                ),
              ),
            ),
            Positioned(
              right: 16,
              top: 16 + safeTop,
              child: Semantics(
                button: true,
                label: 'Skip intro',
                child: GestureDetector(
                  onTap: _finish,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                    decoration: BoxDecoration(
                      color: const Color(0x99FFFFFF),
                      border: Border.all(color: const Color(0x5914202A), width: 1.5),
                      borderRadius: BorderRadius.circular(99),
                    ),
                    child: const Text('Skip', style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14.4, color: Brand.ink)),
                  ),
                ),
              ),
            ),
          ]);
        }),
      ),
    );
  }
}

/// Layout numbers for the diagonal road, worked out from the screen size.
class _Geo {
  _Geo(Size size) {
    final w = size.width, h = size.height;
    final short = math.min(w, h);
    // Corner-to-corner angle, limited so the buses never tilt too steeply on a tall phone
    theta = math.atan2(h, w).clamp(0.28, 0.62).toDouble();
    u = Offset(math.cos(theta), -math.sin(theta)); // travel direction, bottom-left to top-right
    n = Offset(math.sin(theta), math.cos(theta)); // across the road, towards the viewer
    final landscape = w > h;
    center = Offset(w / 2, h * (landscape ? 0.63 : 0.56)); // lower in landscape, clear of the title
    busW = clampD(short * (landscape ? 0.40 : 0.5), 140, 290);
    s = busW / BusArt.w;
    busH = BusArt.h * s;
    gap = busH * 0.95;
    roadHalf = gap / 2 + busH * 0.22;
    // Far enough that a bus is fully off screen at both ends of its trip
    half = (w * math.cos(theta) + h * math.sin(theta)) / 2 + busW * 0.9;
    textRects = [Rect.fromCenter(center: Offset(w / 2, h * 0.17), width: math.min(w, 520), height: h * 0.26)];
  }

  late final double theta;
  late final Offset u;
  late final Offset n;
  late final Offset center;
  late final double busW;
  late final double s;
  late final double busH;
  late final double gap;
  late final double roadHalf;
  late final double half;
  late final List<Rect> textRects;
}

class _ScenePainter extends CustomPainter {
  _ScenePainter(this.t, this.reduced) : super(repaint: t);
  final ValueNotifier<double> t;
  final bool reduced;

  Path _strip(_Geo g, double o1, double o2, double len) {
    final c = g.center;
    return Path()
      ..moveTo(c.dx + g.u.dx * len + g.n.dx * o1, c.dy + g.u.dy * len + g.n.dy * o1)
      ..lineTo(c.dx - g.u.dx * len + g.n.dx * o1, c.dy - g.u.dy * len + g.n.dy * o1)
      ..lineTo(c.dx - g.u.dx * len + g.n.dx * o2, c.dy - g.u.dy * len + g.n.dy * o2)
      ..lineTo(c.dx + g.u.dx * len + g.n.dx * o2, c.dy + g.u.dy * len + g.n.dy * o2)
      ..close();
  }

  @override
  void paint(Canvas canvas, Size size) {
    final sec = t.value;
    final g = _Geo(size);
    final w = size.width, h = size.height;
    final len = size.longestSide * 1.6;
    final k = clampD(h / 700, 0.6, 1.2);

    // Skyline along the bottom edge, drifting slowly
    final shift = reduced ? 0.0 : (sec % 24) / 24 * 600 * k;
    for (var x = -shift; x < w; x += 600 * k) {
      canvas.save();
      canvas.translate(x, h - 160 * k);
      canvas.scale(k);
      _skyline(canvas);
      canvas.restore();
    }

    // Fields: faint bands that follow the road on both sides
    final band = Paint()..color = const Color(0x120E7C86);
    final hedge = Paint()
      ..color = const Color(0x1F0E7C86)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.4;
    final sw = g.busH * 0.9;
    for (final side in [-1.0, 1.0]) {
      for (var i = 0; i < 8; i++) {
        final o1 = side * (g.roadHalf + i * sw);
        final o2 = side * (g.roadHalf + (i + 1) * sw);
        if (i.isEven) canvas.drawPath(_strip(g, o1, o2, len), band);
        canvas.drawPath(_strip(g, o1, o1, len), hedge);
      }
    }

    // Lamp posts beside the road, kept clear of the title
    for (final side in [-1.0, 1.0]) {
      for (var j = 0; j < 8; j++) {
        final a = (-0.86 + j * 0.245 + (side > 0 ? 0.1 : 0.0)) * g.half;
        final p = g.center + g.u * a + g.n * (side * (g.roadHalf + g.busH * 0.45));
        if (g.textRects.any((r) => r.inflate(30).contains(p))) continue;
        if (!(Offset.zero & size).inflate(30).contains(p)) continue;
        _lamp(canvas, p, g.busH * 0.8, p.dx < g.center.dx ? 1 : -1);
      }
    }

    // Road
    canvas.drawPath(_strip(g, -g.roadHalf, g.roadHalf, len), Paint()..color = Brand.asphalt2);
    final edge = Paint()
      ..color = const Color(0xFF4A5A66)
      ..style = PaintingStyle.stroke
      ..strokeWidth = math.max(4.0, g.busH * 0.06);
    for (final side in [-1.0, 1.0]) {
      final o = side * (g.roadHalf - edge.strokeWidth / 2);
      canvas.drawLine(g.center + g.u * len + g.n * o, g.center - g.u * len + g.n * o, edge);
    }
    final dash = Paint()
      ..color = const Color(0xD9FFFFFF)
      ..style = PaintingStyle.stroke
      ..strokeWidth = math.max(3.0, g.busH * 0.045);
    final dl = g.busH * 0.42, dg = g.busH * 0.34;
    for (var a = -len; a < len; a += dl + dg) {
      canvas.drawLine(g.center + g.u * a, g.center + g.u * (a + dl), dash);
    }

    // Buses. Progress eases gently, and both start and end fully off screen so the loop has no seam.
    final x = reduced ? 0.3 : (sec % _LoadingScreenState.period) / _LoadingScreenState.period;
    final p = 0.75 * x + 0.25 * Curves.easeInOut.transform(x);
    final along = -g.half + 2 * g.half * p;
    final travelled = 2 * g.half * p;
    final wheel = reduced ? 0.0 : (travelled / g.s / 22.0) % (2 * math.pi);
    final bobA = reduced ? 0.0 : math.sin(sec * 2 * math.pi / 0.42) * 0.8;
    final bobB = reduced ? 0.0 : math.sin(sec * 2 * math.pi / 0.42 + 1.9) * 0.8;
    // Back lane first (farther from the viewer), front lane last so it passes in front
    _bus(canvas, g, g.center - g.n * (g.gap / 2) - g.u * along, flip: true, bus: Brand.route, stripe: Brand.signal, glass: const Color(0xFFCDE8EF), wheel: wheel, bob: bobB);
    _bus(canvas, g, g.center + g.n * (g.gap / 2) + g.u * along, flip: false, bus: Brand.signal, stripe: Brand.asphalt, glass: const Color(0xFF9ED0DD), wheel: wheel, bob: bobA);
  }

  void _bus(Canvas canvas, _Geo g, Offset ground, {required bool flip, required Color bus, required Color stripe, required Color glass, required double wheel, required double bob}) {
    canvas.save();
    canvas.translate(ground.dx, ground.dy);
    canvas.rotate(-g.theta);
    canvas.scale(g.s);
    canvas.translate(-BusArt.w / 2, -110); // wheels touch the road at the anchor point
    canvas.drawOval(const Rect.fromLTWH(14, 104, 212, 12), Paint()..color = const Color(0x40000000));
    if (flip) {
      canvas.translate(BusArt.w, 0);
      canvas.scale(-1, 1);
    }
    BusArt.paint(canvas, bus: bus, stripe: stripe, glass: glass, wheelAngle: wheel, bob: bob);
    canvas.restore();
  }

  void _lamp(Canvas c, Offset base, double ps, int towardRoad) {
    c.drawOval(Rect.fromCenter(center: base, width: ps * 0.5, height: ps * 0.16), Paint()..color = const Color(0x590E7C86));
    final pole = Paint()
      ..color = const Color(0xFF38505F)
      ..strokeWidth = math.max(2.0, ps * 0.04)
      ..strokeCap = StrokeCap.round;
    final top = base + Offset(0, -ps);
    c.drawLine(base, top, pole);
    final arm = top + Offset(towardRoad * ps * 0.26, 2);
    c.drawLine(top, arm, pole);
    c.drawCircle(arm + Offset(0, 3), math.max(3.0, ps * 0.055), Paint()..color = Brand.signal);
  }

  static void _skyline(Canvas c) {
    final p = Paint()..color = const Color(0x2E0E7C86);
    const rects = [
      [0, 70, 50, 90], [60, 40, 40, 120], [110, 90, 60, 70], [180, 55, 45, 105], [235, 100, 70, 60],
      [315, 30, 38, 130], [363, 80, 55, 80], [428, 60, 42, 100], [480, 95, 65, 65], [555, 75, 45, 85],
    ];
    for (final r in rects) {
      c.drawRect(Rect.fromLTWH(r[0].toDouble(), r[1].toDouble(), r[2].toDouble(), r[3].toDouble()), p);
    }
  }

  @override
  bool shouldRepaint(_ScenePainter old) => old.reduced != reduced;
}
