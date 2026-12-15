import mongoose, { Schema, Types } from 'mongoose';
import type { Identity } from '../auth/verifier.js';
import { GST_TYPES, STATE_CODES, type GstType, type StateCode } from '../domain/gst.js';
import { DEFAULT_REMINDER_DAYS, type ReminderSchedule } from '../domain/reminders.js';

export const LANGUAGES = ['en', 'hi', 'te'] as const;
export type Language = (typeof LANGUAGES)[number];

/** How long a paid or cancelled bill is kept after its date (D36). */
export const KEEP_BILLS = ['eight_years', 'ten_years', 'always'] as const;
export type KeepBills = (typeof KEEP_BILLS)[number];
/** The owner's own number of years: never below what section 36 of the CGST Act asks for (D36). */
export const KEEP_YEARS = { min: 8, max: 50 } as const;

/** Version of the terms and privacy policy the owner agrees to at business setup. */
export const TERMS_VERSION = '2026-12-14';

export type Address = { line1: string; line2?: string | undefined; city: string; pincode: string };

export type UserRecord = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  appLanguage: Language;
  termsAcceptedAt: Date | null;
  /** YYYY-MM-DD in India: the day the account is deleted, if the owner asked for it (D36). */
  deletionDate: string | null;
};

/** How the shop's bills look (D38). */
export const BILL_LAYOUTS = ['plain', 'letterhead', 'bill_book'] as const;
export const BILL_COLORS = ['black', 'blue', 'green', 'maroon'] as const;
export const BILL_FONTS = ['sans', 'serif'] as const;
export type BillStyle = {
  layout: (typeof BILL_LAYOUTS)[number];
  color: (typeof BILL_COLORS)[number];
  font: (typeof BILL_FONTS)[number];
  /** The owner's own line above the shop's name. */
  heading: string | null;
};
export const PLAIN_STYLE: BillStyle = { layout: 'plain', color: 'black', font: 'sans', heading: null };

export const billStyleSchema = new Schema<BillStyle>(
  {
    layout: { type: String, enum: BILL_LAYOUTS, required: true },
    color: { type: String, enum: BILL_COLORS, required: true },
    font: { type: String, enum: BILL_FONTS, required: true },
    heading: { type: String, default: null },
  },
  { _id: false },
);

export const toBillStyle = (s: BillStyle): BillStyle => ({
  layout: s.layout,
  color: s.color,
  font: s.font,
  heading: s.heading ?? null,
});

export type BusinessFields = {
  name: string;
  address: Address;
  stateCode: StateCode;
  gstType: GstType;
  gstin: string | null;
  /** Printed on bills (D28): a phone number, and one more line such as an FSSAI or drug licence number. */
  billPhone: string | null;
  billLine: string | null;
  invoicePrefix: string;
  language: Language;
  /** When payment reminders go out (D25). */
  reminderDefaults: ReminderSchedule;
  /** The day a month starts in the shop's reports, 1 to 28 (D34). */
  monthStartDay: number;
  keepBills: KeepBills;
  /** Counts instead of keepBills when set. keepBills is then always, so an app that does not know it deletes nothing. */
  keepBillsYears: number | null;
  billStyle: BillStyle;
};

/** An app that does not know the bill's look leaves it out, and the saved one stays (D38). */
export type BusinessChange = Omit<BusinessFields, 'billStyle'> & { billStyle?: BillStyle | undefined };

export type BusinessRecord = BusinessFields & { id: string };

export type SetupInput = BusinessFields & { ownerPhone: string; appLanguage: Language };

/** Everything the sign-in and setup routes need from the database. */
export interface AccountStore {
  /** Finds the user for this Firebase account, creating it on first sign-in. */
  ensureUser(identity: Identity): Promise<UserRecord>;
  findBusiness(ownerId: string): Promise<BusinessRecord | null>;
  /** The business by its own ID, for the worker, which has no signed-in owner (D21). */
  getBusiness(businessId: string): Promise<BusinessRecord | null>;
  /** Creates the business and saves the owner's phone, language and consent together. Null if one exists. */
  setUpBusiness(ownerId: string, input: SetupInput): Promise<{ user: UserRecord; business: BusinessRecord } | null>;
  updateBusiness(ownerId: string, fields: BusinessChange): Promise<BusinessRecord | null>;
  /** Sets the day the account is deleted, keeping one set earlier; null keeps the account after all (D36). */
  setDeletionDate(userId: string, date: string | null): Promise<UserRecord>;
}

type UserDoc = {
  firebaseUid: string;
  name: string;
  email: string | null;
  phone: string | null;
  appLanguage: Language;
  termsAcceptedAt: Date | null;
  termsVersion: string | null;
  deletionDate?: string | null;
};

export type BusinessDoc = BusinessFields & { ownerId: Types.ObjectId };

const userSchema = new Schema<UserDoc>(
  {
    firebaseUid: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    email: { type: String, default: null },
    phone: { type: String, default: null },
    appLanguage: { type: String, enum: LANGUAGES, required: true, default: 'en' },
    termsAcceptedAt: { type: Date, default: null },
    termsVersion: { type: String, default: null },
    deletionDate: { type: String, default: null },
  },
  { timestamps: true },
);
// The daily job finds the accounts to delete (D36).
userSchema.index({ deletionDate: 1 }, { partialFilterExpression: { deletionDate: { $type: 'string' } } });

