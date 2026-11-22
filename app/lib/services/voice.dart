import 'dart:async';

import 'package:flutter/rendering.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:material_ui/material_ui.dart';

/// Voice-first mode: reads screen titles, verdicts and reminders aloud in the chosen language,
/// with the phone's own text-to-speech (works offline). It stays silent while TalkBack is on, so it
/// never talks over the screen reader.
class VoiceGuide {
  static final VoiceGuide instance = VoiceGuide._();
  VoiceGuide._();

  FlutterTts? _tts;
  bool enabled = false;
  String lang = 'en';
  SemanticsHandle? _semantics;
  String? _lastTitle;

  /// TalkBack (or another screen reader) is running.
  static bool screenReaderOn() => WidgetsBinding.instance.platformDispatcher.accessibilityFeatures.accessibleNavigation;

  void setEnabled(bool on, String language) {
    enabled = on;
    lang = language;
    if (on) {
      // Semantics must be built to find each screen's title; only while voice-first is on.
      _semantics ??= SemanticsBinding.instance.ensureSemantics();
    } else {
      _semantics?.dispose();
      _semantics = null;
      stop();
    }
  }

  Future<void> speak(String text) async {
    if (!enabled || text.trim().isEmpty || screenReaderOn()) return;
    try {
      final tts = _tts ??= FlutterTts();
      await tts.setLanguage('en-NG').catchError((_) => tts.setLanguage('en-GB'));
      await tts.setSpeechRate(0.45);
      await tts.stop();
      await tts.speak(text);
    } catch (_) {
      // No text-to-speech engine on this phone: stay quiet, the screen still shows everything.
    }
  }

  Future<void> stop() async {
    try {
      await _tts?.stop();
    } catch (_) {}
  }

  /// Speaks the title of the screen now on top: the last header in the semantics tree.
  void speakScreenTitle() {
    if (!enabled) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      Future<void>.delayed(const Duration(milliseconds: 350), () {
        final root = RendererBinding.instance.rootPipelineOwner.semanticsOwner?.rootSemanticsNode;
        if (root == null) return;
        String? title;
        bool visit(SemanticsNode n) {
          final d = n.getSemanticsData();
          if (d.hasFlag(SemanticsFlag.isHeader) && d.label.trim().isNotEmpty && !n.isInvisible) title = d.label;
          n.visitChildren(visit);
          return true;
        }

        root.visitChildren(visit);
        if (title != null && title != _lastTitle) {
          _lastTitle = title;
          speak(title!);
        }
      });
    });
  }
}

/// Tells the voice guide when the screen changes.
class VoiceRouteObserver extends NavigatorObserver {
  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) => VoiceGuide.instance.speakScreenTitle();
  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) => VoiceGuide.instance.speakScreenTitle();
  @override
  void didReplace({Route<dynamic>? newRoute, Route<dynamic>? oldRoute}) => VoiceGuide.instance.speakScreenTitle();
}
