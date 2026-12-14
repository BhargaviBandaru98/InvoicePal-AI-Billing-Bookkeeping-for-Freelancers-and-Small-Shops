import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart' show XFile;
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/api.dart';
import '../../core/session.dart';
import '../../domain/numbers.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/month_picker.dart';
import '../../ui/tokens.dart';
import '../expenses/expense_form.dart' show categoryName, expenseChangedProvider;
import '../invoices/invoice_common.dart' show currentBusiness, isoDate, showDate;
import '../reminders/reminders_screen.dart' show nowProvider;
import 'month_start_dialog.dart';
import 'top_sellers.dart';

/// Saves a file where the browser keeps downloads. Widget tests replace it.
final saveFileProvider = Provider<Future<void> Function(Uint8List bytes, String name, String type)>(
  (ref) => (bytes, name, type) => XFile.fromData(bytes, name: name, mimeType: type).saveTo(name),
);

/// How often the page asks whether the text or the PDF is there, and how often at most for the PDF.
const reportPollEvery = Duration(seconds: 2);
const _pdfTries = 30;

/// Screen ID `reports.overview`: one month's sales, GST, expenses and profit, a short text about them, the files for
/// the CA and the items sold most (F7, FR-9.3, D33). Every figure comes from the API.
class ReportsScreen extends ConsumerStatefulWidget {
  const ReportsScreen({super.key});

  @override
  ConsumerState<ReportsScreen> createState() => _ReportsScreenState();
}

class _ReportsScreenState extends ConsumerState<ReportsScreen> {
  late DateTime _month = _thisMonth;
  MonthlyReport? _report;
  bool _failed = false;
  bool _asking = false;

  /// The file being made, so its button cannot be pressed twice.
  ReportFormat? _making;
  Timer? _poll;
  Language? _language;

  /// Only the newest request may fill the screen.
  int _asked = 0;

  /// The day the shop's month starts (D34).
  int get _startDay => currentBusiness(ref)?.monthStartDay ?? 1;

  /// The shop's month today is in: before its first day, that is the one that began last month.
  DateTime get _thisMonth {
    final now = ref.read(nowProvider)().toLocal();
    return DateTime(now.year, now.day < _startDay ? now.month - 1 : now.month);
  }

  /// The first and last day, for a shop whose month does not start on the 1st.
  String? _days() {
    if (_startDay == 1) return null;
    final first = DateTime(_month.year, _month.month, _startDay);
    final last = DateTime(_month.year, _month.month + 1, _startDay - 1);
    return '${showDate(isoDate(first))} – ${showDate(isoDate(last))}';
  }

  Future<void> _changeStart() async {
    final changed = await showDialog<bool>(context: context, builder: (_) => MonthStartDialog(day: _startDay));
    if (changed == true && mounted) _show(_thisMonth);
  }

