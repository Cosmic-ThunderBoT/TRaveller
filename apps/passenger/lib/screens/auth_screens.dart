import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/auth_store.dart';
import '../core/brand_art.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';

/// Two-column entry layout from the reference index.html: an asphalt panel with a road scene,
/// and the form on the right. On a phone the panel shrinks to a strip of road above the form.
class _AuthShell extends StatelessWidget {
  const _AuthShell({
    required this.children,
    this.panelTitle = 'Your next ride is one login away.',
    this.panelText = 'Log in to plan your next trip.',
  });
  final List<Widget> children;
  final String panelTitle;
  final String panelText;

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.white,
        body: LayoutBuilder(builder: (context, box) {
          final wide = box.maxWidth >= 900;
          final stage = SafeArea(
            top: wide,
            child: Center(
              child: SingleChildScrollView(
                padding: EdgeInsets.fromLTRB(wide ? 24 : 20, wide ? 40 : 24, wide ? 24 : 20, 40),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 440),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      const LogoMark(size: 38),
                      const SizedBox(width: 10),
                      Text('Traveller', style: display(size: 24)),
                    ]),
                    SizedBox(height: wide ? 36 : 22),
                    ...children,
                  ]),
                ),
              ),
            ),
          );
          if (wide) {
            final pad = clampD(box.maxWidth * 0.04, 28, 56);
            return Row(children: [
              Expanded(
                flex: 5,
                child: Container(
                  color: Brand.asphalt,
                  child: Column(mainAxisAlignment: MainAxisAlignment.spaceBetween, crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Padding(
                      padding: EdgeInsets.fromLTRB(pad, pad, pad, 0),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 420),
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(panelTitle, style: display(size: clampD(box.maxWidth * 0.032, 32, 48), color: Colors.white, height: 1.1, letterSpacing: -1)),
                          const SizedBox(height: 14),
                          Text(panelText, style: const TextStyle(color: Color(0xFFB7C5CF), fontSize: 16.8)),
                        ]),
                      ),
                    ),
                    Padding(
                      padding: EdgeInsets.symmetric(horizontal: pad),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 460),
                        child: AspectRatio(aspectRatio: 480 / 110, child: CustomPaint(painter: _RoutePainter())),
                      ),
                    ),
                    const _PanelScene(height: 170, roadHeight: 64, busWidth: 280, busBottom: 14, leftFraction: 0.14),
                  ]),
                ),
              ),
              Expanded(flex: 6, child: stage),
            ]);
          }
          return Column(children: [
            Container(color: Brand.asphalt, child: const SafeArea(bottom: false, child: _PanelScene(height: 112, roadHeight: 44, busWidth: 150, busBottom: 10, leftFraction: 0.10))),
            Expanded(child: stage),
          ]);
        }),
      );
}

/// Road with a parked yellow bus, used at the bottom of the panel.
class _PanelScene extends StatelessWidget {
  const _PanelScene({required this.height, required this.roadHeight, required this.busWidth, required this.busBottom, required this.leftFraction});
  final double height, roadHeight, busWidth, busBottom, leftFraction;

  @override
  Widget build(BuildContext context) => SizedBox(
        height: height,
        child: LayoutBuilder(builder: (context, box) {
          final bw = busWidth > box.maxWidth * 0.62 ? box.maxWidth * 0.62 : busWidth;
          return Stack(children: [
            Positioned(
              left: 0,
              right: 0,
              bottom: 0,
              height: roadHeight,
              child: Container(
                decoration: const BoxDecoration(color: Brand.asphalt2, border: Border(top: BorderSide(color: Color(0xFF3A4B57), width: 6))),
                child: CustomPaint(painter: _DashPainter()),
              ),
            ),
            Positioned(left: box.maxWidth * leftFraction, bottom: busBottom, child: StaticBus(width: bw)),
          ]);
        }),
      );
}

