import mongoose from 'mongoose';

const deviceSchema = new mongoose.Schema(
  {
    sensorId: {
      type: String,
      required: [true, 'Sensor ID is required.'],
      unique: true,
      trim: true,
      minlength: 1,
      maxlength: 120,
    },
    name: {
      type: String,
      required: [true, 'Device name is required.'],
      trim: true,
      minlength: 1,
      maxlength: 120,
    },
    sensorType: {
      type: String,
      required: [true, 'Sensor type is required.'],
      trim: true,
      maxlength: 100,
    },
    location: {
      type: String,
      trim: true,
      default: '',
      maxlength: 150,
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: 500,
    },
    enabled: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
    collection: 'devices',
  }
);

export const Device =
  mongoose.models.Device || mongoose.model('Device', deviceSchema);

export default Device;