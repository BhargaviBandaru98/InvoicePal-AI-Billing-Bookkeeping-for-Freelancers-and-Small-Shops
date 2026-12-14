import mongoose, { Schema, Types } from 'mongoose';
import { LANGUAGES, type Language } from './accounts.js';

/** A browser or phone the owner asked to be notified on (D26). */
export type Device = { installationId: string; language: Language };

/** Only so many of a shop's devices are notified: the ones used last. */
const DEVICES_MAX = 20;

export interface DeviceStore {
  /** Saves the device for this business. A device has one business, so it leaves the one it was in. */
  save(businessId: string, device: Device): Promise<void>;
  ofBusiness(businessId: string): Promise<Device[]>;
  remove(businessId: string, installationIds: string[]): Promise<void>;
  /** The IDs of every business with a device, for the morning sweep: the one read across businesses here (D26). */
  businessIds(): Promise<string[]>;
}

type DeviceDoc = Device & { businessId: Types.ObjectId };

const deviceSchema = new Schema<DeviceDoc>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', required: true, index: true },
    installationId: { type: String, required: true, unique: true },
    language: { type: String, enum: LANGUAGES, required: true },
  },
  { timestamps: true },
);

export const DeviceModel = mongoose.models['Device'] ?? mongoose.model<DeviceDoc>('Device', deviceSchema);

export function createMongoDeviceStore(): DeviceStore {
  const Devices = mongoose.model<DeviceDoc>('Device');
  return {
    async save(businessId, { installationId, language }) {
      await Devices.updateOne(
        { installationId },
        { $set: { businessId: new Types.ObjectId(businessId), language } },
        { upsert: true },
      );
    },

    async ofBusiness(businessId) {
      const rows = await Devices.find({ businessId: new Types.ObjectId(businessId) })
        .sort({ updatedAt: -1 })
        .limit(DEVICES_MAX)
        .lean();
      return rows.map(({ installationId, language }) => ({ installationId, language }));
    },

    async remove(businessId, installationIds) {
      await Devices.deleteMany({
        businessId: new Types.ObjectId(businessId),
        installationId: { $in: installationIds },
      });
    },

    async businessIds() {
      return (await Devices.distinct('businessId')).map((id) => id.toString());
    },
  };
}