class _DashPainter extends CustomPainter {
  @override
  void paint(Canvas c, Size s) {
    final p = Paint()..color = const Color(0xFF5C6F7D);
    final y = (s.height - 6) / 2 + 6 - 2;
    for (var x = 0.0; x < s.width; x += 80) {
      c.drawRect(Rect.fromLTWH(x, y, 40, 4), p);
    }
  }

  @override
  bool shouldRepaint(_DashPainter old) => false;
}

/// Decorative route line: four stops on a road, the first part already travelled.
class _RoutePainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.scale(size.width / 480);
    final base = Paint()
      ..color = const Color(0xFF3F5361)
      ..strokeWidth = 8
      ..strokeCap = StrokeCap.round;
    final done = Paint()
      ..color = Brand.route
      ..strokeWidth = 8
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(const Offset(30, 50), const Offset(450, 50), base);
    canvas.drawLine(const Offset(30, 50), const Offset(260, 50), done);
    const xs = [30.0, 160.0, 290.0, 450.0];
    final rings = [Colors.white, Colors.white, Brand.signal, const Color(0xFF5C6F7D)];
    for (var i = 0; i < 4; i++) {
      canvas.drawCircle(Offset(xs[i], 50), 11, Paint()..color = Brand.asphalt);
      canvas.drawCircle(
        Offset(xs[i], 50),
        11,
        Paint()
          ..color = rings[i]
          ..style = PaintingStyle.stroke
          ..strokeWidth = 4,
      );
    }
    const names = ['Dhaka', 'Cumilla', 'Feni', 'Chattogram'];
    for (var i = 0; i < 4; i++) {
      final tp = TextPainter(text: TextSpan(text: names[i], style: const TextStyle(color: Color(0xFF9FB2BF), fontSize: 13)), textDirection: TextDirection.ltr)..layout();
      tp.paint(canvas, Offset(xs[i] - tp.width / 2, 92 - tp.height / 2));
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_RoutePainter old) => false;
}

// ---------------------------------------------------------------- form pieces

class _Heading extends StatelessWidget {
  const _Heading(this.title, this.subtitle);
  final String title;
  final String subtitle;
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title, style: display(size: 36, height: 1.1, letterSpacing: -0.8)),
        const SizedBox(height: 8),
        Text(subtitle, style: const TextStyle(color: Brand.muted, fontSize: 16)),
      ]);
}

class _Banner extends StatelessWidget {
  const _Banner(this.text, {this.kind = 'error'});
  final String text;
  final String kind;
  @override
  Widget build(BuildContext context) {
    final bg = kind == 'error' ? Brand.errBg : kind == 'success' ? Brand.okBg : Brand.infoBg;
    final fg = kind == 'error' ? Brand.errFg : kind == 'success' ? Brand.okFg : Brand.infoFg;
    return Container(
      margin: const EdgeInsets.only(top: 22),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12)),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Padding(padding: const EdgeInsets.only(top: 2), child: Icon(kind == 'error' ? Icons.error_outline : kind == 'success' ? Icons.check_circle_outline : Icons.info_outline, color: fg, size: 20)),
        const SizedBox(width: 10),
        Expanded(child: Text(text, style: TextStyle(color: fg, fontWeight: FontWeight.w500, fontSize: 15))),
      ]),
    );
  }
}

