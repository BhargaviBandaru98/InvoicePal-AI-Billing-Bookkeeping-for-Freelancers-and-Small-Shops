# InvoicePal app (Flutter)

One app for web, Android and iOS. Served at `/app/...` (and later `/login`, `/setup`); the public
pages are the Astro site in `apps/site`.

```
flutter pub get        # also generates lib/l10n/app_localizations*.dart from the .arb files
flutter run -d chrome
flutter analyze
flutter test
```

- Design tokens and themes: `lib/ui/tokens.dart`, `lib/ui/theme.dart`
- Shared components: `lib/ui/components.dart`
- Strings: `lib/l10n/app_en.arb`, `app_hi.arb`, `app_te.arb` (every key in all three)
- Shell and navigation: `lib/shell/`, routes in `lib/core/router.dart` (route names are screen IDs)
