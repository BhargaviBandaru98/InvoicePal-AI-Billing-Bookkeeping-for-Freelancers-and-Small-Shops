import mongoose, { Schema, Types } from 'mongoose';
import { LANGUAGES, type Language } from './accounts.js';
import { CaptureExpense, Extraction } from '../agents/extraction.js';

export const CAPTURE_INTENTS = ['sale', 'expense'] as const;
export type CaptureIntent = (typeof CAPTURE_INTENTS)[number];
export const CAPTURE_STATUSES = ['queued', 'processing', 'ready', 'failed'] as const;
export type CaptureStatus = (typeof CAPTURE_STATUSES)[number];
/** The step the progress screen shows (D18). */
export const CAPTURE_STEPS = ['transcribing', 'extracting', 'matching', 'checking_gst'] as const;
export type CaptureStep = (typeof CAPTURE_STEPS)[number];
export const CAPTURE_ERRORS = ['extraction_failed', 'transcription_failed', 'ai_unavailable', 'processing_failed'] as const;
export type CaptureError = (typeof CAPTURE_ERRORS)[number];
/** Who read the bill: our own parser (D17) or a model through the AI router (D19). */
export const EXTRACTED_BY = ['parser', 'ai'] as const;
export type ExtractedBy = (typeof EXTRACTED_BY)[number];

/** What the owner must check on a drafted capture (D21); the contract's CaptureFlag. */
export const FLAG_CODES = [
  'customer_not_matched',
  'customer_match_low',
  'customer_matched_by_ai',
  'item_not_matched',
  'item_match_low',
  'item_matched_by_ai',
  'unit_differs',
  'no_rate',
  'low_confidence',
  'total_differs',
  'discount_dropped',
] as const;
export type FlagCode = (typeof FLAG_CODES)[number];
/** line: the draft line it is about, or null for the customer or the total; said: what was said, to compare. */
export type CaptureFlag = { code: FlagCode; line: number | null; said: string | null };

export const CAPTURE_KINDS = ['text', 'audio', 'image'] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];

/** A typed bill, or a voice note or photo already uploaded (D20). */
export type CaptureInput =
  | { kind: 'text'; intent: CaptureIntent; text: string }
  | { kind: 'audio'; intent: CaptureIntent; fileKey: string; language: Language | null }
  | { kind: 'image'; intent: CaptureIntent; fileKey: string };