/// Label above, icon inside, pale fill. Red border and a message under it when [error] is set.
class _Field extends StatelessWidget {
  const _Field({
    required this.label,
    required this.controller,
    required this.icon,
    this.hint,
    this.optional = false,
    this.obscure = false,
    this.onToggle,
    this.keyboard,
    this.error,
    this.onChanged,
    this.onSubmitted,
    this.maxLength,
    this.enabled = true,
  });
  final String label;
  final TextEditingController controller;
  final IconData icon;
  final String? hint;
  final bool optional;
  final bool obscure;
  final VoidCallback? onToggle; // when set, shows the eye button
  final TextInputType? keyboard;
  final String? error;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onSubmitted;
  final int? maxLength;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final bad = error != null;
    OutlineInputBorder b(Color c, double w) => OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: c, width: w));
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text.rich(TextSpan(children: [
        TextSpan(text: label, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15)),
        if (optional) const TextSpan(text: ' (optional)', style: TextStyle(color: Brand.muted, fontSize: 15)),
      ])),
      const SizedBox(height: 6),
      TextField(
        controller: controller,
        enabled: enabled,
        obscureText: obscure,
        keyboardType: keyboard,
        maxLength: maxLength,
        onChanged: onChanged,
        onSubmitted: onSubmitted,
        style: const TextStyle(fontSize: 16, color: Brand.ink),
        decoration: InputDecoration(
          hintText: hint,
          hintStyle: const TextStyle(color: Brand.muted),
          counterText: '',
          filled: true,
          fillColor: Brand.surface,
          contentPadding: const EdgeInsets.symmetric(vertical: 15, horizontal: 14),
          prefixIcon: Icon(icon, color: Brand.muted, size: 20),
          suffixIcon: onToggle == null ? null : IconButton(tooltip: obscure ? 'Show password' : 'Hide password', icon: Icon(obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined, color: Brand.muted, size: 20), onPressed: onToggle),
          border: b(bad ? Brand.danger : Brand.border, 1.5),
          enabledBorder: b(bad ? Brand.danger : Brand.border, 1.5),
          focusedBorder: b(bad ? Brand.danger : Brand.route, 2),
        ),
      ),
      if (bad)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Padding(padding: EdgeInsets.only(top: 2), child: Icon(Icons.error_outline, color: Brand.danger, size: 16)),
            const SizedBox(width: 6),
            Expanded(child: Text(error!, style: const TextStyle(color: Brand.danger, fontSize: 14, fontWeight: FontWeight.w500))),
          ]),
        ),
    ]);
  }
}

class _Strength extends StatelessWidget {
  const _Strength(this.password);
  final String password;

  int get level {
    if (password.isEmpty) return 0;
    var s = 0;
    if (password.length >= 8) s++;
    if (RegExp(r'[A-Za-z]').hasMatch(password) && RegExp(r'\d').hasMatch(password)) s++;
    if (password.length >= 12) s++;
    if (RegExp(r'[A-Z]').hasMatch(password) && RegExp(r'[a-z]').hasMatch(password) || RegExp(r'[^A-Za-z0-9]').hasMatch(password)) s++;
    return s.clamp(1, 4);
  }

  @override
  Widget build(BuildContext context) {
    final l = level;
    const colors = [Color(0xFFD92D20), Color(0xFFE8890C), Color(0xFF4C9F38), Color(0xFF087443)];
    const labels = ['Weak', 'Fair', 'Good', 'Strong'];
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const SizedBox(height: 8),
      Row(children: [
        for (var i = 0; i < 4; i++) ...[
          Expanded(child: Container(height: 4, decoration: BoxDecoration(color: i < l ? colors[l - 1] : Brand.border, borderRadius: BorderRadius.circular(4)))),
          if (i < 3) const SizedBox(width: 4),
        ],
      ]),
      const SizedBox(height: 4),
      Text(l == 0 ? 'Use 8+ characters with a letter and a number.' : labels[l - 1], style: const TextStyle(fontSize: 13.6, color: Brand.muted)),
    ]);
  }
}

Future<bool?> _showTerms(BuildContext context) => showDialog<bool>(
      context: context,
      builder: (c) => Dialog(
        backgroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Terms and Conditions', style: display(size: 24)),
              const SizedBox(height: 14),
              const Flexible(
                child: SingleChildScrollView(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('By creating a Traveller account you agree to use the service lawfully and to keep your login details private.', style: TextStyle(color: Brand.muted)),
                    SizedBox(height: 12),
                    Text('You are responsible for the accuracy of the information you give us and for activity that happens under your account.', style: TextStyle(color: Brand.muted)),
                    SizedBox(height: 12),
                    Text('Tickets can be resold only at or below the price paid, and only before departure.', style: TextStyle(color: Brand.muted)),
                    SizedBox(height: 12),
                    Text('We update these terms from time to time. If we make a significant change, we will tell you before it takes effect.', style: TextStyle(color: Brand.muted)),
                  ]),
                ),
              ),
              const SizedBox(height: 20),
              Row(children: [
                Expanded(child: OutlinedButton(onPressed: () => Navigator.pop(c, false), child: const Text('Close'))),
                const SizedBox(width: 10),
                Expanded(child: SignalButton(onPressed: () => Navigator.pop(c, true), child: const Text('I agree'))),
              ]),
            ]),
          ),
        ),
      ),
    );

