import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// Traveller design tokens, taken from the reference pages (index.html and dashboard.html):
/// asphalt ink, transit yellow, route teal.
class Brand {
  static const asphalt = Color(0xFF1D2830);
  static const asphalt2 = Color(0xFF2B3944);
  static const signal = Color(0xFFFFC629); // transit yellow
  static const signalHover = Color(0xFFFFD45E);
  static const signalDark = Color(0xFFC99700); // the hard shadow under yellow buttons
  static const route = Color(0xFF0E7C86); // route-line teal
  static const routeDark = Color(0xFF0B6B74);

  static const ink = Color(0xFF14202A);
  static const muted = Color(0xFF52616D);
  static const surface = Color(0xFFF2F5F7);
  static const surfaceHover = Color(0xFFE8ECEF);
  static const border = Color(0xFFB9C5CD);
  static const danger = Color(0xFFB42318);

  static const errBg = Color(0xFFFDECEA);
  static const errFg = Color(0xFF8A1C12);
  static const infoBg = Color(0xFFE3F3F5);
  static const infoFg = Color(0xFF0A4F57);
  static const okBg = Color(0xFFE2F4EA);
  static const okFg = Color(0xFF075E36);

  static const skyA = Color(0xFFBFE3EE);
  static const skyB = Color(0xFFEAF4F7);

  // Older names, kept so every screen keeps compiling. They now point at the new palette.
  static const green = route;
  static const amber = signal;
  static const paper = surface;
  static const line = border;
  static const deepGreen = asphalt;
  static const mint = surface;

  // General is plain, Premium is teal, Elite is asphalt with the yellow accent.
  static const general = muted;
  static const premium = route;
  static const elite = asphalt;
  static Color segment(String s) => s == 'elite' ? elite : s == 'premium' ? premium : general;
}

Color tint(Color c, double opacity) => c.withAlpha((opacity * 255).round());

/// Bricolage Grotesque, used for headings, times and numbers.
TextStyle display({double size = 24, FontWeight weight = FontWeight.w700, Color color = Brand.ink, double? height, double letterSpacing = -0.4}) =>
    GoogleFonts.bricolageGrotesque(fontSize: size, fontWeight: weight, color: color, height: height, letterSpacing: letterSpacing);

ThemeData buildTheme() {
  final scheme = ColorScheme.fromSeed(seedColor: Brand.route, brightness: Brightness.light).copyWith(
    primary: Brand.route,
    onPrimary: Colors.white,
    secondary: Brand.signal,
    onSecondary: Brand.ink,
    surface: Colors.white,
    onSurface: Brand.ink,
    error: Brand.danger,
  );
  final base = ThemeData(useMaterial3: true, colorScheme: scheme);
  return base.copyWith(
    scaffoldBackgroundColor: Brand.surface,
    textTheme: GoogleFonts.instrumentSansTextTheme(base.textTheme).apply(bodyColor: Brand.ink, displayColor: Brand.ink),
    appBarTheme: AppBarTheme(
      backgroundColor: Brand.surface,
      foregroundColor: Brand.ink,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: display(size: 22),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size.fromHeight(48),
        backgroundColor: Brand.surface,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        side: const BorderSide(color: Brand.border, width: 1.5),
        foregroundColor: Brand.ink,
        textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
      ),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: Colors.white,
      selectedColor: Brand.signal,
      checkmarkColor: Brand.ink,
      showCheckmark: false,
      side: const BorderSide(color: Brand.border, width: 1.5),
      shape: const StadiumBorder(),
      labelStyle: const TextStyle(color: Brand.ink, fontWeight: FontWeight.w600, fontSize: 13.5),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: Brand.asphalt,
      indicatorColor: Brand.signal,
      height: 68,
      iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(color: s.contains(WidgetState.selected) ? Brand.asphalt : const Color(0xFFB7C5CF))),
      labelTextStyle: WidgetStateProperty.resolveWith((s) => TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: s.contains(WidgetState.selected) ? Brand.signal : const Color(0xFFB7C5CF))),
    ),
    snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating),
  );
}

/// Field look for general screens: pale fill, 1.5 px border, teal when focused.
InputDecoration deco(String label, {String? hint, IconData? icon, String? error, Widget? suffix}) => InputDecoration(
      labelText: label,
      hintText: hint,
      errorText: error,
      prefixIcon: icon == null ? null : Icon(icon, color: Brand.muted),
      suffixIcon: suffix,
      filled: true,
      fillColor: Brand.surface,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Brand.border, width: 1.5)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Brand.border, width: 1.5)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Brand.route, width: 2)),
      errorBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Brand.danger, width: 1.5)),
      focusedErrorBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Brand.danger, width: 2)),
    );

/// The yellow button with a hard shadow underneath that presses down when tapped.
class SignalButton extends StatefulWidget {
  const SignalButton({super.key, required this.onPressed, required this.child, this.busy = false, this.compact = false});

  SignalButton.icon({super.key, required this.onPressed, required Widget icon, required Widget label, this.busy = false, this.compact = false})
      : child = Row(mainAxisSize: MainAxisSize.min, children: [icon, const SizedBox(width: 8), Flexible(child: label)]);

  final VoidCallback? onPressed;
  final Widget child;
  final bool busy;
  final bool compact;

  @override
  State<SignalButton> createState() => _SignalButtonState();
}

class _SignalButtonState extends State<SignalButton> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onPressed != null && !widget.busy;
    final h = widget.compact ? 40.0 : 52.0;
    void set(bool v) {
      if (mounted && _down != v) setState(() => _down = v);
    }

    return ConstrainedBox(
      constraints: BoxConstraints(minWidth: widget.compact ? 0 : double.infinity, minHeight: h + 3),
      child: Opacity(
        opacity: (enabled || widget.busy) ? 1 : 0.5,
        child: Semantics(
          button: true,
          enabled: enabled,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTapDown: enabled ? (_) => set(true) : null,
            onTapUp: enabled ? (_) => set(false) : null,
            onTapCancel: enabled ? () => set(false) : null,
            onTap: enabled ? widget.onPressed : null,
            child: Align(
              alignment: Alignment.topCenter,
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 90),
                margin: EdgeInsets.only(top: _down ? 2 : 0),
                padding: EdgeInsets.symmetric(horizontal: widget.compact ? 16 : 22),
                height: h,
                decoration: BoxDecoration(
                  color: widget.busy ? Brand.signalHover : Brand.signal,
                  borderRadius: BorderRadius.circular(widget.compact ? 10 : 12),
                  boxShadow: [BoxShadow(color: Brand.signalDark, offset: Offset(0, _down ? 1 : 3), blurRadius: 0)],
                ),
                alignment: Alignment.center,
                child: DefaultTextStyle.merge(
                  style: TextStyle(color: Brand.ink, fontWeight: FontWeight.w700, fontSize: widget.compact ? 14 : 16.5),
                  child: IconTheme(
                    data: const IconThemeData(color: Brand.ink, size: 20),
                    child: widget.busy
                        ? Row(mainAxisSize: MainAxisSize.min, children: [
                            const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2.5, color: Brand.ink)),
                            const SizedBox(width: 10),
                            Flexible(child: widget.child),
                          ])
                        : widget.child,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
