import express from 'express';

import {
  createDeviceAuthMiddleware,
} from '../src/middleware/deviceAuth.middleware.js';

import {
  validateTelemetry,
  validateTelemetryBulk,
} from '../src/validators/telemetry.validator.js';

import {
  createTelemetry,
  createBulkTelemetry,
} from '../src/controllers/telemetry.controller.js';

import {
  errorHandler,
} from '../src/middleware/errorHandler.js';

import { env } from '../src/config/env.js';

export function createBenchmarkApp(verifyDevice) {
  if (typeof verifyDevice !== 'function') {
    throw new TypeError(
      'Benchmark device verifier is required'
    );
  }

  const app = express();

  const {
    requireDeviceAuth,
    requireBulkDeviceAuth,
  } = createDeviceAuthMiddleware(verifyDevice);

  app.use(
    express.json({
      limit: env.MAX_REQUEST_SIZE,
    })
  );

  app.post(
    '/api/telemetry',
    validateTelemetry,
    requireDeviceAuth,
    createTelemetry
  );

  app.post(
    '/api/telemetry/bulk',
    validateTelemetryBulk,
    requireBulkDeviceAuth,
    createBulkTelemetry
  );

  app.use(errorHandler);

  return app;
}