class _SwitchLine extends StatelessWidget {
  const _SwitchLine(this.text, this.link, this.onTap);
  final String text;
  final String link;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 24),
        child: Center(
          child: Wrap(crossAxisAlignment: WrapCrossAlignment.center, children: [
            Text('$text ', style: const TextStyle(color: Brand.muted)),
            InkWell(onTap: onTap, child: Text(link, style: const TextStyle(color: Brand.routeDark, fontWeight: FontWeight.w700, decoration: TextDecoration.underline))),
          ]),
        ),
      );
}

// ---------------------------------------------------------------- screens

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _id = TextEditingController();
  final _pw = TextEditingController();
  bool _busy = false;
  bool _hide = true;
  String? _idErr, _pwErr, _banner;

  Future<void> _submit() async {
    final idErr = _id.text.trim().isEmpty ? 'Enter your email or phone number.' : null;
    final pwErr = _pw.text.isEmpty ? 'Enter your password.' : null;
    setState(() {
      _idErr = idErr;
      _pwErr = pwErr;
      _banner = null;
    });
    if (idErr != null || pwErr != null) return;
    setState(() => _busy = true);
    try {
      await context.read<AuthStore>().login(_id.text.trim(), _pw.text);
    } on ApiException catch (e) {
      if (mounted) setState(() => _banner = e.message);
    } catch (_) {
      if (mounted) setState(() => _banner = 'Something went wrong. Try again.');
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) => _AuthShell(children: [
        const _Heading('Welcome back!', 'Log in to continue your journey.'),
        if (_banner != null) _Banner(_banner!),
        const SizedBox(height: 28),
        _Field(label: 'Email or phone number', controller: _id, icon: Icons.person_outline, hint: 'you@example.com', keyboard: TextInputType.emailAddress, error: _idErr),
        const SizedBox(height: 18),
        _Field(
          label: 'Password',
          controller: _pw,
          icon: Icons.lock_outline,
          hint: 'Enter your password',
          obscure: _hide,
          onToggle: () => setState(() => _hide = !_hide),
          error: _pwErr,
          onSubmitted: (_) => _submit(),
        ),
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(onPressed: () => go(context, const ForgotScreen()), child: const Text('Forgot password?', style: TextStyle(color: Brand.routeDark, fontWeight: FontWeight.w700))),
        ),
        const SizedBox(height: 6),
        SignalButton(onPressed: _submit, busy: _busy, child: Text(_busy ? 'Logging in…' : 'Log in')),
        _SwitchLine('Don\'t have an account?', 'Sign up', () => go(context, const RegisterScreen())),
      ]);
}

