import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/auth_store.dart';
import '../core/config.dart';
import '../core/theme.dart';
import '../core/ui.dart';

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
  String? _error;

  Future<void> _submit() async {
    if (_id.text.trim().isEmpty || _pw.text.isEmpty) {
      setState(() => _error = 'Enter your email or phone and your password.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await context.read<AuthStore>().login(_id.text.trim(), _pw.text);
    } catch (e) {
      if (mounted) setState(() => _error = errText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Brand.asphalt,
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 420),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Container(
                      width: 46,
                      height: 46,
                      decoration: BoxDecoration(color: Brand.signal, borderRadius: BorderRadius.circular(12)),
                      child: const Icon(Icons.directions_bus, color: Brand.asphalt),
                    ),
                    const SizedBox(width: 12),
                    Text('TRaveller', style: display(size: 26, color: Colors.white)),
                    const SizedBox(width: 8),
                    const Pill('DRIVER', color: Brand.signal),
                  ]),
                  const SizedBox(height: 28),
                  Text('Start your shift', style: display(size: 32, color: Colors.white)),
                  const SizedBox(height: 6),
                  const Text('Sign in with the driver login your operator gave you.', style: TextStyle(color: Color(0xFFB9C5CD))),
                  const SizedBox(height: 24),
                  Panel(
                    padding: const EdgeInsets.all(20),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      TextField(
                        controller: _id,
                        keyboardType: TextInputType.emailAddress,
                        autofillHints: const [AutofillHints.username],
                        decoration: deco('Email or phone', icon: Icons.person_outline),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: _pw,
                        obscureText: _hide,
                        autofillHints: const [AutofillHints.password],
                        onSubmitted: (_) => _submit(),
                        decoration: deco('Password', icon: Icons.lock_outline).copyWith(
                          suffixIcon: IconButton(
                            tooltip: _hide ? 'Show password' : 'Hide password',
                            icon: Icon(_hide ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                            onPressed: () => setState(() => _hide = !_hide),
                          ),
                        ),
                      ),
                      if (_error != null) ...[
                        const SizedBox(height: 12),
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(color: Brand.errBg, borderRadius: BorderRadius.circular(10)),
                          child: Text(_error!, style: const TextStyle(color: Brand.errFg)),
                        ),
                      ],
                      const SizedBox(height: 18),
                      SignalButton(onPressed: _busy ? null : _submit, child: Text(_busy ? 'Signing in...' : 'Sign in')),
                    ]),
                  ),
                  const SizedBox(height: 16),
                  const Text('Server: ${AppConfig.apiUrl}', style: TextStyle(color: Color(0xFF8A9AA6), fontSize: 12)),
                ]),
              ),
            ),
          ),
        ),
      );
}
