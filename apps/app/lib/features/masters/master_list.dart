import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/theme.dart';
import '../../ui/tokens.dart';

/// One page from the API: the rows and the offset of the next page (null on the last page).
typedef MasterPage<T> = ({List<T> rows, int? nextOffset});

/// The list part shared by Customers, Items, Bills and Agent runs: title, Add button (if any), search, a filter
/// ("show archived", or one choice of [filters]), loading, empty and error states, and "Show more".
/// [load] gets the index of the chosen filter (0 when there are no [filters]).
class MasterList<T> extends StatefulWidget {
  const MasterList({
    super.key,
    required this.title,
    this.addLabel = '',
    required this.searchHint,
    required this.emptyIcon,
    required this.emptyTitle,
    required this.emptyBody,
    required this.load,
    required this.rowBuilder,
    this.onAdd,
    required this.onOpen,
    this.filters,
    this.savedToast = true,
    this.reloadKey,
  });

  final String title;
  final String addLabel;
  final String searchHint;
  final IconData emptyIcon;
  final String emptyTitle;
  final String emptyBody;
  final Future<MasterPage<T>> Function({String? query, required bool includeArchived, required int filter, required int offset}) load;
  final Widget Function(BuildContext context, T row) rowBuilder;

  /// Open the form; true when something was saved, so the list reloads. No Add button when null.
  final Future<bool> Function()? onAdd;
  final Future<bool> Function(T row) onOpen;

  /// Labels of single-choice filter chips shown instead of "show archived"; the first is the default.
  final List<String>? filters;

  /// Show "Saved" when a form returns true (bills show their own messages).
  final bool savedToast;

  /// The list reloads when this changes, e.g. after money changes in another tab (balances, bill status).
  final Object? reloadKey;

  @override
  State<MasterList<T>> createState() => _MasterListState<T>();
}

class _MasterListState<T> extends State<MasterList<T>> {
  final _search = TextEditingController();
  Timer? _debounce;
  bool _includeArchived = false;
  int _filter = 0;
  List<T> _rows = [];
  int? _nextOffset;
  bool _loading = true;
  bool _loadingMore = false;
  bool _failed = false;

  /// Only the newest request may update the list (typing fast starts several).
  int _generation = 0;

  @override
  void initState() {
    super.initState();
    _reload();
  }

  @override
  void didUpdateWidget(MasterList<T> old) {
    super.didUpdateWidget(old);
    if (old.reloadKey != widget.reloadKey) _reload();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  String? get _query => _search.text.trim().isEmpty ? null : _search.text.trim();

  Future<void> _reload() async {
    final generation = ++_generation;
    setState(() {
      _loading = true;
      _failed = false;
    });
    try {
      final page = await widget.load(query: _query, includeArchived: _includeArchived, filter: _filter, offset: 0);
      if (!mounted || generation != _generation) return;
      setState(() {
        _rows = page.rows;
        _nextOffset = page.nextOffset;
      });
    } catch (_) {
      if (mounted && generation == _generation) setState(() => _failed = true);
    } finally {
      if (mounted && generation == _generation) setState(() => _loading = false);
    }
  }

  Future<void> _more() async {
    final offset = _nextOffset;
    if (offset == null) return;
    final generation = _generation;
    setState(() => _loadingMore = true);
    try {
      final page = await widget.load(query: _query, includeArchived: _includeArchived, filter: _filter, offset: offset);
      if (!mounted || generation != _generation) return;
      setState(() {
        _rows = [..._rows, ...page.rows];
        _nextOffset = page.nextOffset;
      });
    } catch (_) {
      if (mounted) showToast(context, AppLocalizations.of(context).loadFailed);
    } finally {
      if (mounted) setState(() => _loadingMore = false);
    }
  }

  void _onSearch(String _) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 300), _reload);
  }

  Future<void> _afterForm(Future<bool> form) async {
    if (await form && mounted) {
      if (widget.savedToast) showToast(context, AppLocalizations.of(context).saved);
      await _reload();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final phone = screenSizeOf(context) == ScreenSize.phone;
    return SingleChildScrollView(
      padding: EdgeInsets.all(phone ? Space.lg : Space.xxl - 4),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 1180),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: Space.md,
              runSpacing: Space.md,
              children: [
                Text(widget.title, style: phone ? t.headlineSmall : t.headlineLarge),
                if (widget.onAdd case final onAdd?)
                  FilledButton.icon(
                    onPressed: () => _afterForm(onAdd()),
                    icon: const Icon(Icons.add),
                    label: Text(widget.addLabel),
                  ),
              ],
            ),
            const SizedBox(height: Space.lg),
            TextField(
              controller: _search,
              onChanged: _onSearch,
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(prefixIcon: const Icon(Icons.search), hintText: widget.searchHint),
            ),
            const SizedBox(height: Space.md),
            Align(
              alignment: Alignment.centerLeft,
              child: switch (widget.filters) {
                final filters? => ChoiceChips<int>(
                    options: {for (final (i, label) in filters.indexed) i: label},
                    selected: _filter,
                    onSelected: (i) {
                      setState(() => _filter = i);
                      _reload();
                    },
                  ),
                null => FilterChip(
                    label: Text(l.showArchived),
                    selected: _includeArchived,
                    onSelected: (v) {
                      setState(() => _includeArchived = v);
                      _reload();
                    },
                  ),
              },
            ),
            const SizedBox(height: Space.lg),
            AppCard(padding: EdgeInsets.zero, child: _body(l)),
            if (_nextOffset != null && !_loading) ...[
              const SizedBox(height: Space.md),
              Center(
                child: TextButton(
                  onPressed: _loadingMore ? null : _more,
                  child: _loadingMore
                      ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2))
                      : Text(l.loadMore),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _body(AppLocalizations l) {
    if (_loading) {
      return const Padding(
        padding: EdgeInsets.all(Space.lg),
        child: Column(
          children: [Skeleton(), SizedBox(height: Space.md), Skeleton(), SizedBox(height: Space.md), Skeleton()],
        ),
      );
    }
    if (_failed) {
      return EmptyState(
        icon: Icons.cloud_off_outlined,
        title: l.loadFailed,
        body: '',
        action: TextButton(onPressed: _reload, child: Text(l.tryAgain)),
      );
    }
    if (_rows.isEmpty) {
      final query = _query;
      return query == null
          ? EmptyState(icon: widget.emptyIcon, title: widget.emptyTitle, body: widget.emptyBody)
          : EmptyState(icon: Icons.search_off, title: l.noMatches(query), body: '');
    }
    return Column(
      children: [
        for (final (i, row) in _rows.indexed) ...[
          if (i > 0) const Divider(height: 1),
          InkWell(onTap: () => _afterForm(widget.onOpen(row)), child: widget.rowBuilder(context, row)),
        ],
      ],
    );
  }
}

/// Small coloured label, e.g. "Archived" or "Low stock".
class TagLabel extends StatelessWidget {
  const TagLabel(this.text, {super.key, this.warning = false});
  final String text;
  final bool warning;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: warning ? scheme.errorContainer : c.surface2,
        borderRadius: BorderRadius.circular(Radii.pill),
      ),
      child: Text(
        text,
        style: bodyFont(size: 12, weight: FontWeight.w600, color: warning ? scheme.onErrorContainer : c.muted),
      ),
    );
  }
}
