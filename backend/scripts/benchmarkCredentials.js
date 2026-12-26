import {
  randomBytes,
  createHash,
  timingSafeEqual,
} from 'node:crypto';

import { ApiError } from '../src/utils/apiError.js';

export function createBenchmarkCredentials() {
  const credentials = new Map();

  function hashKey(apiKey) {
    return createHash('sha256')
      .update(apiKey, 'utf8')
      .digest();
  }

  function issueKey(sensorId) {
    const apiKey =
      `nf_device_${randomBytes(32).toString('hex')}`;

    credentials.set(sensorId, hashKey(apiKey));

    return apiKey;
  }

  async function verifyDevice(sensorId, apiKey) {
    const storedHash = credentials.get(sensorId);

    if (
      !storedHash ||
      typeof apiKey !== 'string' ||
      !/^nf_device_[a-f0-9]{64}$/.test(apiKey)
    ) {
      throw ApiError.unauthorized(
        'Invalid device credentials'
      );
    }

    const providedHash = hashKey(apiKey);

    if (!timingSafeEqual(storedHash, providedHash)) {
      throw ApiError.unauthorized(
        'Invalid device credentials'
      );
    }

    return {
      sensorId,
      name: sensorId,
      sensorType: 'temperature',
    };
  }

  function clear() {
    credentials.clear();
  }

  return {
    issueKey,
    verifyDevice,
    clear,
  };
}