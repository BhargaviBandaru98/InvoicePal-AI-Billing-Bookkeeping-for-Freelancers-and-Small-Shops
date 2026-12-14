import 'package:material_ui/material_ui.dart';

/// Colour tokens from the approved design (docs/design). Every colour has a light and a dark value.
@immutable
class AppColors extends ThemeExtension<AppColors> {
  const AppColors({
    required this.bg,
    required this.surface,
    required this.surface2,
    required this.text,
    required this.muted,
    required this.border,
    required this.primary,
    required this.onPrimary,
    required this.primarySoft,
    required this.accent,
    required this.onAccent,
    required this.paid,
    required this.paidSoft,
    required this.due,
    required this.dueSoft,
    required this.overdue,
    required this.overdueSoft,
    required this.draft,
    required this.draftSoft,
  });

  final Color bg, surface, surface2, text, muted, border;
  final Color primary, onPrimary, primarySoft, accent, onAccent;
  final Color paid, paidSoft, due, dueSoft, overdue, overdueSoft, draft, draftSoft;

  static const light = AppColors(
    bg: Color(0xFFFAF8F3),
    surface: Color(0xFFFFFFFF),
    surface2: Color(0xFFF3F0E8),
    text: Color(0xFF14201C),
    muted: Color(0xFF5B6B66),
    border: Color(0xFFE5E1D8),
    primary: Color(0xFF0F766E),
    onPrimary: Color(0xFFFFFFFF),
    primarySoft: Color(0xFFE3F1EE),
    accent: Color(0xFFF59E0B),
    onAccent: Color(0xFF3B2600),
    paid: Color(0xFF15803D),
    paidSoft: Color(0xFFE4F4EA),
    due: Color(0xFFB45309),
    dueSoft: Color(0xFFFDF0DF),
    overdue: Color(0xFFB91C1C),
    overdueSoft: Color(0xFFFBE9E9),
    draft: Color(0xFF64748B),
    draftSoft: Color(0xFFEEF1F4),
  );

  static const dark = AppColors(
    bg: Color(0xFF0B1412),
    surface: Color(0xFF121D1A),
    surface2: Color(0xFF18251F),
    text: Color(0xFFE7EFEC),
    muted: Color(0xFF93A39E),
    border: Color(0xFF22312D),
    primary: Color(0xFF2DD4BF),
    onPrimary: Color(0xFF042F2E),
    primarySoft: Color(0xFF0F2E2A),
    accent: Color(0xFFFBBF24),
    onAccent: Color(0xFF3B2600),
    paid: Color(0xFF4ADE80),
    paidSoft: Color(0xFF10291A),
    due: Color(0xFFFBBF24),
    dueSoft: Color(0xFF2E2410),
    overdue: Color(0xFFF87171),
    overdueSoft: Color(0xFF2E1414),
    draft: Color(0xFF94A3B8),
    draftSoft: Color(0xFF1C2427),
  );

  static AppColors of(BuildContext context) => Theme.of(context).extension<AppColors>()!;

  @override
  AppColors copyWith() => this;

  @override
  AppColors lerp(ThemeExtension<AppColors>? other, double t) {
    if (other is! AppColors) return this;
    Color l(Color a, Color b) => Color.lerp(a, b, t)!;
    return AppColors(
      bg: l(bg, other.bg),
      surface: l(surface, other.surface),
      surface2: l(surface2, other.surface2),
      text: l(text, other.text),
      muted: l(muted, other.muted),
      border: l(border, other.border),
      primary: l(primary, other.primary),
      onPrimary: l(onPrimary, other.onPrimary),
      primarySoft: l(primarySoft, other.primarySoft),
      accent: l(accent, other.accent),
      onAccent: l(onAccent, other.onAccent),
      paid: l(paid, other.paid),
      paidSoft: l(paidSoft, other.paidSoft),
      due: l(due, other.due),
      dueSoft: l(dueSoft, other.dueSoft),
      overdue: l(overdue, other.overdue),
      overdueSoft: l(overdueSoft, other.overdueSoft),
      draft: l(draft, other.draft),
      draftSoft: l(draftSoft, other.draftSoft),
    );
  }
}

/// 4 px spacing grid.
abstract final class Space {
  static const double xs = 4, sm = 8, md = 12, lg = 16, xl = 24, xxl = 32;
}

abstract final class Radii {
  static const double card = 12, control = 10, pill = 999;
}

/// Minimum tap target (accessibility requirement).
const double kTapTarget = 44;

/// Screen-size breakpoints from the design: phone < 768 <= tablet < 1024 <= desktop.
enum ScreenSize { phone, tablet, desktop }

ScreenSize screenSizeOf(BuildContext context) {
  final width = MediaQuery.sizeOf(context).width;
  if (width >= 1024) return ScreenSize.desktop;
  if (width >= 768) return ScreenSize.tablet;
  return ScreenSize.phone;
}

/// App motion is quiet (150-250 ms) and off when the device asks for reduced motion.
abstract final class Motion {
  static Duration fast(BuildContext context) => _d(context, 150);
  static Duration normal(BuildContext context) => _d(context, 250);
  static Duration _d(BuildContext context, int ms) =>
      MediaQuery.disableAnimationsOf(context) ? Duration.zero : Duration(milliseconds: ms);
}
