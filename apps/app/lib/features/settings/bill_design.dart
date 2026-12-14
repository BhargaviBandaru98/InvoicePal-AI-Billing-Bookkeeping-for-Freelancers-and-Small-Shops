import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/api.dart';
import '../../core/session.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../setup/shop_fields.dart';

/// The ink of each colour, as the server prints it (services/api/src/render/invoice.ts).
const _inks = {
  BillColor.black: Color(0xFF1A1A1A),
  BillColor.blue: Color(0xFF1D4E89),
  BillColor.green: Color(0xFF1B6B3A),
  BillColor.maroon: Color(0xFF8A1C2B),
};

/// Settings → Bill design (D38): how new bills look. The shop's name and the GST details are always printed.
class BillDesignForm extends ConsumerStatefulWidget {
  const BillDesignForm({super.key, required this.business});
  final Business business;

  @override
  ConsumerState<BillDesignForm> createState() => _BillDesignFormState();
}

class _BillDesignFormState extends ConsumerState<BillDesignForm> {
  late BillLayout _layout = widget.business.billStyle?.layout ?? BillLayout.plain;
  late BillColor _color = widget.business.billStyle?.color ?? BillColor.black;
  late BillFont _font = widget.business.billStyle?.font ?? BillFont.sans;
  late final _heading = TextEditingController(text: widget.business.billStyle?.heading);
  bool _saving = false;

  @override
  void dispose() {
    _heading.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final l = AppLocalizations.of(context);
    final session = ref.read(sessionProvider.notifier);
    final heading = _heading.text.trim();
    final change = wholeBusiness(widget.business).rebuild(
      (b) => b.billStyle
        ..layout = _layout
        ..color = _color
        ..font = _font
        ..heading = heading.isEmpty ? null : heading,
    );
    setState(() => _saving = true);
    try {
      session.businessChanged(await ref.read(accountApiProvider).updateBusiness(change));
      if (!mounted) return;
      showToast(context, l.settingsSaved);
      Navigator.of(context).pop();
    } on ApiError {
      if (mounted) showToast(context, l.saveFailed);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    Widget choice(String label, Widget chips) => Padding(
      padding: const EdgeInsets.only(top: Space.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: t.labelLarge),
          const SizedBox(height: Space.sm),
          chips,
        ],
      ),
    );
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(l.billDesign, style: t.titleLarge),
            const SizedBox(height: Space.xs),
            Text(l.billDesignHelp, style: t.bodySmall),
            const SizedBox(height: Space.lg),
            _Preview(business: widget.business, layout: _layout, ink: _inks[_color]!, heading: _heading),
            choice(
              l.billLayout,
              ChoiceChips<BillLayout>(
                options: {
                  BillLayout.plain: l.billLayoutPlain,
                  BillLayout.letterhead: l.billLayoutLetterhead,
                  BillLayout.billBook: l.billLayoutBook,
                },
                selected: _layout,
                onSelected: (v) => setState(() => _layout = v),
              ),
            ),
            choice(
              l.billColor,
              ChoiceChips<BillColor>(
                options: {
                  BillColor.black: l.colorBlack,
                  BillColor.blue: l.colorBlue,
                  BillColor.green: l.colorGreen,
                  BillColor.maroon: l.colorMaroon,
                },
                selected: _color,
                onSelected: (v) => setState(() => _color = v),
              ),
            ),
            choice(
              l.billLetters,
              ChoiceChips<BillFont>(
                options: {BillFont.sans: l.billLettersPlain, BillFont.serif: l.billLettersBook},
                selected: _font,
                onSelected: (v) => setState(() => _font = v),
              ),
            ),
            const SizedBox(height: Space.xs),
            Text(l.billLettersHelp, style: t.bodySmall),
            const SizedBox(height: Space.lg),
            TextFormField(
              controller: _heading,
              inputFormatters: [LengthLimitingTextInputFormatter(80)],
              decoration: InputDecoration(labelText: l.billHeading, helperText: l.billHeadingHelp, helperMaxLines: 3),
            ),
            const SizedBox(height: Space.lg),
            Wrap(
              alignment: WrapAlignment.end,
              spacing: Space.sm,
              runSpacing: Space.sm,
              children: [
                TextButton(onPressed: _saving ? null : () => Navigator.of(context).pop(), child: Text(l.cancel)),
                FilledButton(
                  onPressed: _saving ? null : _save,
                  child: _saving
                      ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2))
                      : Text(l.save),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// The top of a bill in the chosen look, on white paper in the dark theme too.
class _Preview extends StatelessWidget {
  const _Preview({required this.business, required this.layout, required this.ink, required this.heading});
  final Business business;
  final BillLayout layout;
  final Color ink;
  final TextEditingController heading;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final book = layout == BillLayout.billBook;
    final plain = layout == BillLayout.plain;
    final nameInk = book ? Colors.white : ink;
    final textInk = book ? Colors.white : const Color(0xFF1A1A1A);
    final align = plain ? TextAlign.start : TextAlign.center;
    final address = business.address;
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: book ? ink : const Color(0xFFDDDDDD), width: book ? 2 : 1),
      ),
      padding: const EdgeInsets.all(Space.sm),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            color: book ? ink : null,
            padding: const EdgeInsets.all(Space.sm),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                ListenableBuilder(
                  listenable: heading,
                  builder: (_, _) => heading.text.trim().isEmpty
                      ? const SizedBox.shrink()
                      : Text(
                          heading.text.trim(),
                          textAlign: align,
                          style: t.labelMedium?.copyWith(color: nameInk),
                        ),
                ),
                Text(
                  business.name,
                  textAlign: align,
                  style: (plain ? t.titleMedium : t.titleLarge)?.copyWith(color: nameInk),
                ),
                Text(
                  '${address.line1}, ${address.city} - ${address.pincode}',
                  textAlign: align,
                  style: t.bodySmall?.copyWith(color: textInk),
                ),
              ],
            ),
          ),
          Container(height: 2, color: ink),
          const SizedBox(height: Space.xl),
        ],
      ),
    );
  }
}
