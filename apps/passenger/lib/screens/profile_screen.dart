import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/auth_store.dart';
import '../core/realtime.dart';
import '../core/theme.dart';
import '../core/format.dart';
import '../core/ui.dart';
import 'favorites_screen.dart';
import 'feedback_screen.dart';
import 'home_picker.dart';
import 'payments_screen.dart';

class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key});

  Future<void> _edit(BuildContext context) async {
    final auth = context.read<AuthStore>();
    final name = TextEditingController(text: auth.name);
    final phone = TextEditingController(text: str(auth.user?['phone']));
    final api = context.read<Api>();
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (c) => Padding(
        padding: EdgeInsets.fromLTRB(20, 4, 20, MediaQuery.of(c).viewInsets.bottom + 20),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Edit profile', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
          const SizedBox(height: 16),
          TextField(controller: name, textCapitalization: TextCapitalization.words, decoration: deco('Full name')),
          const SizedBox(height: 12),
          TextField(controller: phone, keyboardType: TextInputType.phone, decoration: deco('Mobile number')),
          const SizedBox(height: 6),
          const Text('If you change your number, we will ask you to confirm the new one.', style: TextStyle(color: Brand.muted, fontSize: 12)),
          const SizedBox(height: 16),
          SignalButton(
            onPressed: () async {
              final r = await guard(c, () => api.patch('/me', body: {'name': name.text.trim(), 'phone': phone.text.trim()}));
              if (r != null) {
                auth.updateUser(mapOf(r['user']));
                if (c.mounted) Navigator.pop(c);
              }
            },
            child: const Text('Save changes'),
          ),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthStore>();
    final u = auth.user ?? {};
    final home = auth.home;
    return Scaffold(
      appBar: AppBar(title: const Text('Account')),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
        Panel(
          child: Row(children: [
            CircleAvatar(radius: 28, backgroundColor: Brand.green, child: Text(auth.name.isEmpty ? '?' : auth.name[0].toUpperCase(), style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w800))),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(auth.name, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                Text(str(u['email']), style: const TextStyle(color: Brand.muted)),
                Text(str(u['phone']), style: const TextStyle(color: Brand.muted)),
                const SizedBox(height: 6),
                Wrap(spacing: 6, children: [
                  Pill(u['email_verified'] == true ? 'Email confirmed' : 'Email not confirmed', color: u['email_verified'] == true ? Brand.green : Brand.danger),
                  Pill(u['phone_verified'] == true ? 'Phone confirmed' : 'Phone not confirmed', color: u['phone_verified'] == true ? Brand.green : Brand.danger),
                ]),
              ]),
            ),
            IconButton(tooltip: 'Edit profile', icon: const Icon(Icons.edit_outlined), onPressed: () => _edit(context)),
          ]),
        ),
        const SizedBox(height: 14),
        _Tile(icon: Icons.home_outlined, title: 'Home location', subtitle: home == null ? 'Not set. Needed for leave-home reminders.' : (str(home['label']).isEmpty ? 'Saved on the map' : str(home['label'])), onTap: () => go(context, const HomePickerScreen())),
        _Tile(icon: Icons.star_outline, title: 'Saved routes and stops', subtitle: 'Quick access to your regular trips', onTap: () => go(context, const FavoritesScreen())),
        _Tile(icon: Icons.account_balance_wallet_outlined, title: 'Payments and refunds', subtitle: 'Everything you paid, got back or sold', onTap: () => go(context, const PaymentsScreen())),
        _Tile(icon: Icons.receipt_long_outlined, title: 'Booking history', subtitle: 'All bookings including cancelled ones', onTap: () => go(context, const BookingHistoryScreen())),
        _Tile(icon: Icons.rate_review_outlined, title: 'Complaints and suggestions', subtitle: 'Tell us what went wrong or what to improve', onTap: () => go(context, const FeedbackScreen())),
        const SizedBox(height: 14),
        OutlinedButton.icon(
          icon: const Icon(Icons.logout),
          onPressed: () async {
            context.read<RealtimeService>().disconnect();
            await context.read<AuthStore>().logout();
          },
          label: const Text('Sign out'),
        ),
      ]),
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({required this.icon, required this.title, required this.subtitle, required this.onTap});
  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Panel(
          onTap: onTap,
          child: Row(children: [
            Icon(icon, color: Brand.green),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                Text(subtitle, style: const TextStyle(color: Brand.muted, fontSize: 13)),
              ]),
            ),
            const Icon(Icons.chevron_right, color: Brand.muted),
          ]),
        ),
      );
}
