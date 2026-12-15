import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'core/api.dart';
import 'core/auth_store.dart';
import 'core/realtime.dart';
import 'core/theme.dart';
import 'core/tracking_service.dart';
import 'core/ui.dart';
import 'screens/login_screen.dart';
import 'screens/trips_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final auth = AuthStore();
  await auth.boot();
  runApp(DriverApp(auth: auth));
}

class DriverApp extends StatelessWidget {
  const DriverApp({super.key, required this.auth});
  final AuthStore auth;

  @override
  Widget build(BuildContext context) {
    final api = Api(auth);
    final realtime = RealtimeService();
    return MultiProvider(
      providers: [
        ChangeNotifierProvider<AuthStore>.value(value: auth),
        Provider<Api>.value(value: api),
        Provider<RealtimeService>(create: (_) => realtime, dispose: (_, r) => r.dispose()),
        ChangeNotifierProvider<TrackingService>(create: (_) => TrackingService(api, realtime)),
      ],
      child: MaterialApp(
        title: 'TRaveller Driver',
        debugShowCheckedModeBanner: false,
        theme: buildTheme(),
        scaffoldMessengerKey: messengerKey,
        home: const Gate(),
      ),
    );
  }
}

/// Signed out: login. Signed in: the trip list. Keeps the socket connected with the current token.
class Gate extends StatelessWidget {
  const Gate({super.key});
  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthStore>();
    if (auth.booting) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (!auth.signedIn) return const LoginScreen();
    context.read<RealtimeService>().connect(auth.accessToken!);
    return const TripsScreen();
  }
}