export type CaptureRecord = {
  id: string;
  kind: CaptureKind;
  intent: CaptureIntent;
  status: CaptureStatus;
  step: CaptureStep | null;
  text: string | null;
  /** The voice note or photo, kept for audit (FR-1.6). */
  fileKey: string | null;
  /** Internal: what the app was shown in when a voice note was recorded, if it said (D20). */
  language: Language | null;
  /** What the voice note said; null until transcribed. */
  transcript: string | null;
  extraction: Extraction | null;
  /** What was read of an expense (D30, D31), which has no extraction; null until then. */
  expense: CaptureExpense | null;
  /** Whether the reading is one to trust (D17, D30); null until extracted. */
  sure: boolean | null;
  /** Internal: lets a job that runs again skip the AI when it already answered. */
  extractedBy: ExtractedBy | null;
  /** Set while every AI provider is out of quota: the capture waits until then (D19). */
  aiBusyUntil: Date | null;
  /** The draft invoice the Ledger agent made (D21); null until then. */
  invoiceId: string | null;
  /** What the owner must check on the draft (FR-1.4, D21). */
  flags: CaptureFlag[];
  error: CaptureError | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Captures of one business: every method takes the business ID first and every query filters by it. A capture
 * moves queued → processing → ready or failed, and never back (D18).
 */
export interface CaptureStore {
  /** A second call with the same key returns the first capture, with created false. */
  create(businessId: string, idempotencyKey: string, input: CaptureInput): Promise<{ capture: CaptureRecord; created: boolean }>;
  get(businessId: string, id: string): Promise<CaptureRecord | null>;
  /** Marks the step starting now; false if the capture is already ready or failed. */
  startStep(businessId: string, id: string, step: CaptureStep): Promise<boolean>;
  /** Saves what a voice note said, so a job that runs again does not send it twice; clears aiBusyUntil. */
  saveTranscript(businessId: string, id: string, transcript: string): Promise<boolean>;
  /** Saves a reading of the bill, so a job that runs again does not read it twice; clears aiBusyUntil. */
  saveExtraction(businessId: string, id: string, extraction: Extraction, sure: boolean, by: ExtractedBy): Promise<boolean>;
  /** Saves what was read of an expense (D30, D31); clears aiBusyUntil. */
  saveExpense(businessId: string, id: string, expense: CaptureExpense, sure: boolean): Promise<boolean>;
  /** Every AI provider is out of quota: the job waits until then; false if already ready or failed. */
  waitForAi(businessId: string, id: string, until: Date): Promise<boolean>;
  /** Links the draft invoice the Ledger agent made and what the owner must check on it (D21). */
  saveDraft(businessId: string, id: string, invoiceId: string, flags: CaptureFlag[]): Promise<boolean>;
  /** Ready for the owner's review; false if already ready or failed. */
  finish(businessId: string, id: string): Promise<boolean>;
  /** Failed with a reason; false if already ready or failed. */
  fail(businessId: string, id: string, error: CaptureError): Promise<boolean>;
}

export type CaptureDoc = {
  businessId: Types.ObjectId;
  idempotencyKey: string;
  kind: CaptureKind;
  intent: CaptureIntent;
  status: CaptureStatus;
  step: CaptureStep | null;
  text: string | null;
  fileKey: string | null;
  language: Language | null;
  transcript: string | null;
  extraction: unknown;
  expense: unknown;
  sure: boolean | null;
  extractedBy: ExtractedBy | null;
  aiBusyUntil: Date | null;
  invoiceId: Types.ObjectId | null;
  flags: CaptureFlag[];
  error: CaptureError | null;
  createdAt: Date;
  updatedAt: Date;
};

const captureSchema = new Schema<CaptureDoc>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true },
    idempotencyKey: { type: String, required: true },
    kind: { type: String, enum: CAPTURE_KINDS, required: true },
    intent: { type: String, enum: CAPTURE_INTENTS, required: true },
    status: { type: String, enum: CAPTURE_STATUSES, required: true },
    step: { type: String, enum: [...CAPTURE_STEPS, null], default: null },
    text: { type: String, default: null },
    fileKey: { type: String, default: null },
    language: { type: String, enum: [...LANGUAGES, null], default: null },
    transcript: { type: String, default: null },
    // Each is checked against its schema before it is saved and when it is read.
    extraction: { type: Schema.Types.Mixed, default: null },
    expense: { type: Schema.Types.Mixed, default: null },
    sure: { type: Boolean, default: null },
    extractedBy: { type: String, enum: [...EXTRACTED_BY, null], default: null },
    aiBusyUntil: { type: Date, default: null },
    invoiceId: { type: Schema.Types.ObjectId, default: null },
    flags: {
      type: [
        {
          _id: false,
          code: { type: String, enum: FLAG_CODES, required: true },
          line: { type: Number, default: null },
          said: { type: String, default: null },
        },
      ],
      default: [],
    },
    error: { type: String, enum: [...CAPTURE_ERRORS, null], default: null },
  },
  { timestamps: true },
);
captureSchema.index({ businessId: 1, idempotencyKey: 1 }, { unique: true });
captureSchema.index({ businessId: 1, createdAt: -1 });

export const CaptureModel = mongoose.models['Capture'] ?? mongoose.model<CaptureDoc>('Capture', captureSchema);