class RegisterScreen extends StatefulWidget {
  const RegisterScreen({super.key});
  @override
  State<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends State<RegisterScreen> {
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _phone = TextEditingController();
  final _pw = TextEditingController();
  final _confirm = TextEditingController();
  bool _busy = false;
  bool _agree = false;
  bool _hidePw = true;
  bool _hideConfirm = true;
  String? _nameErr, _emailErr, _phoneErr, _pwErr, _confirmErr, _termsErr, _banner;

  Future<void> _submit() async {
    final nameErr = _name.text.trim().length < 2 ? 'Enter your full name.' : null;
    final emailErr = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(_email.text.trim()) ? null : 'Enter a valid email address.';
    final phoneErr = RegExp(r'^(?:\+?88)?01[3-9]\d{8}$').hasMatch(_phone.text.replaceAll(RegExp(r'[\s-]'), '')) ? null : 'Enter a Bangladesh mobile number, like 01712345678.';
    final pw = _pw.text;
    final pwErr = (pw.length < 8 || !RegExp(r'[A-Za-z]').hasMatch(pw) || !RegExp(r'\d').hasMatch(pw)) ? 'Use at least 8 characters with a letter and a number.' : null;
    final confirmErr = _confirm.text != pw ? 'The passwords do not match.' : null;
    final termsErr = _agree ? null : 'Accept the Terms and Conditions to continue.';
    setState(() {
      _nameErr = nameErr;
      _emailErr = emailErr;
      _phoneErr = phoneErr;
      _pwErr = pwErr;
      _confirmErr = confirmErr;
      _termsErr = termsErr;
      _banner = null;
    });
    if ([nameErr, emailErr, phoneErr, pwErr, confirmErr, termsErr].any((e) => e != null)) return;
    setState(() => _busy = true);
    try {
      await context.read<AuthStore>().register(name: _name.text.trim(), email: _email.text.trim(), phone: _phone.text.trim(), password: pw);
      if (mounted) Navigator.of(context).popUntil((r) => r.isFirst);
    } on ApiException catch (e) {
      if (mounted) setState(() => _banner = e.message);
    } catch (_) {
      if (mounted) setState(() => _banner = 'Something went wrong. Try again.');
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) => _AuthShell(
        panelTitle: 'Join Traveller in a minute.',
        panelText: 'Create an account to book seats, track your bus and manage your tickets.',
        children: [
          const _Heading('Create your account', 'Join Traveller and start planning your trips.'),
          if (_banner != null) _Banner(_banner!),
          const SizedBox(height: 28),
          _Field(label: 'Full name', controller: _name, icon: Icons.person_outline, hint: 'Your full name', error: _nameErr),
          const SizedBox(height: 18),
          _Field(label: 'Email address', controller: _email, icon: Icons.mail_outline, hint: 'you@example.com', keyboard: TextInputType.emailAddress, error: _emailErr),
          const SizedBox(height: 18),
          _Field(label: 'Phone number', controller: _phone, icon: Icons.phone_outlined, hint: '01712345678', keyboard: TextInputType.phone, error: _phoneErr),
          const SizedBox(height: 18),
          _Field(
            label: 'Password',
            controller: _pw,
            icon: Icons.lock_outline,
            hint: 'At least 8 characters',
            obscure: _hidePw,
            onToggle: () => setState(() => _hidePw = !_hidePw),
            error: _pwErr,
            onChanged: (_) => setState(() {}),
          ),
          _Strength(_pw.text),
          const SizedBox(height: 18),
          _Field(label: 'Confirm password', controller: _confirm, icon: Icons.lock_outline, hint: 'Re-enter your password', obscure: _hideConfirm, onToggle: () => setState(() => _hideConfirm = !_hideConfirm), error: _confirmErr),
          const SizedBox(height: 18),
          Row(children: [
            SizedBox(
              width: 24,
              height: 24,
              child: Checkbox(value: _agree, activeColor: Brand.route, onChanged: (v) => setState(() => _agree = v ?? false)),
            ),
            const SizedBox(width: 10),
            const Expanded(child: Text('I agree to the Terms and Conditions')),
          ]),
          Padding(
            padding: const EdgeInsets.only(left: 34),
            child: Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(0, 32)),
                onPressed: () async {
                  final ok = await _showTerms(context);
                  if (ok == true && mounted) setState(() => _agree = true);
                },
                child: const Text('Read the terms', style: TextStyle(color: Brand.routeDark, fontWeight: FontWeight.w700, decoration: TextDecoration.underline)),
              ),
            ),
          ),
          if (_termsErr != null)
            Padding(padding: const EdgeInsets.only(left: 34, top: 2, bottom: 6), child: Text(_termsErr!, style: const TextStyle(color: Brand.danger, fontSize: 14, fontWeight: FontWeight.w500))),
          const SizedBox(height: 10),
          SignalButton(onPressed: _submit, busy: _busy, child: Text(_busy ? 'Creating account…' : 'Create account')),
          _SwitchLine('Already have an account?', 'Log in', () => Navigator.pop(context)),
        ],
      );
}

