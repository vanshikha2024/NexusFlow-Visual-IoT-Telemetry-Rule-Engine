import { createHash } from 'node:crypto';

import { Device } from '../../src/models/device.model.js';
import {
  DeviceCredential,
} from '../../src/models/deviceCredential.model.js';

import {
  deviceAuthDatabase,
} from '../../src/services/deviceAuth.service.js';

function hash(value) {
  return createHash('sha256')
    .update(value)
    .digest('hex');
}

export function testDeviceKey(sensorId) {
  return `nf_device_${hash(`test-only-${sensorId}`)}`;
}

export function setupTestDeviceAuthentication(t) {
  t.mock.method(
    deviceAuthDatabase,
    'isConnected',
    () => true
  );

  t.mock.method(
    DeviceCredential,
    'findOne',
    (query) => ({
      select: () => ({
        lean: async () => {
          if (query.sensorId === 'revoked-test-device') {
            return null;
          }

          return {
            sensorId: query.sensorId,
            keyHash: hash(testDeviceKey(query.sensorId)),
            revokedAt: null,
          };
        },
      }),
    })
  );

  t.mock.method(
    Device,
    'findOne',
    (query) => ({
      lean: async () => {
        if (query.sensorId === 'disabled-test-device') {
          return null;
        }

        return {
          sensorId: query.sensorId,
          name: query.sensorId,
          sensorType: 'temperature',
          enabled: true,
        };
      },
    })
  );
}