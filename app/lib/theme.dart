import 'package:material_ui/material_ui.dart';

/// Kabinet design tokens.
class K {
  static const bg = Color(0xFFF5F6F2);
  static const ink = Color(0xFF14201B);
  static const muted = Color(0xFF4F5A54);
  static const line = Color(0xFFE1E5DF);
  static const card = Color(0xFFFFFFFF);
  static const green = Color(0xFF0E6B4C);
  static const greenSoft = Color(0xFFE2F0E8);
  static const amber = Color(0xFF7A4A00);
  static const amberSoft = Color(0xFFFCEFD8);
  static const red = Color(0xFFA11A1A);
  static const redSoft = Color(0xFFFBE6E4);

  static const cardRadius = 16.0;
  static const buttonRadius = 14.0;
  static const primaryHeight = 54.0;
  static const minTouch = 44.0;
  static const font = 'PlusJakartaSans';

  static Color verdictFg(String v) => v == 'green' ? green : v == 'red' ? red : amber;
  static Color verdictBg(String v) => v == 'green' ? greenSoft : v == 'red' ? redSoft : amberSoft;
}

ThemeData kabinetTheme() {
  const scheme = ColorScheme(
    brightness: Brightness.light,
    primary: K.green,
    onPrimary: Colors.white,
    secondary: K.green,
    onSecondary: Colors.white,
    error: K.red,
    onError: Colors.white,
    surface: K.card,
    onSurface: K.ink,
    surfaceContainerHighest: K.bg,
    outline: K.line,
  );
  final base = ThemeData(useMaterial3: true, colorScheme: scheme, fontFamily: K.font, scaffoldBackgroundColor: K.bg);
  final text = base.textTheme.apply(bodyColor: K.ink, displayColor: K.ink, fontFamily: K.font);
  return base.copyWith(
    textTheme: text.copyWith(
      headlineLarge: text.headlineLarge?.copyWith(fontWeight: FontWeight.w800, fontSize: 30, height: 1.15),
      headlineMedium: text.headlineMedium?.copyWith(fontWeight: FontWeight.w800, fontSize: 24, height: 1.2),
      titleLarge: text.titleLarge?.copyWith(fontWeight: FontWeight.w700, fontSize: 20),
      titleMedium: text.titleMedium?.copyWith(fontWeight: FontWeight.w700, fontSize: 17),
      bodyLarge: text.bodyLarge?.copyWith(fontSize: 17, height: 1.45),
      bodyMedium: text.bodyMedium?.copyWith(fontSize: 15, height: 1.45),
      labelLarge: text.labelLarge?.copyWith(fontWeight: FontWeight.w700, fontSize: 17),
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: K.bg,
      foregroundColor: K.ink,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: TextStyle(fontFamily: K.font, fontWeight: FontWeight.w800, fontSize: 20, color: K.ink),
    ),
    cardTheme: CardThemeData(
      color: K.card,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(K.cardRadius), side: const BorderSide(color: K.line)),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size.fromHeight(K.primaryHeight),
        backgroundColor: K.green,
        foregroundColor: Colors.white,
        textStyle: const TextStyle(fontFamily: K.font, fontWeight: FontWeight.w700, fontSize: 17),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(K.buttonRadius)),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size.fromHeight(K.primaryHeight),
        foregroundColor: K.ink,
        side: const BorderSide(color: K.line, width: 1.5),
        backgroundColor: K.card,
        textStyle: const TextStyle(fontFamily: K.font, fontWeight: FontWeight.w700, fontSize: 17),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(K.buttonRadius)),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        minimumSize: const Size(K.minTouch, K.minTouch),
        foregroundColor: K.green,
        textStyle: const TextStyle(fontFamily: K.font, fontWeight: FontWeight.w700, fontSize: 16),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: K.card,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(K.buttonRadius), borderSide: const BorderSide(color: Color(0xFFB9C0BA))),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(K.buttonRadius), borderSide: const BorderSide(color: Color(0xFFB9C0BA), width: 1.5)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(K.buttonRadius), borderSide: const BorderSide(color: K.green, width: 2)),
      labelStyle: const TextStyle(color: K.muted),
    ),
    chipTheme: base.chipTheme.copyWith(
      backgroundColor: K.card,
      selectedColor: K.greenSoft,
      side: const BorderSide(color: K.line),
      labelStyle: const TextStyle(fontFamily: K.font, fontWeight: FontWeight.w600, color: K.ink),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: K.card,
      indicatorColor: K.greenSoft,
      height: 70,
      labelTextStyle: WidgetStateProperty.all(const TextStyle(fontFamily: K.font, fontWeight: FontWeight.w600, fontSize: 12)),
    ),
    dividerTheme: const DividerThemeData(color: K.line, thickness: 1, space: 1),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? Colors.white : K.muted),
      trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? K.green : K.line),
    ),
  );
}
