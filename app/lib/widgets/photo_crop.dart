import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';

import '../api/models.dart';

/// The part of a pack photo a value was read from, so the person can compare the two side by
/// side. Boxes reported by the model are approximate, so the crop adds generous margins. Without
/// a box the whole photo is shown.
class PhotoCrop extends StatefulWidget {
  final Uint8List bytes;
  final FieldBox? box;
  final double width;
  final double height;
  final String semanticLabel;
  const PhotoCrop({super.key, required this.bytes, this.box, this.width = 104, this.height = 64, required this.semanticLabel});

  @override
  State<PhotoCrop> createState() => _PhotoCropState();
}

class _PhotoCropState extends State<PhotoCrop> {
  static final Map<int, Future<ui.Image>> _cache = {};
  late Future<ui.Image> _image;

  @override
  void initState() {
    super.initState();
    _image = _cache.putIfAbsent(identityHashCode(widget.bytes), () async {
      final codec = await ui.instantiateImageCodec(widget.bytes, targetWidth: 1200);
      return (await codec.getNextFrame()).image;
    });
  }

  @override
  Widget build(BuildContext context) => Semantics(
        image: true,
        label: widget.semanticLabel,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(10),
          child: SizedBox(
            width: widget.width,
            height: widget.height,
            child: FutureBuilder<ui.Image>(
              future: _image,
              builder: (c, snap) => snap.hasData ? CustomPaint(painter: _CropPainter(snap.data!, widget.box)) : const ColoredBox(color: Color(0x11000000)),
            ),
          ),
        ),
      );
}

class _CropPainter extends CustomPainter {
  final ui.Image image;
  final FieldBox? box;
  _CropPainter(this.image, this.box);

  @override
  void paint(Canvas canvas, Size size) {
    final iw = image.width.toDouble(), ih = image.height.toDouble();
    var src = Rect.fromLTWH(0, 0, iw, ih);
    final b = box;
    if (b != null) {
      // Pad the box by half its size (and at least 6% of the photo) on every side.
      final padX = (b.w * 0.5).clamp(0.06, 0.5) * iw, padY = (b.h * 0.5).clamp(0.06, 0.5) * ih;
      src = Rect.fromLTRB((b.x * iw - padX).clamp(0, iw), (b.y * ih - padY).clamp(0, ih), ((b.x + b.w) * iw + padX).clamp(0, iw), ((b.y + b.h) * ih + padY).clamp(0, ih));
    }
    // Cover the box: keep the crop's aspect, centred.
    final scale = (size.width / src.width) > (size.height / src.height) ? size.width / src.width : size.height / src.height;
    final w = size.width / scale, h = size.height / scale;
    final fitted = Rect.fromCenter(center: src.center, width: w.clamp(1, iw), height: h.clamp(1, ih));
    canvas.drawImageRect(image, fitted, Offset.zero & size, Paint()..filterQuality = FilterQuality.medium);
  }

  @override
  bool shouldRepaint(covariant _CropPainter old) => old.image != image || old.box != box;
}
