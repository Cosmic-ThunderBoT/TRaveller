import 'package:flutter/foundation.dart';
import 'api.dart';

class InboxStore extends ChangeNotifier {
  int unread = 0;

  Future<void> refresh(Api api) async {
    try {
      final r = await api.get('/notifications', query: {'limit': 1});
      unread = (r['unread'] as num?)?.toInt() ?? 0;
      notifyListeners();
    } catch (_) {/* badge stays as is */}
  }

  void bump() {
    unread += 1;
    notifyListeners();
  }

  void clear() {
    unread = 0;
    notifyListeners();
  }
}
