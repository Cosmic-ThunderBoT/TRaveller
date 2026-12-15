import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';

class FavoritesScreen extends StatefulWidget {
  const FavoritesScreen({super.key});
  @override
  State<FavoritesScreen> createState() => _FavoritesScreenState();
}

class _FavoritesScreenState extends State<FavoritesScreen> {
  Key _key = UniqueKey();
  void _refresh() => setState(() => _key = UniqueKey());

  Future<Map<String, dynamic>> _load() async {
    final api = context.read<Api>();
    final r = await Future.wait([api.get('/me/favorites'), api.get('/routes')]);
    return {'favorites': r[0], 'routes': r[1]['routes']};
  }

  Future<void> _remove(String kind, String id) async {
    final r = await guard(context, () => context.read<Api>().delete('/me/favorites/$kind/$id'));
    if (r != null) _refresh();
  }

  Future<void> _addRoute(List<Map<String, dynamic>> routes, Set<String> saved) async {
    final options = routes.where((r) => !saved.contains(str(r['id']))).toList();
    if (options.isEmpty) return toast(context, 'All routes are already saved');
    final pick = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: ListView(shrinkWrap: true, children: [
          const Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, 8), child: Text('Save a route', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800))),
          for (final r in options) ListTile(leading: const Icon(Icons.route), title: Text(str(r['name'])), onTap: () => Navigator.pop(c, r)),
        ]),
      ),
    );
    if (pick == null || !mounted) return;
    final r = await guard(context, () => context.read<Api>().put('/me/favorites/route/${pick['id']}'));
    if (r != null) _refresh();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Saved routes and stops')),
        body: AsyncBody<Map<String, dynamic>>(
          key: _key,
          load: _load,
          builder: (c, data, reload) {
            final favs = mapOf(data['favorites']);
            final routes = listOf(favs['routes']);
            final stops = listOf(favs['stops']);
            return RefreshIndicator(
              onRefresh: reload,
              child: ListView(padding: const EdgeInsets.all(16), children: [
                Row(children: [
                  const Expanded(child: Text('Routes', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800))),
                  TextButton.icon(onPressed: () => _addRoute(listOf(data['routes']), routes.map((r) => str(r['id'])).toSet()), icon: const Icon(Icons.add), label: const Text('Add')),
                ]),
                if (routes.isEmpty) const Padding(padding: EdgeInsets.symmetric(vertical: 8), child: Text('No saved routes. Saved routes appear as quick buttons on the search screen.', style: TextStyle(color: Brand.muted))),
                for (final r in routes)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Panel(child: Row(children: [
                      const Icon(Icons.route, color: Brand.green),
                      const SizedBox(width: 12),
                      Expanded(child: Text(str(r['name']), style: const TextStyle(fontWeight: FontWeight.w700))),
                      IconButton(tooltip: 'Remove', icon: const Icon(Icons.delete_outline), onPressed: () => _remove('route', str(r['id']))),
                    ])),
                  ),
                const SizedBox(height: 16),
                const Text('Stops', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                if (stops.isEmpty) const Padding(padding: EdgeInsets.symmetric(vertical: 8), child: Text('No saved stops. Tap the star next to a stop when you pick one in search.', style: TextStyle(color: Brand.muted))),
                for (final s in stops)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Panel(child: Row(children: [
                      const Icon(Icons.place_outlined, color: Brand.green),
                      const SizedBox(width: 12),
                      Expanded(child: Text(str(s['name']), style: const TextStyle(fontWeight: FontWeight.w700))),
                      IconButton(tooltip: 'Remove', icon: const Icon(Icons.delete_outline), onPressed: () => _remove('stop', str(s['id']))),
                    ])),
                  ),
              ]),
            );
          },
        ),
      );
}