class VerifyScreen extends StatefulWidget {
  const VerifyScreen({super.key});
  @override
  State<VerifyScreen> createState() => _VerifyScreenState();
}

class _VerifyScreenState extends State<VerifyScreen> {
  final _email = TextEditingController();
  final _phone = TextEditingController();
  bool _busyEmail = false;
  bool _busyPhone = false;
  String? _emailErr, _phoneErr, _banner;

  Future<void> _confirm(String channel, TextEditingController c) async {
    final bad = !RegExp(r'^\d{6}$').hasMatch(c.text.trim());
    setState(() {
      if (channel == 'email') {
        _emailErr = bad ? 'Enter the 6-digit code.' : null;
      } else {
        _phoneErr = bad ? 'Enter the 6-digit code.' : null;
      }
      _banner = null;
    });
    if (bad) return;
    setState(() => channel == 'email' ? _busyEmail = true : _busyPhone = true);
    try {
      final r = await context.read<Api>().post('/auth/verify', body: {'channel': channel, 'code': c.text.trim()});
      if (mounted) context.read<AuthStore>().updateUser(mapOf(r['user']));
    } on ApiException catch (e) {
      if (mounted) setState(() => _banner = e.message);
    }
    if (mounted) setState(() => channel == 'email' ? _busyEmail = false : _busyPhone = false);
  }

  Future<void> _resend(String channel) async {
    try {
      final r = await context.read<Api>().post('/auth/resend', body: {'channel': channel});
      if (!mounted) return;
      if (r['dev_otp'] != null) {
        final auth = context.read<AuthStore>();
        auth.devOtp = {...?auth.devOtp, channel: r['dev_otp']};
      }
      setState(() => _banner = null);
      toast(context, 'New code sent', ok: true);
    } on ApiException catch (e) {
      if (mounted) setState(() => _banner = e.message);
    }
  }

  Widget _card(String channel, String label, String target, bool done, TextEditingController c, bool busy, String? err) {
    final codes = context.read<AuthStore>().devOtp;
    final dev = (kDebugMode && codes != null) ? codes[channel] : null;
    return Panel(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(done ? Icons.check_circle : Icons.radio_button_unchecked, color: done ? Brand.okFg : Brand.muted),
          const SizedBox(width: 8),
          Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16))),
          if (done) const Pill('Confirmed', color: Brand.okFg),
        ]),
        const SizedBox(height: 4),
        Text(target, style: const TextStyle(color: Brand.muted)),
        if (!done) ...[
          const SizedBox(height: 14),
          _Field(label: '6-digit code', controller: c, icon: Icons.pin_outlined, keyboard: TextInputType.number, maxLength: 6, error: err),
          if (dev != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text('Development code: $dev', style: const TextStyle(color: Brand.muted, fontSize: 12))),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(child: SignalButton(onPressed: () => _confirm(channel, c), busy: busy, child: const Text('Confirm'))),
            const SizedBox(width: 10),
            TextButton(onPressed: () => _resend(channel), child: const Text('Send again', style: TextStyle(color: Brand.routeDark, fontWeight: FontWeight.w700))),
          ]),
        ],
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final u = context.watch<AuthStore>().user ?? {};
    return _AuthShell(
      panelTitle: 'Almost there.',
      panelText: 'Confirm your email and phone and you can start booking.',
      children: [
        const _Heading('Confirm your details', 'You need both confirmed before you can book. Searching and tracking already work.'),
        if (_banner != null) _Banner(_banner!),
        const SizedBox(height: 24),
        _card('email', 'Email', str(u['email']), u['email_verified'] == true, _email, _busyEmail, _emailErr),
        const SizedBox(height: 14),
        _card('phone', 'Phone', str(u['phone']), u['phone_verified'] == true, _phone, _busyPhone, _phoneErr),
        const SizedBox(height: 10),
        Center(child: TextButton(onPressed: () => context.read<AuthStore>().logout(), child: const Text('Sign out', style: TextStyle(color: Brand.muted, fontWeight: FontWeight.w600)))),
      ],
    );
  }
}

