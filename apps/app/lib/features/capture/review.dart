import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../ui/tokens.dart';
import '../invoices/invoice_common.dart' show chargesGst, currentBusiness;

/// What the owner must check on a drafted bill (FR-1.4, D21), in their language.
String flagText(AppLocalizations l, CaptureFlag flag, {required bool taxed}) {
  final said = flag.said ?? '';
  return switch (flag.code) {
    CaptureFlagCodeEnum.customerNotMatched => l.flagCustomerNotMatched(said),
    CaptureFlagCodeEnum.customerMatchLow => l.flagCustomerLow(said),
    CaptureFlagCodeEnum.customerMatchedByAi => l.flagCustomerAi(said),
    CaptureFlagCodeEnum.itemNotMatched => taxed ? l.flagItemNotMatched(said) : l.flagItemNotMatchedNoGst(said),
    CaptureFlagCodeEnum.itemMatchLow => l.flagItemLow(said),
    CaptureFlagCodeEnum.itemMatchedByAi => l.flagItemAi(said),
    CaptureFlagCodeEnum.unitDiffers => l.flagUnit(said),
    CaptureFlagCodeEnum.noRate => l.flagNoRate,
    CaptureFlagCodeEnum.totalDiffers => l.flagTotal(said),
    CaptureFlagCodeEnum.discountDropped => l.flagDiscount,
    _ => l.flagUnsure(said),
  };
}

/// Flags about which customer or item a line is: choosing one clears them.
const itemFlagCodes = {
  CaptureFlagCodeEnum.itemNotMatched,
  CaptureFlagCodeEnum.itemMatchLow,
  CaptureFlagCodeEnum.itemMatchedByAi,
};
const customerFlagCodes = {
  CaptureFlagCodeEnum.customerNotMatched,
  CaptureFlagCodeEnum.customerMatchLow,
  CaptureFlagCodeEnum.customerMatchedByAi,
};

/// The flags of [capture] per line of its saved draft, without those the owner has answered since (an item or a
/// price put on the line). None when the lines no longer match the reading: a line added or removed and saved
/// since would put a flag on the wrong line.
List<List<CaptureFlag>> lineFlags(Capture? capture, List<InvoiceLine> lines) {
  final flags = [for (final _ in lines) <CaptureFlag>[]];
  final reading = capture?.extraction;
  if (capture == null || reading == null || reading.items.length != lines.length) return flags;
  for (final f in capture.flags) {
    final at = f.line;
    if (at == null || at >= lines.length) continue;
    final answered = switch (f.code) {
      CaptureFlagCodeEnum.itemNotMatched => lines[at].itemId != null,
      CaptureFlagCodeEnum.noRate => lines[at].ratePaise > 0,
      _ => false,
    };
    if (!answered) flags[at].add(f);
  }
  return flags;
}

/// The flags about the customer, without "not in your list" once the saved draft has one.
List<CaptureFlag> customerFlags(Capture? capture, String? customerId) => [
  ...?capture?.flags.where(
    (f) =>
        f.line == null &&
        f.code != CaptureFlagCodeEnum.totalDiffers &&
        !(f.code == CaptureFlagCodeEnum.customerNotMatched && customerId != null),
  ),
];

/// A card's border in the attention colour while it has something to check.
ShapeBorder flaggedShape(BuildContext context) => RoundedRectangleBorder(
  borderRadius: BorderRadius.circular(Radii.card),
  side: BorderSide(color: AppColors.of(context).accent, width: 2),
);

/// The messages under a flagged customer or line.
class FlagNotes extends ConsumerWidget {
  const FlagNotes(this.flags, {super.key});
  final List<CaptureFlag> flags;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final taxed = chargesGst(currentBusiness(ref));
    final t = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final f in flags)
          Padding(
            padding: const EdgeInsets.only(top: Space.xs),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.error_outline, size: 18, color: AppColors.of(context).due),
                const SizedBox(width: Space.xs + 2),
                Expanded(child: Text(flagText(l, f, taxed: taxed), style: t.bodyMedium)),
              ],
            ),
          ),
      ],
    );
  }
}

/// Top of a drafted bill: what was said, written or photographed, and what to check on the whole bill.
class CaptureSummary extends StatelessWidget {
  const CaptureSummary({super.key, required this.capture, required this.billFlags, required this.anyFlags});
  final Capture capture;

  /// Flags about the whole bill, e.g. a total that differs.
  final List<CaptureFlag> billFlags;

  /// Whether anything on the bill still needs checking.
  final bool anyFlags;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final source = switch (capture.kind) {
      CaptureKind.audio => capture.transcript == null ? null : l.youSaid(capture.transcript!),
      CaptureKind.image => l.readFromPhoto,
      _ => capture.text == null ? null : l.youWrote(capture.text!),
    };
    return Card(
      shape: anyFlags ? flaggedShape(context) : null,
      child: Padding(
        padding: const EdgeInsets.all(Space.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(l.checkBeforeIssue, style: t.titleMedium),
            if (source != null) ...[
              const SizedBox(height: Space.xs),
              Text(source, style: t.bodyMedium?.copyWith(color: AppColors.of(context).muted)),
            ],
            if (!anyFlags) ...[const SizedBox(height: Space.xs), Text(l.allMatched, style: t.bodyMedium)],
            if (billFlags.isNotEmpty) FlagNotes(billFlags),
          ],
        ),
      ),
    );
  }
}
