import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:invoicepal_app/ui/theme.dart';

/// Every font of the theme comes from the app itself: with fetching off, a missing file is an error here.
void main() {
  testWidgets('every weight in use is inside the app', (tester) async {
    GoogleFonts.config.allowRuntimeFetching = false;
    loadGoogleFonts = true;
    await tester.runAsync(() async {
      buildTheme(Brightness.light);
      for (final weight in [FontWeight.w400, FontWeight.w500, FontWeight.w600, FontWeight.w700]) {
        bodyFont(weight: weight);
      }
      await GoogleFonts.pendingFonts();
      final assets = (await AssetManifest.loadFromAssetBundle(rootBundle)).listAssets();
      expect(assets.where((a) => a.startsWith('assets/fonts/') && a.endsWith('.ttf')), hasLength(17));
    });
  });
}
