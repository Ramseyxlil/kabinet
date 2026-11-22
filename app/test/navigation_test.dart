// Bottom navigation: the tapped tab is selected in the very next frame and stays selected,
// fast switching ends on the right tab, the Snap button never moves, and tabs keep their state.
import 'dart:ui' show SemanticsFlag;

import 'package:flutter_test/flutter_test.dart';
import 'package:kabinet/screens/tabs.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fake_api.dart';
import 'support/harness.dart';

const tabs = {0: 'Today', 1: 'Cabinet', 3: 'Alerts', 4: 'Family'};

bool isSelected(WidgetTester t, String label) {
  final node = t.getSemantics(find.bySemanticsLabel(label).last);
  // ignore: deprecated_member_use
  return node.getSemanticsData().hasFlag(SemanticsFlag.isSelected);
}

Rect snapRect(WidgetTester t) => t.getRect(find.bySemanticsLabel('Snap').last);

void main() {
  testWidgets('each tab is selected in the frame after the tap and held for 2 seconds', (t) async {
    final s = await sampleState();
    s.clock = () => FakeApi.now;
    final h = t.ensureSemantics();
    await pumpScreen(t, s, const HomeShell());
    final snap = snapRect(t);
    for (final e in tabs.entries) {
      await t.tap(find.bySemanticsLabel(e.value).last);
      await t.pump();
      expect(isSelected(t, e.value), isTrue, reason: '${e.value} selected right away');
      for (final other in tabs.values.where((x) => x != e.value)) {
        expect(isSelected(t, other), isFalse, reason: '$other not selected while ${e.value} is');
      }
      for (var i = 0; i < 20; i++) {
        await t.pump(const Duration(milliseconds: 100));
        expect(isSelected(t, e.value), isTrue, reason: '${e.value} still selected after ${(i + 1) * 100} ms');
      }
      expect(snapRect(t), snap, reason: 'the Snap button never moves');
    }
    h.dispose();
  });

  testWidgets('20 fast switches end on the last tab tapped', (t) async {
    final s = await sampleState();
    s.clock = () => FakeApi.now;
    final h = t.ensureSemantics();
    await pumpScreen(t, s, const HomeShell());
    final order = [1, 3, 4, 0, 3, 1, 4, 0, 1, 3, 0, 4, 3, 1, 0, 4, 1, 3, 4, 1];
    for (final i in order) {
      await t.tap(find.bySemanticsLabel(tabs[i]!).last);
      await t.pump(const Duration(milliseconds: 16));
    }
    await t.pump(const Duration(seconds: 1));
    expect(isSelected(t, 'Cabinet'), isTrue);
    expect(find.text('Cabinet'), findsWidgets);
    expect(t.takeException(), isNull);
    h.dispose();
  });

  testWidgets('a tab keeps its scroll position when you switch away and back', (t) async {
    final s = await sampleState();
    s.clock = () => FakeApi.now;
    await pumpScreen(t, s, const HomeShell(initialTab: 3));
    final list = find.byType(Scrollable).first;
    await t.drag(list, const Offset(0, -300));
    await t.pump();
    final before = t.state<ScrollableState>(list).position.pixels;
    expect(before, greaterThan(0));
    await t.tap(find.bySemanticsLabel('Today').last);
    await t.pump();
    await t.tap(find.bySemanticsLabel('Alerts').last);
    await t.pump();
    expect(t.state<ScrollableState>(find.byType(Scrollable).first).position.pixels, before);
  });

  testWidgets('tapping Snap starts a snap and leaves the selected tab as it was', (t) async {
    final s = await sampleState();
    s.clock = () => FakeApi.now;
    final h = t.ensureSemantics();
    await pumpScreen(t, s, const HomeShell(initialTab: 1));
    await t.tap(find.bySemanticsLabel('Snap').last);
    await t.pump();
    await t.pump(const Duration(milliseconds: 500));
    expect(find.text('Snap the front of the pack'), findsOneWidget);
    await t.pageBack();
    await t.pump(const Duration(milliseconds: 500));
    expect(isSelected(t, 'Cabinet'), isTrue);
    h.dispose();
  });
}
