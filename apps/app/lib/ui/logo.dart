import 'package:material_ui/material_ui.dart';

import 'theme.dart';
import 'tokens.dart';

/// The InvoicePal mark: a receipt with sound waves, drawn from the approved logo.
class LogoMark extends StatelessWidget {
  const LogoMark({super.key, this.size = 32});
  final double size;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Semantics(
      label: 'InvoicePal',
      child: CustomPaint(size: Size.square(size), painter: _LogoPainter(c.primary, c.onPrimary, c.accent)),
    );
  }
}

class _LogoPainter extends CustomPainter {
  _LogoPainter(this.bg, this.receipt, this.waves);
  final Color bg, receipt, waves;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 34);
    canvas.drawRRect(
      RRect.fromRectAndRadius(const Rect.fromLTWH(0, 0, 34, 34), const Radius.circular(9)),
      Paint()..color = bg,
    );
    final stroke = Paint()
      ..style = PaintingStyle.stroke
      ..strokeJoin = StrokeJoin.round
      ..strokeCap = StrokeCap.round;
    final paper = Path()
      ..moveTo(10, 9)
      ..lineTo(24, 9)
      ..lineTo(24, 26)
      ..lineTo(20.5, 24)
      ..lineTo(17, 26)
      ..lineTo(13.5, 24)
      ..lineTo(10, 26)
      ..close();
    canvas.drawPath(paper, stroke..color = receipt..strokeWidth = 2);
    final sound = Path()
      ..moveTo(13.5, 15)
      ..quadraticBezierTo(14.5, 17, 13.5, 19)
      ..moveTo(17, 13.5)
      ..quadraticBezierTo(18.8, 17, 17, 20.5)
      ..moveTo(20.5, 15)
      ..quadraticBezierTo(21.5, 17, 20.5, 19);
    canvas.drawPath(sound, stroke..color = waves..strokeWidth = 1.8);
  }

  @override
  bool shouldRepaint(_LogoPainter old) => old.bg != bg || old.receipt != receipt || old.waves != waves;
}

class LogoWithName extends StatelessWidget {
  const LogoWithName({super.key});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        const LogoMark(),
        const SizedBox(width: 10),
        Flexible(
          child: Text(
            'InvoicePal',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: headingFont(size: 20, color: AppColors.of(context).text),
          ),
        ),
      ],
    );
  }
}