  String get _monthText => isoDate(_month).substring(0, 7);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // The first time, and when the owner changes the app's language.
    final language = Language.valueOf(Localizations.localeOf(context).languageCode);
    if (language == _language) return;
    _language = language;
    _load();
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    _poll?.cancel();
    final asked = ++_asked;
    if (_failed) setState(() => _failed = false);
    try {
      final report = await ref.read(reportApiProvider).month(_monthText, _language!);
      if (!mounted || asked != _asked) return;
      setState(() => _report = report);
      if (report.explanation.state == ExplanationState.writing) _poll = Timer(reportPollEvery, _load);
    } catch (_) {
      if (!mounted || asked != _asked) return;
      setState(() {
        _report = null;
        _failed = true;
      });
    }
  }

  void _show(DateTime month) {
    setState(() {
      _month = month;
      _report = null;
    });
    _load();
  }

  Future<void> _explain() async {
    final l = AppLocalizations.of(context);
    setState(() => _asking = true);
    try {
      await ref.read(reportApiProvider).explain(_monthText, _language!);
      await _load();
    } on ApiError catch (e) {
      if (mounted) showToast(context, e.code == 'rate_limited' ? l.explainLimit : l.explainFailed);
    } finally {
      if (mounted) setState(() => _asking = false);
    }
  }

  Future<void> _file(ReportFormat format) async {
    final l = AppLocalizations.of(context);
    final (month, language) = (_monthText, _language!);
    setState(() => _making = format);
    try {
      Uint8List? bytes;
      for (var i = 0; i < _pdfTries && bytes == null; i++) {
        if (i > 0) await Future<void>.delayed(reportPollEvery);
        if (!mounted) return;
        bytes = await ref.read(reportApiProvider).file(month, language, format);
      }
      if (bytes == null) throw const ApiError('network');
      final type = format == ReportFormat.pdf ? 'application/pdf' : 'text/csv';
      await ref.read(saveFileProvider)(bytes, 'monthly-summary-$month.${format.name}', type);
    } on ApiError {
      if (mounted) showToast(context, l.reportFileFailed);
    } finally {
      if (mounted) setState(() => _making = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final phone = screenSizeOf(context) == ScreenSize.phone;
    // Bills and expenses change on other pages while this one stays open.
    ref.listen(ledgerChangesProvider, (_, _) => _load());
    ref.listen(expenseChangedProvider, (_, _) => _load());
    return SingleChildScrollView(
      padding: EdgeInsets.all(phone ? Space.lg : Space.xxl - 4),
      child: Align(
        alignment: Alignment.topLeft,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 860),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(l.navReports, style: phone ? t.headlineSmall : t.headlineLarge),
              const SizedBox(height: Space.lg),
              Wrap(
                spacing: Space.lg,
                runSpacing: Space.sm,
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  MonthPicker(month: _month, latest: _thisMonth, label: _days(), onChanged: _show),
                  TextButton.icon(
                    onPressed: _changeStart,
                    icon: const Icon(Icons.edit_calendar_outlined),
                    label: Text(l.monthStartsOn('$_startDay')),
                  ),
                ],
              ),
              const SizedBox(height: Space.md),
              ..._body(l, t),
              const SizedBox(height: Space.xl),
              // A new start day is another "this month".
              TopSellersCard(key: ValueKey(_startDay)),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _body(AppLocalizations l, TextTheme t) {
    if (_failed) {
      return [
        EmptyState(
          icon: Icons.cloud_off_outlined,
          title: l.loadFailed,
          body: '',
          action: TextButton(onPressed: _load, child: Text(l.tryAgain)),
        ),
      ];
    }
    final report = _report;
    if (report == null) return const [Skeleton(), SizedBox(height: Space.md), Skeleton()];
    if (report.sales.billCount == 0 && report.expenses.categories.isEmpty) {
      return [EmptyState(icon: Icons.bar_chart_outlined, title: l.reportEmptyTitle, body: l.reportEmptyBody)];
    }
    return [
      _Figures(report: report),
      if (report.explanation.state != ExplanationState.off) ...[
        const SizedBox(height: Space.lg),
        _explanation(l, t, report.explanation),
      ],
      const SizedBox(height: Space.lg),
      AppCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l.reportForCa, style: t.titleMedium),
            const SizedBox(height: Space.xs),
            Text(l.reportNotReturn, style: t.bodySmall),
            const SizedBox(height: Space.md),
            Wrap(
              spacing: Space.sm,
              runSpacing: Space.sm,
              children: [
                for (final format in [ReportFormat.pdf, ReportFormat.csv])
                  OutlinedButton.icon(
                    onPressed: _making == null ? () => _file(format) : null,
                    icon: Icon(format == ReportFormat.pdf ? Icons.picture_as_pdf_outlined : Icons.table_chart_outlined),
                    label: Text(
                      _making == format ? l.reportMakingFile : (format == ReportFormat.pdf ? l.reportPdf : l.reportCsv),
                    ),
                  ),
              ],
            ),
          ],
        ),
      ),
    ];
  }

  Widget _explanation(AppLocalizations l, TextTheme t, Explanation explanation) {
    final button = OutlinedButton.icon(
      onPressed: _asking ? null : _explain,
      icon: const Icon(Icons.auto_awesome_outlined),
      label: Text(explanation.state == ExplanationState.failed ? l.tryAgain : l.explainButton),
    );
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(l.explainTitle, style: t.titleMedium),
          const SizedBox(height: Space.sm),
          ...switch (explanation.state) {
            ExplanationState.ready => [
              Text(explanation.text ?? '', style: t.bodyLarge),
              const SizedBox(height: Space.sm),
              Text(l.explainNote, style: t.bodySmall),
            ],
            ExplanationState.writing => [
              Row(
                children: [
                  const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2)),
                  const SizedBox(width: Space.md),
                  Flexible(child: Text(l.explainWriting)),
                ],
              ),
            ],
            ExplanationState.failed => [Text(l.explainFailed), const SizedBox(height: Space.md), button],
            _ => [Text(l.explainHint), const SizedBox(height: Space.md), button],
          },
        ],
      ),
    );
  }
}

/// Sales, expenses and profit, then what they are made of.
class _Figures extends StatelessWidget {
  const _Figures({required this.report});
  final MonthlyReport report;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final c = AppColors.of(context);
    final MonthlyReport(:sales, :expenses, :gstIsCost, :profitPaise) = report;
    final loss = profitPaise < 0;

    Widget row(String label, int paise, {bool strong = false, Color? color}) {
      final style = strong ? t.titleMedium : t.bodyMedium;
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: Space.xs),
        child: Row(
          children: [
            Expanded(child: Text(label, style: style)),
            const SizedBox(width: Space.md),
            Text(formatRupees(paise), style: style?.copyWith(color: color)),
          ],
        ),
      );
    }

    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          row(gstIsCost ? l.reportSales : l.reportSalesBeforeGst, sales.taxablePaise, strong: true),
          Text(l.dashBillCount('${sales.billCount}'), style: t.bodySmall),
          const SizedBox(height: Space.sm),
          row(gstIsCost ? l.navExpenses : l.reportExpensesBeforeGst, expenses.countedPaise, strong: true),
          const Divider(height: Space.xl),
          row(loss ? l.reportLoss : l.reportProfit, profitPaise.abs(), strong: true, color: loss ? c.overdue : null),
          Text(gstIsCost ? l.reportHowNoGst : l.reportHowBeforeGst, style: t.bodySmall),
          if (!gstIsCost) ...[
            const SizedBox(height: Space.xl),
            Text(l.reportGstCollected, style: t.titleSmall),
            row('CGST', sales.cgstPaise),
            row('SGST/UTGST', sales.sgstPaise),
            row('IGST', sales.igstPaise),
            row(l.reportTotal, sales.gstPaise, strong: true),
          ],
          if (expenses.categories.isNotEmpty) ...[
            const SizedBox(height: Space.xl),
            Text(l.reportExpensesPaid, style: t.titleSmall),
            for (final e in expenses.categories) row(categoryName(l, e.category, e.ownCategory), e.amountPaise),
            row(l.reportTotal, expenses.totalPaise, strong: true),
            if (expenses.gstPaise > 0)
              Text(l.expenseGstIncluded(formatRupees(expenses.gstPaise)), style: t.bodySmall),
          ],
        ],
      ),
    );
  }
}
