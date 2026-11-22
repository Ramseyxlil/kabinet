import 'package:material_ui/material_ui.dart';

/// One colour set. Light and Dark meet WCAG AA, High contrast meets AAA. The solid verdict
/// colours (badges, icons on tints) are the same in every theme; text and tint shades adapt.
class KPalette {
  final String id;
  final Brightness brightness;
  final Color bg, ink, muted, line, card, green, greenSoft, amber, amberSoft, red, redSoft, onGreen, field;
  const KPalette({required this.id, required this.brightness, required this.bg, required this.ink, required this.muted, required this.line, required this.card, required this.green, required this.greenSoft, required this.amber, required this.amberSoft, required this.red, required this.redSoft, required this.onGreen, required this.field});

  static const light = KPalette(
    id: 'light', brightness: Brightness.light,
    bg: Color(0xFFF5F6F2), ink: Color(0xFF14201B), muted: Color(0xFF4F5A54), line: Color(0xFFE1E5DF), card: Color(0xFFFFFFFF),
    green: Color(0xFF0E6B4C), greenSoft: Color(0xFFE2F0E8), amber: Color(0xFF7A4A00), amberSoft: Color(0xFFFCEFD8),
    red: Color(0xFFA11A1A), redSoft: Color(0xFFFBE6E4), onGreen: Color(0xFFFFFFFF), field: Color(0xFFB9C0BA),
  );
  static const dark = KPalette(
    id: 'dark', brightness: Brightness.dark,
    bg: Color(0xFF0F1513), ink: Color(0xFFE8EDE9), muted: Color(0xFFAAB5AE), line: Color(0xFF2B3631), card: Color(0xFF18201C),
    green: Color(0xFF5FD3A0), greenSoft: Color(0xFF15372A), amber: Color(0xFFF5C060), amberSoft: Color(0xFF3A2A0C),
    red: Color(0xFFFF8A80), redSoft: Color(0xFF3D1614), onGreen: Color(0xFF07251A), field: Color(0xFF5B6A62),
  );
  static const contrast = KPalette(
    id: 'contrast', brightness: Brightness.light,
    bg: Color(0xFFFFFFFF), ink: Color(0xFF000000), muted: Color(0xFF1F2723), line: Color(0xFF000000), card: Color(0xFFFFFFFF),
    green: Color(0xFF00492F), greenSoft: Color(0xFFD9EEE3), amber: Color(0xFF4D2E00), amberSoft: Color(0xFFFFF0D6),
    red: Color(0xFF7A0000), redSoft: Color(0xFFFFE3E0), onGreen: Color(0xFFFFFFFF), field: Color(0xFF000000),
  );

  static KPalette byId(String id, Brightness platform) => switch (id) {
        'light' => light,
        'dark' => dark,
        'contrast' => contrast,
        _ => platform == Brightness.dark ? dark : light,
      };
}

/// Kabinet design tokens. Colours follow the palette in use; sizes are fixed.
class K {
  static KPalette _p = KPalette.light;
  static KPalette get palette => _p;
  static void use(KPalette p) => _p = p;

  static Color get bg => _p.bg;
  static Color get ink => _p.ink;
  static Color get muted => _p.muted;
  static Color get line => _p.line;
  static Color get card => _p.card;
  static Color get green => _p.green;
  static Color get greenSoft => _p.greenSoft;
  static Color get amber => _p.amber;
  static Color get amberSoft => _p.amberSoft;
  static Color get red => _p.red;
  static Color get redSoft => _p.redSoft;
  static Color get onGreen => _p.onGreen;
  static Color get field => _p.field;

  /// Solid verdict colours: identical in every theme.
  static const verdictGreen = Color(0xFF1F8A5B);
  static const verdictAmber = Color(0xFFE0A100);
  static const verdictRed = Color(0xFFC62828);

  static const cardRadius = 16.0;
  static const buttonRadius = 14.0;
  static const primaryHeight = 54.0;
  static const minTouch = 44.0;
  static const font = 'PlusJakartaSans';

  static Color verdictFg(String v) => v == 'green' ? green : v == 'red' ? red : amber;
  static Color verdictBg(String v) => v == 'green' ? greenSoft : v == 'red' ? redSoft : amberSoft;
  static Color verdictSolid(String v) => v == 'green' ? verdictGreen : v == 'red' ? verdictRed : verdictAmber;
}

/// Rebuilds every widget in place after a palette change, keeping state and the route stack.
void rebuildAll(BuildContext context) {
  void walk(Element e) {
    e.markNeedsBuild();
    e.visitChildren(walk);
  }

  (context as Element).visitChildren(walk);
}

ThemeData kabinetTheme([KPalette p = KPalette.light]) {
  K.use(p);
  final scheme = ColorScheme(
    brightness: p.brightness,
    primary: K.green,
    onPrimary: K.onGreen,
    secondary: K.green,
    onSecondary: K.onGreen,
    error: K.red,
    onError: K.onGreen,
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
    appBarTheme: AppBarTheme(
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
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(K.cardRadius), side: BorderSide(color: K.line)),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size.fromHeight(K.primaryHeight),
        backgroundColor: K.green,
        foregroundColor: K.onGreen,
        textStyle: const TextStyle(fontFamily: K.font, fontWeight: FontWeight.w700, fontSize: 17),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(K.buttonRadius)),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size.fromHeight(K.primaryHeight),
        foregroundColor: K.ink,
        side: BorderSide(color: K.line, width: 1.5),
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
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(K.buttonRadius), borderSide: BorderSide(color: K.field)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(K.buttonRadius), borderSide: BorderSide(color: K.field, width: 1.5)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(K.buttonRadius), borderSide: BorderSide(color: K.green, width: 2)),
      labelStyle: TextStyle(color: K.muted),
    ),
    chipTheme: base.chipTheme.copyWith(
      backgroundColor: K.card,
      selectedColor: K.greenSoft,
      side: BorderSide(color: K.line),
      labelStyle: TextStyle(fontFamily: K.font, fontWeight: FontWeight.w600, color: K.ink),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: K.card,
      indicatorColor: K.greenSoft,
      height: 70,
      labelTextStyle: WidgetStateProperty.all(const TextStyle(fontFamily: K.font, fontWeight: FontWeight.w600, fontSize: 12)),
    ),
    dividerTheme: DividerThemeData(color: K.line, thickness: p.id == 'contrast' ? 2 : 1, space: 1),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? K.onGreen : K.muted),
      trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? K.green : K.line),
    ),
  );
}
