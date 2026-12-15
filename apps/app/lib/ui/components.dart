import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import 'tokens.dart';

/// Marigold call-to-action used for voice capture and attention.
class AccentButton extends StatelessWidget {
  const AccentButton({super.key, required this.label, required this.onPressed, this.icon});
  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final style = FilledButton.styleFrom(backgroundColor: c.accent, foregroundColor: c.onAccent);
    return icon == null
        ? FilledButton(style: style, onPressed: onPressed, child: Text(label))
        : FilledButton.icon(style: style, onPressed: onPressed, icon: Icon(icon), label: Text(label));
  }
}

/// How a bill's state is shown. Named apart from the API's InvoiceStatus, which it is mapped from.
enum BadgeStatus { paid, partPaid, due, overdue, draft, cancelled }

/// Status pill. The caller may pass longer text, e.g. "Overdue 6 days".
class StatusBadge extends StatelessWidget {
  const StatusBadge(this.status, {super.key, this.text});
  final BadgeStatus status;
  final String? text;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final l = AppLocalizations.of(context);
    final (fg, bg, label) = switch (status) {
      BadgeStatus.paid => (c.paid, c.paidSoft, l.statusPaid),
      BadgeStatus.partPaid => (c.due, c.dueSoft, l.statusPartPaid),
      BadgeStatus.due => (c.due, c.dueSoft, l.statusDue),
      BadgeStatus.overdue => (c.overdue, c.overdueSoft, l.statusOverdue),
      BadgeStatus.draft => (c.draft, c.draftSoft, l.statusDraft),
      BadgeStatus.cancelled => (c.draft, c.draftSoft, l.statusCancelled),
    };
    return AnimatedContainer(
      duration: Motion.fast(context),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(Radii.pill)),
      child: Text(
        text ?? label,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(color: fg),
      ),
    );
  }
}

/// Card with the design's border and corners.
class AppCard extends StatelessWidget {
  const AppCard({super.key, required this.child, this.padding = const EdgeInsets.all(Space.lg)});
  final Widget child;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) => Card(child: Padding(padding: padding, child: child));
}

/// Labelled text input: label above, 44 px tall field.
class AppTextField extends StatelessWidget {
  const AppTextField({super.key, required this.label, this.controller, this.hint, this.keyboardType, this.maxLength});
  final String label;
  final String? hint;
  final TextEditingController? controller;
  final TextInputType? keyboardType;
  final int? maxLength;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(label, style: Theme.of(context).textTheme.bodySmall),
        const SizedBox(height: 6),
        TextField(
          controller: controller,
          keyboardType: keyboardType,
          maxLength: maxLength,
          decoration: InputDecoration(hintText: hint),
        ),
      ],
    );
  }
}

class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.icon, required this.title, required this.body, this.action});
  final IconData icon;
  final String title;
  final String body;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final t = Theme.of(context).textTheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(Space.xl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 64,
              height: 64,
              decoration: BoxDecoration(color: c.primarySoft, shape: BoxShape.circle),
              child: Icon(icon, color: c.primary, size: 28),
            ),
            const SizedBox(height: Space.lg),
            Text(title, style: t.titleLarge, textAlign: TextAlign.center),
            const SizedBox(height: Space.sm),
            Text(body, style: t.bodyMedium?.copyWith(color: c.muted), textAlign: TextAlign.center),
            if (action != null) ...[const SizedBox(height: Space.lg), action!],
          ],
        ),
      ),
    );
  }
}

/// Grey placeholder block shown while data loads. Pulses gently unless reduced motion is on.
class Skeleton extends StatefulWidget {
  const Skeleton({super.key, this.width, this.height = 16});
  final double? width;
  final double height;

  @override
  State<Skeleton> createState() => _SkeletonState();
}

class _SkeletonState extends State<Skeleton> with SingleTickerProviderStateMixin {
  late final AnimationController _pulse =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 900));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _pulse.stop();
    } else if (!_pulse.isAnimating) {
      _pulse.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return FadeTransition(
      opacity: Tween(begin: 0.55, end: 1.0).animate(_pulse),
      child: Container(
        width: widget.width,
        height: widget.height,
        decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(6)),
      ),
    );
  }
}

/// Short confirmation message at the bottom of the screen.
void showToast(BuildContext context, String message) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message), duration: const Duration(seconds: 3)));
}

/// Bottom sheet with the design's surface, corners and drag handle.
Future<T?> showAppSheet<T>(BuildContext context, {required WidgetBuilder builder}) {
  return showModalBottomSheet<T>(
    context: context,
    // Above the whole shell: on phones the shell's bottom bar would otherwise cover the sheet.
    useRootNavigator: true,
    isScrollControlled: true,
    builder: (context) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(Space.xl, 0, Space.xl, Space.xl),
        child: builder(context),
      ),
    ),
  );
}

/// One choice out of a few, as chips that wrap to a new line instead of squeezing long labels
/// (SegmentedButton clipped Telugu and Hindi labels).
/// Asks for a whole number from [min] to [max]; returns null when closed.
class NumberDialog extends StatefulWidget {
  const NumberDialog({super.key, required this.title, required this.min, required this.max, this.help});
  final String title;
  final int min;
  final int max;
  final String? help;

  @override
  State<NumberDialog> createState() => _NumberDialogState();
}

class _NumberDialogState extends State<NumberDialog> {
  final _text = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  void _done() {
    final n = int.tryParse(_text.text.trim());
    if (n != null && n >= widget.min && n <= widget.max) return Navigator.of(context).pop(n);
    setState(() => _error = AppLocalizations.of(context).errNumberRange('${widget.min}', '${widget.max}'));
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(widget.title),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          spacing: Space.md,
          children: [
            TextField(
              controller: _text,
              autofocus: true,
              keyboardType: TextInputType.number,
              decoration: InputDecoration(hintText: '${widget.min} – ${widget.max}', errorText: _error, errorMaxLines: 3),
              onSubmitted: (_) => _done(),
            ),
            if (widget.help case final help?) Text(help),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(l.cancel)),
        FilledButton(onPressed: _done, child: Text(l.save)),
      ],
    );
  }
}

class ChoiceChips<T> extends StatelessWidget {
  const ChoiceChips({super.key, required this.options, required this.selected, required this.onSelected});
  final Map<T, String> options;
  final T? selected;
  final ValueChanged<T> onSelected;

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: Space.sm,
      runSpacing: Space.sm,
      children: [
        for (final MapEntry(:key, :value) in options.entries)
          ChoiceChip(
            label: Text(value),
            selected: key == selected,
            showCheckmark: false,
            materialTapTargetSize: MaterialTapTargetSize.padded,
            onSelected: (_) => onSelected(key),
          ),
      ],
    );
  }
}
