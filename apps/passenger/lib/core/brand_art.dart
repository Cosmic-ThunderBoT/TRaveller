import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'theme.dart';

/// Small bus-front logo from the reference pages (40 by 40 design box).
class LogoMark extends StatelessWidget {
  const LogoMark({super.key, this.size = 38});
  final double size;
  @override
  Widget build(BuildContext context) => SizedBox(width: size, height: size, child: CustomPaint(painter: _LogoPainter()));
}

class _LogoPainter extends CustomPainter {
  @override
  void paint(Canvas c, Size size) {
    c.save();
    c.scale(size.width / 40, size.height / 40);
    final yellow = Paint()..color = Brand.signal;
    final dark = Paint()..color = Brand.asphalt;
    c.drawRRect(RRect.fromLTRBR(0, 0, 40, 40, const Radius.circular(11)), yellow);
    c.drawRRect(RRect.fromLTRBR(9, 8, 31, 30, const Radius.circular(5)), dark);
    c.drawRRect(RRect.fromLTRBR(12, 11, 28, 20, const Radius.circular(2)), yellow);
    c.drawCircle(const Offset(14.5, 25), 1.8, yellow);
    c.drawCircle(const Offset(25.5, 25), 1.8, yellow);
    c.drawRRect(RRect.fromLTRBR(12, 30, 16, 34, const Radius.circular(1)), dark);
    c.drawRRect(RRect.fromLTRBR(24, 30, 28, 34, const Radius.circular(1)), dark);
    c.restore();
  }

  @override
  bool shouldRepaint(_LogoPainter old) => false;
}

/// The reference side-view bus, drawn in a 240 by 112 box facing right.
class BusArt {
  static const double w = 240;
  static const double h = 112;

  static void paint(Canvas c, {required Color bus, required Color stripe, required Color glass, double wheelAngle = 0, double bob = 0}) {
    final pBus = Paint()..color = bus;
    final pStripe = Paint()..color = stripe;
    final pGlass = Paint()..color = glass;
    c.save();
    c.translate(0, bob);
    c.drawRRect(RRect.fromLTRBR(70, 2, 140, 10, const Radius.circular(3)), pStripe);
    c.drawRRect(RRect.fromLTRBR(4, 8, 236, 80, const Radius.circular(16)), pBus);
    c.drawRect(const Rect.fromLTRB(4, 58, 236, 68), pStripe);
    for (final x in [16.0, 52.0, 88.0, 124.0]) {
      c.drawRRect(RRect.fromLTRBR(x, 20, x + 30, 46, const Radius.circular(5)), pGlass);
    }
    c.drawRRect(RRect.fromLTRBR(164, 20, 186, 66, const Radius.circular(4)), pGlass);
    c.drawLine(const Offset(175, 20), const Offset(175, 66), Paint()..color = bus..strokeWidth = 2);
    c.drawRRect(RRect.fromLTRBR(196, 20, 228, 50, const Radius.circular(6)), pGlass);
    c.drawRRect(RRect.fromLTRBR(230, 58, 238, 66, const Radius.circular(3)), Paint()..color = const Color(0xFFFFE08A));
    c.drawRRect(RRect.fromLTRBR(2, 58, 7, 66, const Radius.circular(2)), Paint()..color = const Color(0xFFE5484D));
    c.drawRRect(RRect.fromLTRBR(2, 74, 238, 82, const Radius.circular(4)), Paint()..color = Brand.asphalt);
    c.restore();
    for (final cx in [62.0, 186.0]) {
      _wheel(c, cx, wheelAngle);
    }
  }

  static void _wheel(Canvas c, double cx, double angle) {
    const cy = 88.0;
    c.drawCircle(Offset(cx, cy), 22, Paint()..color = const Color(0xFF14202A));
    c.drawCircle(Offset(cx, cy), 17, Paint()..color = const Color(0xFF0E141A));
    c.drawCircle(Offset(cx, cy), 9, Paint()..color = const Color(0xFFC9D3DA));
    c.save();
    c.translate(cx, cy);
    c.rotate(angle);
    final spoke = Paint()
      ..color = const Color(0xFF5B6B77)
      ..strokeWidth = 3;
    c.drawLine(const Offset(0, -8), const Offset(0, 8), spoke);
    c.drawLine(const Offset(-8, 0), const Offset(8, 0), spoke);
    c.restore();
    c.drawCircle(Offset(cx, cy), 3, Paint()..color = const Color(0xFF5B6B77));
  }
}

/// A parked bus, for the login panel.
class StaticBus extends StatelessWidget {
  const StaticBus({super.key, required this.width, this.bus = Brand.signal, this.stripe = Brand.asphalt, this.glass = Brand.skyA});
  final double width;
  final Color bus;
  final Color stripe;
  final Color glass;
  @override
  Widget build(BuildContext context) => SizedBox(
        width: width,
        height: width * BusArt.h / BusArt.w,
        child: CustomPaint(painter: _StaticBusPainter(bus, stripe, glass)),
      );
}

class _StaticBusPainter extends CustomPainter {
  _StaticBusPainter(this.bus, this.stripe, this.glass);
  final Color bus, stripe, glass;
  @override
  void paint(Canvas c, Size size) {
    c.scale(size.width / BusArt.w);
    BusArt.paint(c, bus: bus, stripe: stripe, glass: glass);
  }

  @override
  bool shouldRepaint(_StaticBusPainter old) => old.bus != bus || old.stripe != stripe || old.glass != glass;
}

double clampD(double v, double lo, double hi) => math.max(lo, math.min(hi, v));
