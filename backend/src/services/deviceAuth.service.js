import {
  randomBytes,
  createHash,
  timingSafeEqual,
} from 'node:crypto';

import { Device } from '../models/device.model.js';
import {
  DeviceCredential,
} from '../models/deviceCredential.model.js';

import { ApiError } from '../utils/apiError.js';
import { isConnected } from '../config/db.js';

export const deviceAuthDatabase = {
  isConnected: () => isConnected(),
};

function ensureDatabaseConnection() {
  if (!deviceAuthDatabase.isConnected()) {
    throw new ApiError(
      503,
      'Device authentication database unavailable'
    );
  }
}

function validateSensorId(sensorId) {
  if (
    typeof sensorId !== 'string' ||
    !sensorId.trim() ||
    sensorId.length > 120 ||
    sensorId !== sensorId.trim()
  ) {
    throw ApiError.badRequest('Invalid sensor ID');
  }
}

function hashApiKey(apiKey) {
  return createHash('sha256')
    .update(apiKey, 'utf8')
    .digest('hex');
}

export async function issueDeviceKey(sensorId) {
  ensureDatabaseConnection();
  validateSensorId(sensorId);

  const device = await Device.findOne({ sensorId });

  if (!device) {
    throw ApiError.notFound(
      'Registered device not found'
    );
  }

  if (!device.enabled) {
    throw ApiError.forbidden('Device is disabled');
  }

  const apiKey =
    `nf_device_${randomBytes(32).toString('hex')}`;

  const keyHash = hashApiKey(apiKey);

  await DeviceCredential.findOneAndUpdate(
    { sensorId },
    {
      $set: {
        keyHash,
        revokedAt: null,
        lastUsedAt: null,
        rotatedAt: new Date(),
      },
    },
    {
      upsert: true,
      new: true,
      runValidators: true,
    }
  );

  return {
    sensorId,
    apiKey,
  };
}

export async function authenticateDevice(
  sensorId,
  apiKey
) {
  ensureDatabaseConnection();

  if (
    typeof sensorId !== 'string' ||
    !sensorId ||
    sensorId.length > 120 ||
    typeof apiKey !== 'string' ||
    !/^nf_device_[a-f0-9]{64}$/.test(apiKey)
  ) {
    throw ApiError.unauthorized(
      'Invalid device credentials'
    );
  }

  const credential = await DeviceCredential
    .findOne({
      sensorId,
      revokedAt: null,
    })
    .select('+keyHash')
    .lean();

  if (!credential) {
    throw ApiError.unauthorized(
      'Invalid device credentials'
    );
  }

  const providedHash = Buffer.from(
    hashApiKey(apiKey),
    'hex'
  );

  const storedHash = Buffer.from(
    credential.keyHash,
    'hex'
  );

  if (
    providedHash.length !== storedHash.length ||
    !timingSafeEqual(providedHash, storedHash)
  ) {
    throw ApiError.unauthorized(
      'Invalid device credentials'
    );
  }

  const device = await Device.findOne({
    sensorId,
    enabled: true,
  }).lean();

  if (!device) {
    throw ApiError.forbidden(
      'Device unavailable or disabled'
    );
  }

  return {
    sensorId: device.sensorId,
    name: device.name,
    sensorType: device.sensorType,
  };
}

export async function revokeDeviceKey(sensorId) {
  ensureDatabaseConnection();
  validateSensorId(sensorId);

  const result = await DeviceCredential.updateOne(
    {
      sensorId,
      revokedAt: null,
    },
    {
      $set: {
        revokedAt: new Date(),
      },
    }
  );

  return {
    sensorId,
    revoked: result.modifiedCount > 0,
  };
}