import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'core/api.dart';
import 'core/auth_store.dart';
import 'core/inbox.dart';
import 'core/push.dart';
import 'core/realtime.dart';
import 'core/theme.dart';
import 'core/ui.dart';
import 'screens/auth_screens.dart';
import 'screens/loading_screen.dart';
import 'screens/shell.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final auth = AuthStore();
  final push = PushService();
  await Future.wait([auth.boot(), push.init()]);
  runApp(StmsApp(auth: auth, push: push));
}

class StmsApp extends StatelessWidget {
  const StmsApp({super.key, required this.auth, required this.push});
  final AuthStore auth;
  final PushService push;

  @override
  Widget build(BuildContext context) {
    return MultiProvider(
      providers: [
        ChangeNotifierProvider<AuthStore>.value(value: auth),
        Provider<Api>(create: (_) => Api(auth)),
        Provider<PushService>.value(value: push),
        Provider<RealtimeService>(create: (_) => RealtimeService(), dispose: (_, r) => r.dispose()),
        ChangeNotifierProvider<InboxStore>(create: (_) => InboxStore()),
      ],
      child: MaterialApp(
        title: 'Traveller',
        debugShowCheckedModeBanner: false,
        theme: buildTheme(),
        scaffoldMessengerKey: messengerKey,
        home: const Gate(),
      ),
    );
  }
}

/// Chooses the first screen from the sign-in state. The loading screen stays until two things
/// are true: the saved session has been checked, and the loading animation has played out
/// (or the person tapped Skip). A 6 second safety timer means it can never trap anyone.
class Gate extends StatefulWidget {
  const Gate({super.key});
  @override
  State<Gate> createState() => _GateState();
}

class _GateState extends State<Gate> {
  bool _introDone = false;
  Timer? _safety;

  @override
  void initState() {
    super.initState();
    _safety = Timer(const Duration(seconds: 9), _endIntro);
  }

  void _endIntro() {
    if (mounted && !_introDone) setState(() => _introDone = true);
  }

  @override
  void dispose() {
    _safety?.cancel();
    super.dispose();
  }

  static const _loadingKey = ValueKey('loading');

  // The loading screen eases out (fades and settles back slightly) while the next screen
  // fades in and rises a few pixels into place.
  Widget _transition(Widget child, Animation<double> animation) {
    if (child.key == _loadingKey) {
      return FadeTransition(
        opacity: CurvedAnimation(parent: animation, curve: Curves.easeInOut),
        child: ScaleTransition(scale: Tween<double>(begin: 1.05, end: 1.0).animate(CurvedAnimation(parent: animation, curve: Curves.easeOut)), child: child),
      );
    }
    return FadeTransition(
      opacity: CurvedAnimation(parent: animation, curve: const Interval(0.3, 1.0, curve: Curves.easeOut)),
      child: SlideTransition(
        position: Tween<Offset>(begin: const Offset(0, 0.03), end: Offset.zero).animate(CurvedAnimation(parent: animation, curve: Curves.easeOutCubic)),
        child: child,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthStore>();
    final Widget child;
    if (auth.booting || !_introDone) {
      child = LoadingScreen(key: _loadingKey, ready: !auth.booting, onFinished: _endIntro);
    } else if (!auth.signedIn) {
      child = const LoginScreen(key: ValueKey('login'));
    } else if (!auth.verified) {
      child = const VerifyScreen(key: ValueKey('verify'));
    } else {
      child = const Shell(key: ValueKey('shell'));
    }
    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 750),
      switchInCurve: Curves.linear,
      switchOutCurve: Curves.linear,
      transitionBuilder: _transition,
      child: child,
    );
  }
}