class ForgotScreen extends StatefulWidget {
  const ForgotScreen({super.key});
  @override
  State<ForgotScreen> createState() => _ForgotScreenState();
}

class _ForgotScreenState extends State<ForgotScreen> {
  final _email = TextEditingController();
  final _code = TextEditingController();
  final _pw = TextEditingController();
  bool _sent = false;
  bool _busy = false;
  String? _emailErr, _codeErr, _pwErr, _banner;

  Future<void> _send() async {
    final bad = !RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(_email.text.trim());
    setState(() {
      _emailErr = bad ? 'Enter a valid email address.' : null;
      _banner = null;
    });
    if (bad) return;
    setState(() => _busy = true);
    try {
      await context.read<AuthStore>().forgot(_email.text.trim());
      if (mounted) setState(() => _sent = true);
    } on ApiException catch (e) {
      if (mounted) setState(() => _banner = e.message);
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _reset() async {
    final codeBad = !RegExp(r'^\d{6}$').hasMatch(_code.text.trim());
    final pw = _pw.text;
    final pwBad = pw.length < 8 || !RegExp(r'[A-Za-z]').hasMatch(pw) || !RegExp(r'\d').hasMatch(pw);
    setState(() {
      _codeErr = codeBad ? 'Enter the 6-digit code.' : null;
      _pwErr = pwBad ? 'Use at least 8 characters with a letter and a number.' : null;
      _banner = null;
    });
    if (codeBad || pwBad) return;
    setState(() => _busy = true);
    try {
      await context.read<AuthStore>().reset(_email.text.trim(), _code.text.trim(), pw);
      if (mounted) {
        toast(context, 'Password changed. Log in with the new one.', ok: true);
        Navigator.pop(context);
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _banner = e.message);
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final codes = context.read<AuthStore>().devOtp;
    final dev = (kDebugMode && codes != null) ? codes['reset'] : null;
    return _AuthShell(
      panelTitle: 'Locked out? It happens.',
      panelText: 'We will email you a code to set a new password.',
      children: [
        _Heading('Forgot your password?', _sent ? 'Enter the code we emailed you and choose a new password.' : 'Enter your email and we will send a 6-digit code to reset it.'),
        if (_banner != null) _Banner(_banner!),
        const SizedBox(height: 28),
        _Field(label: 'Email address', controller: _email, icon: Icons.mail_outline, hint: 'you@example.com', keyboard: TextInputType.emailAddress, error: _emailErr, enabled: !_sent),
        const SizedBox(height: 18),
        if (_sent) ...[
          _Field(label: '6-digit code', controller: _code, icon: Icons.pin_outlined, keyboard: TextInputType.number, maxLength: 6, error: _codeErr),
          if (dev != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text('Development code: $dev', style: const TextStyle(color: Brand.muted, fontSize: 12))),
          const SizedBox(height: 18),
          _Field(label: 'New password', controller: _pw, icon: Icons.lock_outline, hint: 'At least 8 characters', obscure: true, error: _pwErr),
          const SizedBox(height: 22),
          SignalButton(onPressed: _reset, busy: _busy, child: Text(_busy ? 'Changing…' : 'Change password')),
        ] else
          SignalButton(onPressed: _send, busy: _busy, child: Text(_busy ? 'Sending…' : 'Send code')),
        Padding(
          padding: const EdgeInsets.only(top: 24),
          child: InkWell(
            onTap: () => Navigator.pop(context),
            child: const Row(mainAxisSize: MainAxisSize.min, children: [
              Icon(Icons.arrow_back, size: 20, color: Brand.routeDark),
              SizedBox(width: 6),
              Text('Back to login', style: TextStyle(color: Brand.routeDark, fontWeight: FontWeight.w700)),
            ]),
          ),
        ),
      ],
    );
  }
}
