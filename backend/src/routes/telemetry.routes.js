import { Router } from 'express';

import {
  createTelemetry,
  createBulkTelemetry,
  getTelemetryBySensor,
  getLatestTelemetry,
  getTelemetryMetrics,
  getTelemetryDevices,
} from '../controllers/telemetry.controller.js';

import {
  validateTelemetry,
  validateTelemetryBulk,
} from '../validators/telemetry.validator.js';

import {
  requireDeviceAuth,
  requireBulkDeviceAuth,
} from '../middleware/deviceAuth.middleware.js';

const router = Router();

router.post(
  '/',
  validateTelemetry,
  requireDeviceAuth,
  createTelemetry
);

router.post(
  '/bulk',
  validateTelemetryBulk,
  requireBulkDeviceAuth,
  createBulkTelemetry
);

router.get('/metrics', getTelemetryMetrics);

router.get('/devices', getTelemetryDevices);

router.get('/:sensorId', getTelemetryBySensor);

router.get('/:sensorId/latest', getLatestTelemetry);

export default router;