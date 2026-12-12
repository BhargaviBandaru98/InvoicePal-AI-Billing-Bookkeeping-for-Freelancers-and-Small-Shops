import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:invoicepal_api/invoicepal_api.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/session.dart';
import '../../domain/numbers.dart';
import '../../l10n/app_localizations.dart';
import '../../ui/components.dart';
import '../../ui/tokens.dart';
import '../invoices/invoice_common.dart';
import '../masters/master_list.dart';

/// "12-12-2026 11:30:05" in this device's time.
String _when(DateTime at) {
  final t = at.toLocal();
  String two(int n) => n.toString().padLeft(2, '0');
  return '${showDate(isoDate(t))} ${two(t.hour)}:${two(t.minute)}:${two(t.second)}';
}

/// "4 ms" or "12.0 s".
String _took(int ms) => ms < 1000 ? '$ms ms' : '${(ms / 1000).toStringAsFixed(1)} s';

/// Screen ID `staff.agentRuns`: each try of each agent step of every business, newest first (D10, D23).
/// Agent and step names are the code's own, so they are not translated.
class AgentRunsScreen extends ConsumerWidget {
  const AgentRunsScreen({super.key});

  static const _filters = [AgentRunFilter.all, AgentRunFilter.failed, AgentRunFilter.slow];

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final api = ref.watch(agentRunsApiProvider);
    return MasterList<AgentRun>(
      title: l.agentRuns,
      searchHint: l.agentRunsSearch,
      emptyIcon: Icons.troubleshoot_outlined,
      emptyTitle: l.agentRunsEmpty,
      emptyBody: '',
      filters: [l.filterAll, l.runsFailed, l.runsSlow],
      savedToast: false,
      load: ({query, required includeArchived, required filter, required offset}) async {
        final page = await api.runs(show: _filters[filter], query: query, offset: offset);
        return (rows: page.data.toList(), nextOffset: page.nextOffset);
      },
      onOpen: (run) async {
        await context.push<void>('/app/settings/agent-runs/${run.id}');
        return false;
      },
      rowBuilder: (context, run) => ListTile(
        title: Text('${run.businessName ?? l.runNoBusiness} · ${run.agent} · ${run.step}'),
        subtitle: Text(
          [_when(run.createdAt), _took(run.durationMs), run.error ?? run.model ?? l.runOwnCode].join(' · '),
        ),
        trailing: run.error == null ? null : TagLabel(l.runsFailed, warning: true),
      ),
    );
  }
}

/// Screen ID `staff.agentRun`: everything the agents did for one capture, step by step.
class AgentRunScreen extends ConsumerStatefulWidget {
  const AgentRunScreen({super.key, required this.id});

  /// Any one try of the run.
  final String id;

  @override
  ConsumerState<AgentRunScreen> createState() => _AgentRunScreenState();
}

class _AgentRunScreenState extends ConsumerState<AgentRunScreen> {
  AgentRunDetail? _run;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _failed = false);
    try {
      final run = await ref.read(agentRunsApiProvider).run(widget.id);
      if (mounted) setState(() => _run = run);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final phone = screenSizeOf(context) == ScreenSize.phone;
    final run = _run;
    return SingleChildScrollView(
      padding: EdgeInsets.all(phone ? Space.lg : Space.xxl - 4),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 860),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                IconButton(
                  onPressed: () => context.canPop() ? context.pop() : context.go('/app/settings/agent-runs'),
                  icon: const BackButtonIcon(),
                  tooltip: l.back,
                ),
                const SizedBox(width: Space.sm),
                Expanded(
                  child: Text(
                    run == null ? l.agentRuns : run.runs.first.businessName ?? l.runNoBusiness,
                    style: phone ? t.headlineSmall : t.headlineMedium,
                  ),
                ),
              ],
            ),
            const SizedBox(height: Space.lg),
            if (_failed)
              EmptyState(
                icon: Icons.cloud_off_outlined,
                title: l.loadFailed,
                body: '',
                action: TextButton(onPressed: _load, child: Text(l.tryAgain)),
              )
            else if (run == null)
              const Skeleton()
            else ...[
              if (run.capture case final capture?) ...[_CaptureCard(capture), const SizedBox(height: Space.lg)],
              Text(l.runSteps, style: t.titleMedium),
              for (final step in run.runs) ...[const SizedBox(height: Space.sm), _StepCard(step)],
            ],
          ],
        ),
      ),
    );
  }
}

class _CaptureCard extends StatelessWidget {
  const _CaptureCard(this.capture);
  final AgentRunCapture capture;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(l.runInput, style: t.titleMedium),
          const SizedBox(height: Space.sm),
          SelectableText(capture.input ?? l.runPhoto, style: t.bodyLarge),
          const SizedBox(height: Space.sm),
          Text(
            [_when(capture.createdAt), l.runStatus(capture.status.name), ?capture.error?.name].join(' · '),
            style: t.bodySmall,
          ),
        ],
      ),
    );
  }
}

class _StepCard extends StatelessWidget {
  const _StepCard(this.run);
  final AgentRun run;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final t = Theme.of(context).textTheme;
    final c = AppColors.of(context);
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: Space.sm,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text('${run.agent} ${run.version} · ${run.step}', style: t.titleSmall),
              if (run.error != null) TagLabel(l.runsFailed, warning: true),
            ],
          ),
          const SizedBox(height: Space.xs),
          Text(
            [
              _when(run.createdAt),
              _took(run.durationMs),
              run.model ?? l.runOwnCode,
              if (run.promptVersion case final version?) l.runPrompt(version),
              if (run.tokens case final tokens?) l.runTokens(tokens),
              if (run.costPaise > 0) formatRupees(run.costPaise),
            ].join(' · '),
            style: t.bodySmall,
          ),
          if (run.error case final error?) ...[
            const SizedBox(height: Space.sm),
            SelectableText(error, style: t.bodyMedium?.copyWith(color: c.overdue)),
          ],
          if (run.output case final output?) ...[
            const SizedBox(height: Space.sm),
            Container(
              padding: const EdgeInsets.all(Space.md),
              decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(Radii.control)),
              child: SelectableText(output, style: t.bodySmall),
            ),
          ],
        ],
      ),
    );
  }
}
