import { Router } from 'express';

import {
  listDevices,
  registerDevice,
  updateDevice,
  updateDeviceStatus,
} from '../controllers/device.controller.js';

import {
  getDeviceCredentialStatus,
  generateDeviceCredential,
  revokeDeviceCredential,
} from '../controllers/deviceAuth.controller.js';

import {
  requireAdmin,
} from '../middleware/auth.middleware.js';

const router = Router();

// Existing device management routes
router.get('/', listDevices);
router.post('/', registerDevice);
router.put('/:sensorId', updateDevice);
router.patch('/:sensorId/status', updateDeviceStatus);

// Administrator-only credential management
router.get(
  '/:sensorId/credentials',
  requireAdmin,
  getDeviceCredentialStatus
);

router.post(
  '/:sensorId/credentials',
  requireAdmin,
  generateDeviceCredential
);

router.delete(
  '/:sensorId/credentials',
  requireAdmin,
  revokeDeviceCredential
);

export default router;