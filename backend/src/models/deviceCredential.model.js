import mongoose from 'mongoose';

const deviceCredentialSchema = new mongoose.Schema(
  {
    sensorId: {
      type: String,
      required: true,
      unique: true,
      immutable: true,
      trim: true,
      maxlength: 120,
    },

    keyHash: {
      type: String,
      required: true,
      select: false,
    },

    revokedAt: {
      type: Date,
      default: null,
    },

    lastUsedAt: {
      type: Date,
      default: null,
    },

    rotatedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'device_credentials',

    toJSON: {
      transform(_doc, ret) {
        delete ret.keyHash;
        delete ret.__v;
        return ret;
      },
    },
  }
);

export const DeviceCredential =
  mongoose.models.DeviceCredential ||
  mongoose.model(
    'DeviceCredential',
    deviceCredentialSchema
  );

export default DeviceCredential;