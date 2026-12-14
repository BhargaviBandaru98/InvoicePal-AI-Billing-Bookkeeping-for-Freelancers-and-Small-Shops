import mongoose, { Schema, Types } from 'mongoose';

/** One attempt of one agent step (D10, D18); the staff Agent runs page reads these. */
export type AgentRunInput = {
  agent: string;
  version: string;
  step: string;
  captureId: string | null;
  jobId: string | null;
  /** The model that answered; null when our own code did the step (the parser). */
  model: string | null;
  promptVersion: string | null;
  /** The step's checked output; null when it failed. */
  output: unknown;
  tokens: number | null;
  costPaise: number;
  durationMs: number;
  error: string | null;
};

/** Every method takes the business ID first. */
export interface AgentRunStore {
  record(businessId: string, run: AgentRunInput): Promise<void>;
}

export type AgentRunDoc = Omit<AgentRunInput, 'captureId'> & {
  businessId: Types.ObjectId;
  captureId: Types.ObjectId | null;
  createdAt: Date;
};

const agentRunSchema = new Schema<AgentRunDoc>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true },
    agent: { type: String, required: true },
    version: { type: String, required: true },
    step: { type: String, required: true },
    captureId: { type: Schema.Types.ObjectId, ref: 'Capture', default: null },
    jobId: { type: String, default: null },
    model: { type: String, default: null },
    promptVersion: { type: String, default: null },
    output: { type: Schema.Types.Mixed, default: null },
    tokens: { type: Number, default: null },
    costPaise: { type: Number, required: true, default: 0 },
    durationMs: { type: Number, required: true },
    error: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
agentRunSchema.index({ businessId: 1, captureId: 1, createdAt: 1 });
agentRunSchema.index({ businessId: 1, createdAt: -1 });
agentRunSchema.index({ createdAt: -1 }); // the staff list across businesses (D23)

export const AgentRunModel = mongoose.models['AgentRun'] ?? mongoose.model<AgentRunDoc>('AgentRun', agentRunSchema);

export function createMongoAgentRunStore(): AgentRunStore {
  const Runs = mongoose.model<AgentRunDoc>('AgentRun');
  return {
    async record(businessId, run) {
      await Runs.create({
        ...run,
        businessId: new Types.ObjectId(businessId),
        captureId: run.captureId ? new Types.ObjectId(run.captureId) : null,
      });
    },
  };
}
