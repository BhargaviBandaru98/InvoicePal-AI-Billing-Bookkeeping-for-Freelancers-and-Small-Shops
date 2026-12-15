import mongoose, { Schema, type Types } from 'mongoose';

/** Every change of an item's stock: a bill issued or cancelled (D13), the owner's own adjustment (D32), or a
 * purchase saved, changed or deleted (D39). */
export type StockMovementDoc = {
  businessId: Types.ObjectId;
  itemId: Types.ObjectId;
  qtyChange: number;
  reason: 'sale' | 'cancel' | 'manual' | 'purchase';
  /** The bill, or the expense of a purchase (D39); null for an adjustment by hand. */
  refId: Types.ObjectId | null;
  /** Only an adjustment by hand has one, so a retried request changes the stock once. */
  idempotencyKey?: string;
};

const stockMovementSchema = new Schema<StockMovementDoc>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true },
    itemId: { type: Schema.Types.ObjectId, ref: 'Item', required: true },
    qtyChange: { type: Number, required: true },
    reason: { type: String, enum: ['sale', 'cancel', 'manual', 'purchase'], required: true },
    refId: { type: Schema.Types.ObjectId, default: null },
    idempotencyKey: { type: String },
  },
  { timestamps: true },
);
stockMovementSchema.index({ businessId: 1, refId: 1 });
stockMovementSchema.index(
  { businessId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

export const StockMovementModel =
  mongoose.models['StockMovement'] ?? mongoose.model<StockMovementDoc>('StockMovement', stockMovementSchema);
