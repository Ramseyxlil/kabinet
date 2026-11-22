import 'dart:async';
import 'dart:typed_data';

import 'package:camera_platform_interface/camera_platform_interface.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';

/// A camera plugin that behaves like many real Android phones: only one camera can be open at a
/// time. Opening a second while the first is still held fails with CameraAccess, which is what
/// broke the side photo before. Counts opens, captures and disposals for the tests.
class FakeCamera extends CameraPlatform with MockPlatformInterfaceMixin {
  int _next = 0;
  final Set<int> open = {};
  int opened = 0;
  int captures = 0;
  int maxOpenAtOnce = 0;
  bool refuseSecond = true;
  final _init = <int, StreamController<CameraInitializedEvent>>{};

  /// Each capture returns a different small "photo".
  Uint8List photo(int n) => Uint8List.fromList([0x89, 0x50, 0x4E, 0x47, n, n, n]);

  @override
  Future<List<CameraDescription>> availableCameras() async => const [CameraDescription(name: 'back', lensDirection: CameraLensDirection.back, sensorOrientation: 90)];

  @override
  Future<int> createCameraWithSettings(CameraDescription description, MediaSettings? mediaSettings) async => ++_next;

  @override
  Future<void> initializeCamera(int cameraId, {ImageFormatGroup imageFormatGroup = ImageFormatGroup.unknown}) async {
    if (refuseSecond && open.isNotEmpty) throw PlatformException(code: 'CameraAccess', message: 'Camera in use by another client');
    open.add(cameraId);
    opened++;
    if (open.length > maxOpenAtOnce) maxOpenAtOnce = open.length;
    scheduleMicrotask(() => _init[cameraId]?.add(const CameraInitializedEvent(1, 1920, 1080, ExposureMode.auto, true, FocusMode.auto, true)));
  }

  @override
  Stream<CameraInitializedEvent> onCameraInitialized(int cameraId) => (_init[cameraId] ??= StreamController.broadcast()).stream;

  @override
  Stream<CameraErrorEvent> onCameraError(int cameraId) => StreamController<CameraErrorEvent>.broadcast().stream;

  @override
  Stream<DeviceOrientationChangedEvent> onDeviceOrientationChanged() => StreamController<DeviceOrientationChangedEvent>.broadcast().stream;

  @override
  Future<XFile> takePicture(int cameraId) async {
    if (!open.contains(cameraId)) throw PlatformException(code: 'CameraNotOpen', message: 'not open');
    captures++;
    return XFile.fromData(photo(captures), name: 'shot$captures.jpg', mimeType: 'image/jpeg');
  }

  @override
  Widget buildPreview(int cameraId) => const ColoredBox(color: Color(0xFF223322));

  @override
  Future<void> dispose(int cameraId) async {
    open.remove(cameraId);
  }

  @override
  Future<void> setJpegImageQuality(int cameraId, int quality) async {}
}
