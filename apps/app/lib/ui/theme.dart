import 'package:google_fonts/google_fonts.dart';
import 'package:material_ui/material_ui.dart';

import 'tokens.dart';

/// Widget tests set this to false: they run offline, so fonts are not downloaded there.
bool loadGoogleFonts = true;

/// Body text: Noto Sans, falling back to Noto Sans Devanagari and Telugu so all three scripts
/// sit at the same size and weight. Amounts use tabular figures.
///
/// google_fonts registers every weight as its own font family, so a weight must be chosen here,
/// never changed afterwards with `copyWith(fontWeight: ...)`: the browser would then fake the
/// bold from the regular face (smeared Telugu and Hindi letters).
TextStyle bodyFont({double? size, FontWeight? weight, Color? color}) {
  final base = TextStyle(fontSize: size, fontWeight: weight, color: color);
  return (loadGoogleFonts ? GoogleFonts.notoSans(textStyle: base) : base).copyWith(
    fontFamilyFallback: _scriptFallbacks(weight),
    fontFeatures: const [FontFeature.tabularFigures()],
  );
}

/// Headings: Bricolage Grotesque, with the same script fallbacks.
TextStyle headingFont({double? size, FontWeight? weight, Color? color}) {
  final w = weight ?? FontWeight.w700;
  final base = TextStyle(
    fontSize: size,
    fontWeight: w,
    color: color,
    letterSpacing: (size ?? 20) * -0.02,
  );
  return (loadGoogleFonts ? GoogleFonts.bricolageGrotesque(textStyle: base) : base)
      .copyWith(fontFamilyFallback: _scriptFallbacks(w));
}

/// Hindi and Telugu faces in the same weight as the main font.
List<String> _scriptFallbacks(FontWeight? weight) => loadGoogleFonts
    ? [
        GoogleFonts.notoSansDevanagari(fontWeight: weight).fontFamily!,
        GoogleFonts.notoSansTelugu(fontWeight: weight).fontFamily!,
      ]
    : const [];

ThemeData buildTheme(Brightness brightness) {
  final c = brightness == Brightness.dark ? AppColors.dark : AppColors.light;
  final controlShape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(Radii.control));

  final textTheme = TextTheme(
    displayLarge: headingFont(size: 48, weight: FontWeight.w800, color: c.text),
    headlineLarge: headingFont(size: 32, color: c.text),
    headlineMedium: headingFont(size: 28, color: c.text),
    headlineSmall: headingFont(size: 24, color: c.text),
    titleLarge: headingFont(size: 20, weight: FontWeight.w600, color: c.text),
    titleMedium: bodyFont(size: 16, weight: FontWeight.w600, color: c.text),
    titleSmall: bodyFont(size: 14, weight: FontWeight.w600, color: c.text),
    bodyLarge: bodyFont(size: 16, color: c.text),
    bodyMedium: bodyFont(size: 14.5, color: c.text),
    bodySmall: bodyFont(size: 13, color: c.muted),
    labelLarge: bodyFont(size: 15, weight: FontWeight.w600, color: c.text),
    labelMedium: bodyFont(size: 13, weight: FontWeight.w600, color: c.muted),
    labelSmall: bodyFont(size: 12.5, weight: FontWeight.w600, color: c.muted),
  );

  final scheme = ColorScheme(
    brightness: brightness,
    primary: c.primary,
    onPrimary: c.onPrimary,
    primaryContainer: c.primarySoft,
    onPrimaryContainer: c.primary,
    secondary: c.accent,
    onSecondary: c.onAccent,
    error: c.overdue,
    onError: c.onPrimary,
    surface: c.surface,
    onSurface: c.text,
    onSurfaceVariant: c.muted,
    outline: c.border,
    outlineVariant: c.border,
    surfaceContainerHighest: c.surface2,
  );

  return ThemeData(
    useMaterial3: true,
    brightness: brightness,
    colorScheme: scheme,
    scaffoldBackgroundColor: c.bg,
    textTheme: textTheme,
    extensions: [c],
    dividerTheme: DividerThemeData(color: c.border, thickness: 1, space: 1),
    cardTheme: CardThemeData(
      color: c.surface,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(Radii.card),
        side: BorderSide(color: c.border),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: c.primary,
        foregroundColor: c.onPrimary,
        minimumSize: const Size(kTapTarget, kTapTarget),
        padding: const EdgeInsets.symmetric(horizontal: 18),
        shape: controlShape,
        textStyle: textTheme.labelLarge,
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        backgroundColor: c.surface,
        foregroundColor: c.text,
        minimumSize: const Size(kTapTarget, kTapTarget),
        padding: const EdgeInsets.symmetric(horizontal: 18),
        side: BorderSide(color: c.border),
        shape: controlShape,
        textStyle: textTheme.labelLarge,
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(foregroundColor: c.primary, textStyle: textTheme.labelLarge),
    ),
    iconButtonTheme: IconButtonThemeData(
      style: IconButton.styleFrom(
        foregroundColor: c.text,
        minimumSize: const Size(kTapTarget, kTapTarget),
        shape: controlShape,
        side: BorderSide(color: c.border),
        backgroundColor: c.surface,
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: c.surface,
      isDense: false,
      contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      labelStyle: textTheme.bodySmall,
      hintStyle: bodyFont(size: 15, color: c.muted),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(Radii.control),
        borderSide: BorderSide(color: c.border),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(Radii.control),
        borderSide: BorderSide(color: c.border),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(Radii.control),
        borderSide: BorderSide(color: c.primary, width: 2),
      ),
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: c.text,
      contentTextStyle: bodyFont(size: 14.5, color: c.bg),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Radii.control)),
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: c.surface,
      showDragHandle: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(Radii.card + 4)),
      ),
    ),
    dataTableTheme: DataTableThemeData(
      headingTextStyle: textTheme.labelMedium,
      dataTextStyle: textTheme.bodyMedium,
      dividerThickness: 1,
    ),
  );
}
