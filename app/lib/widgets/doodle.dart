import 'package:flutter_svg/flutter_svg.dart';

import '../theme.dart';
import 'package:material_ui/material_ui.dart';

import 'common.dart';

/// The Kabinet doodle cast, the same original drawings as the website (exported by
/// site/tools/export-doodles.mjs). Decorative only: hidden from TalkBack.
enum DoodleKind {
  packHappy('pack-happy'),
  packThinking('pack-thinking'),
  packConcerned('pack-concerned'),
  bottle('bottle'),
  bottleThinking('bottle-thinking'),
  phoneSearch('phone-search'),
  heart('heart');

  final String file;
  const DoodleKind(this.file);
  String get asset => 'assets/doodles/$file.svg';
}

/// How a doodle moves. Only transform: a slow bob, a gentle tilt, or a one-off pop.
enum DoodleMotion { still, bob, sway, pop }

/// One doodle character. Moves only with transform, in its own repaint boundary, and stays
/// still when the phone's "remove animations" setting or the app's reduce motion is on.
class Doodle extends StatefulWidget {
  final DoodleKind kind;
  final double size;
  final DoodleMotion motion;
  const Doodle(this.kind, {super.key, this.size = 96, this.motion = DoodleMotion.bob});
  @override
  State<Doodle> createState() => _DoodleState();
}

class _DoodleState extends State<Doodle> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: _duration);

  Duration get _duration => switch (widget.motion) {
        DoodleMotion.pop => const Duration(milliseconds: 520),
        DoodleMotion.sway => const Duration(milliseconds: 2200),
        _ => const Duration(milliseconds: 2600),
      };

  // Listens to both settings, so turning either on stops doodles already on screen.
  bool _still(BuildContext context) => widget.motion == DoodleMotion.still || MediaQuery.of(context).disableAnimations || appOf(context).reduceMotion;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_still(context)) {
      _c.stop();
      _c.value = widget.motion == DoodleMotion.pop ? 1 : 0;
    } else if (widget.motion == DoodleMotion.pop) {
      if (!_c.isAnimating && _c.value == 0) _c.forward();
    } else if (!_c.isAnimating) {
      _c.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // Dark variant: the ink outlines turn light so the characters read on a dark background;
    // the character fills keep their colours.
    final dark = K.palette.brightness == Brightness.dark;
    final picture = SvgPicture.asset(widget.kind.asset, width: widget.size, height: widget.size, fit: BoxFit.contain, excludeFromSemantics: true, colorMapper: dark ? const _DarkInk() : null);
    return ExcludeSemantics(
      child: RepaintBoundary(
        child: SizedBox(
          width: widget.size,
          height: widget.size,
          child: AnimatedBuilder(
            animation: _c,
            child: picture,
            builder: (_, child) {
              final t = Curves.easeInOut.transform(_c.value);
              return switch (widget.motion) {
                DoodleMotion.bob => Transform.translate(offset: Offset(0, -widget.size * 0.04 * t), child: child),
                DoodleMotion.sway => Transform.rotate(angle: (t - 0.5) * 0.08, child: child),
                DoodleMotion.pop => Transform.scale(scale: 0.6 + 0.4 * Curves.elasticOut.transform(_c.value), child: child),
                DoodleMotion.still => child!,
              };
            },
          ),
        ),
      ),
    );
  }
}

class _DarkInk extends ColorMapper {
  const _DarkInk();
  static const _ink = Color(0xFF14201B);
  @override
  Color substitute(String? id, String elementName, String attributeName, Color color) =>
      color.toARGB32() == _ink.toARGB32() ? const Color(0xFFE8EDE9) : color;
}
