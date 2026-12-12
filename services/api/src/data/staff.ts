import mongoose, { Types } from 'mongoose';
import { AgentRunModel, type AgentRunDoc, type AgentRunInput } from './agent-runs.js';
import { BusinessModel, type BusinessDoc } from './accounts.js';
import { CaptureModel, type CaptureDoc, type CaptureError, type CaptureIntent, type CaptureKind, type CaptureStatus } from './captures.js';
import { escapeRegex, type Page } from './masters.js';

/** A step this slow is worth a look: a usual model call takes 1 to 5 seconds (D23). */
export const SLOW_RUN_MS = 10_000;

export const RUN_FILTERS = ['all', 'failed', 'slow'] as const;
export type RunFilter = (typeof RUN_FILTERS)[number];

export type StaffRun = Omit<AgentRunInput, 'output' | 'jobId'> & {
  id: string;
  businessId: string;
  /** Null when the business is gone. */
  businessName: string | null;
  createdAt: Date;
};

export type StaffRunDetail = {
  /** What the agents read; null when the run was not for a capture. */
  capture: {
    id: string;
    kind: CaptureKind;
    intent: CaptureIntent;
    status: CaptureStatus;
    error: CaptureError | null;
    /** The typed bill, or what the voice note said. */
    input: string | null;
    createdAt: Date;
  } | null;
  /** Every try for the capture, oldest first. */
  runs: (StaffRun & { output: unknown })[];
};

export type RunQuery = { show: RunFilter; q?: string | undefined; limit: number; offset: number };

/**
 * The only reads across businesses (D23), for the staff routes alone: they are behind the staff check, change
 * nothing, and every other store takes a business ID first.
 */
export interface StaffStore {
  /** Tries of every business, newest first; q is part of the business's name. */
  listRuns(query: RunQuery): Promise<Page<StaffRun>>;
  /** The whole run a try belongs to. */
  openRun(id: string): Promise<StaffRunDetail | null>;
}

type Row = Omit<AgentRunDoc, 'output'> & { _id: Types.ObjectId };

export function createMongoStaffStore(): StaffStore {
  const Runs = AgentRunModel as mongoose.Model<AgentRunDoc>;
  const Businesses = BusinessModel as mongoose.Model<BusinessDoc>;
  const Captures = CaptureModel as mongoose.Model<CaptureDoc>;

  const namesOf = async (rows: Row[]) => {
    const ids = [...new Set(rows.map((r) => r.businessId.toString()))];
    const found = await Businesses.find({ _id: { $in: ids } }, { name: 1 }).lean();
    return new Map(found.map((b) => [b._id.toString(), b.name]));
  };
  const toRun = (r: Row, names: Map<string, string>): StaffRun => ({
    id: r._id.toString(),
    businessId: r.businessId.toString(),
    businessName: names.get(r.businessId.toString()) ?? null,
    agent: r.agent,
    version: r.version,
    step: r.step,
    captureId: r.captureId?.toString() ?? null,
    model: r.model,
    promptVersion: r.promptVersion,
    tokens: r.tokens,
    costPaise: r.costPaise,
    durationMs: r.durationMs,
    error: r.error,
    createdAt: r.createdAt,
  });

  return {
    async listRuns({ show, q, limit, offset }) {
      const shops = q ? await Businesses.find({ name: new RegExp(escapeRegex(q), 'i') }).distinct('_id') : null;
      const rows = await Runs.find(
        {
          ...(show === 'failed' ? { error: { $ne: null } } : {}),
          ...(show === 'slow' ? { durationMs: { $gte: SLOW_RUN_MS } } : {}),
          ...(shops ? { businessId: { $in: shops } } : {}),
        },
        { output: 0 },
      )
        .sort({ createdAt: -1, _id: -1 })
        .skip(offset)
        .limit(limit + 1)
        .lean<Row[]>();
      const shown = rows.slice(0, limit);
      const names = await namesOf(shown);
      return { data: shown.map((r) => toRun(r, names)), nextOffset: rows.length > limit ? offset + limit : null };
    },

    async openRun(id) {
      const run = await Runs.findById(id).lean<(Row & { output: unknown }) | null>();
      if (!run) return null;
      // The capture and its tries are found within the run's own business.
      const own = { businessId: run.businessId };
      const [rows, capture] = run.captureId
        ? await Promise.all([
            Runs.find({ ...own, captureId: run.captureId }).sort({ createdAt: 1, _id: 1 }).lean<(Row & { output: unknown })[]>(),
            Captures.findOne({ ...own, _id: run.captureId }).lean(),
          ])
        : [[run], null];
      const names = await namesOf([run]);
      return {
        capture: capture && {
          id: capture._id.toString(),
          kind: capture.kind,
          intent: capture.intent,
          status: capture.status,
          error: capture.error,
          input: capture.text ?? capture.transcript,
          createdAt: capture.createdAt,
        },
        runs: rows.map((r) => ({ ...toRun(r, names), output: r.output })),
      };
    },
  };
}