const toCapture = (doc: CaptureDoc & { _id: Types.ObjectId }): CaptureRecord => ({
  id: doc._id.toString(),
  kind: doc.kind,
  intent: doc.intent,
  status: doc.status,
  step: doc.step,
  text: doc.text ?? null,
  fileKey: doc.fileKey ?? null,
  language: doc.language ?? null,
  transcript: doc.transcript ?? null,
  extraction: doc.extraction === null || doc.extraction === undefined ? null : Extraction.parse(doc.extraction),
  // Captures saved before D30 have no such field.
  expense: doc.expense === null || doc.expense === undefined ? null : CaptureExpense.parse(doc.expense),
  sure: doc.sure,
  // Captures saved before D19 have neither field.
  extractedBy: doc.extractedBy ?? null,
  aiBusyUntil: doc.aiBusyUntil ?? null,
  // Captures saved before D21 have neither field.
  invoiceId: doc.invoiceId ? doc.invoiceId.toString() : null,
  flags: (doc.flags ?? []).map((f) => ({ code: f.code, line: f.line ?? null, said: f.said ?? null })),
  error: doc.error,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

const DUPLICATE_KEY = 11000;
const isDuplicateKey = (err: unknown) =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === DUPLICATE_KEY;

const OPEN: CaptureStatus[] = ['queued', 'processing'];

export function createMongoCaptureStore(): CaptureStore {
  const Captures = mongoose.model<CaptureDoc>('Capture');
  const open = (businessId: string, id: string) => ({
    _id: new Types.ObjectId(id),
    businessId: new Types.ObjectId(businessId),
    status: { $in: OPEN },
  });
  const changed = async (businessId: string, id: string, set: Partial<CaptureDoc>) =>
    (await Captures.updateOne(open(businessId, id), { $set: set })).matchedCount === 1;

  return {
    async create(businessId, idempotencyKey, input) {
      try {
        const doc = await Captures.create({
          kind: input.kind,
          intent: input.intent,
          text: input.kind === 'text' ? input.text : null,
          fileKey: input.kind === 'text' ? null : input.fileKey,
          language: input.kind === 'audio' ? input.language : null,
          transcript: null,
          businessId: new Types.ObjectId(businessId),
          idempotencyKey,
          status: 'queued',
          step: null,
          extraction: null,
          expense: null,
          sure: null,
          extractedBy: null,
          aiBusyUntil: null,
          invoiceId: null,
          flags: [],
          error: null,
        });
        return { capture: toCapture(doc.toObject()), created: true };
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
        const first = await Captures.findOne({ businessId: new Types.ObjectId(businessId), idempotencyKey }).lean();
        if (!first) throw err;
        return { capture: toCapture(first), created: false };
      }
    },

    async get(businessId, id) {
      const doc = await Captures.findOne({
        _id: new Types.ObjectId(id),
        businessId: new Types.ObjectId(businessId),
      }).lean();
      return doc ? toCapture(doc) : null;
    },

    startStep: (businessId, id, step) => changed(businessId, id, { status: 'processing', step }),

    saveTranscript: (businessId, id, transcript) => changed(businessId, id, { transcript, aiBusyUntil: null }),

    saveExtraction: (businessId, id, extraction, sure, by) =>
      changed(businessId, id, { extraction: Extraction.parse(extraction), sure, extractedBy: by, aiBusyUntil: null }),

    saveExpense: (businessId, id, expense, sure) =>
      changed(businessId, id, { expense: CaptureExpense.parse(expense), sure, extractedBy: 'ai', aiBusyUntil: null }),

    waitForAi: (businessId, id, until) => changed(businessId, id, { aiBusyUntil: until }),

    saveDraft: (businessId, id, invoiceId, flags) =>
      changed(businessId, id, { invoiceId: new Types.ObjectId(invoiceId), flags }),

    finish: (businessId, id) => changed(businessId, id, { status: 'ready', step: null, aiBusyUntil: null }),

    fail: (businessId, id, error) => changed(businessId, id, { status: 'failed', step: null, aiBusyUntil: null, error }),
  };
}
