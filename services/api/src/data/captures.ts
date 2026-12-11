import mongoose, { Schema, Types } from 'mongoose';
import { Extraction } from '../agents/extraction.js';

export const CAPTURE_INTENTS = ['sale', 'expense'] as const;
export type CaptureIntent = (typeof CAPTURE_INTENTS)[number];
export const CAPTURE_STATUSES = ['queued', 'processing', 'ready', 'failed'] as const;
export type CaptureStatus = (typeof CAPTURE_STATUSES)[number];
/** The step the progress screen shows (D18). */
export const CAPTURE_STEPS = ['transcribing', 'extracting', 'matching', 'checking_gst'] as const;
export type CaptureStep = (typeof CAPTURE_STEPS)[number];
export const CAPTURE_ERRORS = ['extraction_failed', 'processing_failed'] as const;
export type CaptureError = (typeof CAPTURE_ERRORS)[number];

/** Typed text only for now; audio and image join with uploads (D18). */
export type CaptureInput = { kind: 'text'; intent: CaptureIntent; text: string };

export type CaptureRecord = {
  id: string;
  kind: 'text';
  intent: CaptureIntent;
  status: CaptureStatus;
  step: CaptureStep | null;
  text: string | null;
  extraction: Extraction | null;
  /** Whether the extraction was read with confidence (D17); null until extracted. */
  sure: boolean | null;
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
  /** Saves the extracting step's result, so a job that runs again does not read the bill twice. */
  saveExtraction(businessId: string, id: string, extraction: Extraction, sure: boolean): Promise<boolean>;
  /** Ready for the owner's review; false if already ready or failed. */
  finish(businessId: string, id: string): Promise<boolean>;
  /** Failed with a reason; false if already ready or failed. */
  fail(businessId: string, id: string, error: CaptureError): Promise<boolean>;
}

type CaptureDoc = {
  businessId: Types.ObjectId;
  idempotencyKey: string;
  kind: 'text';
  intent: CaptureIntent;
  status: CaptureStatus;
  step: CaptureStep | null;
  text: string | null;
  extraction: unknown;
  sure: boolean | null;
  error: CaptureError | null;
  createdAt: Date;
  updatedAt: Date;
};

const captureSchema = new Schema<CaptureDoc>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true },
    idempotencyKey: { type: String, required: true },
    kind: { type: String, enum: ['text'], required: true },
    intent: { type: String, enum: CAPTURE_INTENTS, required: true },
    status: { type: String, enum: CAPTURE_STATUSES, required: true },
    step: { type: String, enum: [...CAPTURE_STEPS, null], default: null },
    text: { type: String, default: null },
    // Checked against the Extraction schema before it is saved and when it is read.
    extraction: { type: Schema.Types.Mixed, default: null },
    sure: { type: Boolean, default: null },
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
  text: doc.text,
  extraction: doc.extraction === null || doc.extraction === undefined ? null : Extraction.parse(doc.extraction),
  sure: doc.sure,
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
          ...input,
          businessId: new Types.ObjectId(businessId),
          idempotencyKey,
          status: 'queued',
          step: null,
          extraction: null,
          sure: null,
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

    saveExtraction: (businessId, id, extraction, sure) =>
      changed(businessId, id, { extraction: Extraction.parse(extraction), sure }),

    finish: (businessId, id) => changed(businessId, id, { status: 'ready', step: null }),

    fail: (businessId, id, error) => changed(businessId, id, { status: 'failed', step: null, error }),
  };
}
