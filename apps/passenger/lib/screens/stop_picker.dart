import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/format.dart';
import '../core/theme.dart';
import '../core/ui.dart';

/// Pops with {id, name, lat, lng}. Saved stops show first and can be starred.
class StopPicker extends StatefulWidget {
  const StopPicker({super.key, required this.title, this.exclude, this.kind});
  final String title;
  final dynamic exclude;
  final String? kind; // only stops on intercity or intracity routes
  @override
  State<StopPicker> createState() => _StopPickerState();
}

class _StopPickerState extends State<StopPicker> {
  final _q = TextEditingController();
  Timer? _debounce;
  List<Map<String, dynamic>> _stops = [];
  Set<String> _saved = {};
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
    _loadSaved();
  }

  Future<void> _loadSaved() async {
    try {
      final r = await context.read<Api>().get('/me/favorites');
      if (mounted) setState(() => _saved = listOf(r['stops']).map((s) => str(s['id'])).toSet());
    } catch (_) {/* stars just stay empty */}
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final r = await context.read<Api>().get('/stops', query: {
        if (_q.text.trim().isNotEmpty) 'q': _q.text.trim(),
        if (widget.kind != null) 'kind': widget.kind,
      });
      if (!mounted) return;
      setState(() {
        _stops = listOf(r['stops']).where((s) => s['id'] != widget.exclude).toList();
        _loading = false;
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = errText(e);
          _loading = false;
        });
      }
    }
  }

  Future<void> _toggle(Map<String, dynamic> s) async {
    final id = str(s['id']);
    final api = context.read<Api>();
    final was = _saved.contains(id);
    setState(() => was ? _saved.remove(id) : _saved.add(id));
    try {
      if (was) {
        await api.delete('/me/favorites/stop/$id');
      } else {
        await api.put('/me/favorites/stop/$id');
      }
    } catch (e) {
      if (mounted) {
        setState(() => was ? _saved.add(id) : _saved.remove(id));
        toast(context, errText(e), error: true);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final sorted = [..._stops]..sort((a, b) {
        final sa = _saved.contains(str(a['id'])) ? 0 : 1;
        final sb = _saved.contains(str(b['id'])) ? 0 : 1;
        return sa != sb ? sa - sb : str(a['name']).compareTo(str(b['name']));
      });
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: TextField(
            controller: _q,
            autofocus: true,
            decoration: deco('Search stops', icon: Icons.search),
            onChanged: (_) {
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 250), _load);
            },
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null
                  ? EmptyState(icon: Icons.cloud_off, title: 'Could not load stops', message: _error, action: _load)
                  : sorted.isEmpty
                      ? const EmptyState(icon: Icons.search_off, title: 'No stop with that name', message: 'Try a shorter name, like the city.')
                      : ListView.builder(
                          itemCount: sorted.length,
                          itemBuilder: (c, i) {
                            final s = sorted[i];
                            final saved = _saved.contains(str(s['id']));
                            return ListTile(
                              leading: const Icon(Icons.place_outlined),
                              title: Text(str(s['name']), style: const TextStyle(fontWeight: FontWeight.w600)),
                              trailing: IconButton(
                                tooltip: saved ? 'Remove from saved stops' : 'Save stop',
                                icon: Icon(saved ? Icons.star : Icons.star_border, color: saved ? Brand.amber : Brand.muted),
                                onPressed: () => _toggle(s),
                              ),
                              onTap: () => Navigator.pop(context, s),
                            );
                          },
                        ),
        ),
      ]),
    );
  }
}