const businessSchema = new Schema<BusinessDoc>(
  {
    // One business per owner (requirements: one owner per business, no staff accounts in v1).
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    name: { type: String, required: true },
    address: {
      line1: { type: String, required: true },
      line2: { type: String },
      city: { type: String, required: true },
      pincode: { type: String, required: true },
    },
    stateCode: { type: String, enum: STATE_CODES, required: true },
    gstType: { type: String, enum: GST_TYPES, required: true },
    gstin: { type: String, default: null },
    billPhone: { type: String, default: null },
    billLine: { type: String, default: null },
    invoicePrefix: { type: String, required: true },
    language: { type: String, enum: LANGUAGES, required: true },
    reminderDefaults: { enabled: { type: Boolean, required: true }, daysFromDue: { type: [Number] } },
    monthStartDay: { type: Number, min: 1, max: 28, default: 1 },
    keepBills: { type: String, enum: KEEP_BILLS, default: 'eight_years' },
    keepBillsYears: { type: Number, min: KEEP_YEARS.min, max: KEEP_YEARS.max, default: null },
    billStyle: { type: billStyleSchema, default: () => ({ ...PLAIN_STYLE }) },
  },
  { timestamps: true },
);

export const UserModel = mongoose.models['User'] ?? mongoose.model<UserDoc>('User', userSchema);
export const BusinessModel = mongoose.models['Business'] ?? mongoose.model<BusinessDoc>('Business', businessSchema);

const toUser = (doc: UserDoc & { _id: Types.ObjectId }): UserRecord => ({
  id: doc._id.toString(),
  name: doc.name,
  email: doc.email,
  phone: doc.phone,
  appLanguage: doc.appLanguage,
  termsAcceptedAt: doc.termsAcceptedAt,
  deletionDate: doc.deletionDate ?? null,
});

const toBusiness = (doc: BusinessDoc & { _id: Types.ObjectId }): BusinessRecord => ({
  id: doc._id.toString(),
  name: doc.name,
  address: {
    line1: doc.address.line1,
    ...(doc.address.line2 ? { line2: doc.address.line2 } : {}),
    city: doc.address.city,
    pincode: doc.address.pincode,
  },
  stateCode: doc.stateCode,
  gstType: doc.gstType,
  gstin: doc.gstin,
  // Shops set up before D28 have neither.
  billPhone: doc.billPhone ?? null,
  billLine: doc.billLine ?? null,
  invoicePrefix: doc.invoicePrefix,
  language: doc.language,
  reminderDefaults: {
    enabled: doc.reminderDefaults.enabled,
    // Shops set up before Phase 4 have no days saved.
    daysFromDue: doc.reminderDefaults.daysFromDue?.length
      ? [...doc.reminderDefaults.daysFromDue]
      : [...DEFAULT_REMINDER_DAYS],
  },
  // Shops set up before D34 have none.
  monthStartDay: doc.monthStartDay ?? 1,
  // ... nor this before D36.
  keepBills: doc.keepBills ?? 'eight_years',
  keepBillsYears: doc.keepBillsYears ?? null,
  // ... nor this before D38.
  billStyle: doc.billStyle ? toBillStyle(doc.billStyle) : { ...PLAIN_STYLE },
});

const DUPLICATE_KEY = 11000;
const isDuplicateKey = (err: unknown) =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === DUPLICATE_KEY;

/** MongoDB implementation. The business is always looked up by its owner, so one owner never sees another's. */
export function createMongoAccountStore(): AccountStore {
  const Users = mongoose.model<UserDoc>('User');
  const Businesses = mongoose.model<BusinessDoc>('Business');

  return {
    async ensureUser(identity) {
      const doc = await Users.findOneAndUpdate(
        { firebaseUid: identity.uid },
        { $set: { name: identity.name, email: identity.email }, $setOnInsert: { firebaseUid: identity.uid } },
        { upsert: true, returnDocument: 'after', lean: true },
      );
      if (!doc) throw new Error('user upsert returned nothing');
      return toUser(doc);
    },

    async findBusiness(ownerId) {
      const doc = await Businesses.findOne({ ownerId: new Types.ObjectId(ownerId) }).lean();
      return doc ? toBusiness(doc) : null;
    },

    async getBusiness(businessId) {
      const doc = await Businesses.findById(new Types.ObjectId(businessId)).lean();
      return doc ? toBusiness(doc) : null;
    },

    async setUpBusiness(ownerId, input) {
      const { ownerPhone, appLanguage, ...fields } = input;
      try {
        return await mongoose.connection.transaction(async (session) => {
          const [created] = await Businesses.create([{ ...fields, ownerId: new Types.ObjectId(ownerId) }], { session });
          if (!created) throw new Error('business create returned nothing');
          const user = await Users.findByIdAndUpdate(
            ownerId,
            { $set: { phone: ownerPhone, appLanguage, termsAcceptedAt: new Date(), termsVersion: TERMS_VERSION } },
            { session, returnDocument: 'after', lean: true },
          );
          if (!user) throw new Error('owner not found');
          return { user: toUser(user), business: toBusiness(created.toObject()) };
        });
      } catch (err) {
        if (isDuplicateKey(err)) return null;
        throw err;
      }
    },

    async updateBusiness(ownerId, fields) {
      const { address, billStyle, ...rest } = fields;
      const doc = await Businesses.findOneAndUpdate(
        { ownerId: new Types.ObjectId(ownerId) },
        // Replace the address as a whole so a removed line2 does not linger.
        { $set: { ...rest, address, ...(billStyle ? { billStyle } : {}) } },
        { returnDocument: 'after', lean: true, runValidators: true },
      );
      return doc ? toBusiness(doc) : null;
    },

    async setDeletionDate(userId, date) {
      const _id = new Types.ObjectId(userId);
      await Users.updateOne(date === null ? { _id } : { _id, deletionDate: null }, { $set: { deletionDate: date } });
      const doc = await Users.findById(_id).lean();
      if (!doc) throw new Error('user not found');
      return toUser(doc);
    },
  };
}
