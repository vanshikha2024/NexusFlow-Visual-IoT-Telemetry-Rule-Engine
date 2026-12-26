import { Router } from 'express';
import healthRoutes from './health.routes.js';
import telemetryRoutes from './telemetry.routes.js';
import { ApiResponse } from '../utils/apiResponse.js';
import workflowRoutes from './workflow.routes.js';
import executionHistoryRoutes from './executionHistory.routes.js';
import deviceRoutes from './device.routes.js';
import authRoutes from './auth.routes.js';
import {
  requireAuth,
} from '../middleware/auth.middleware.js';

import {
  protectMutationOrigin,
} from '../middleware/origin.middleware.js';

const router = Router();
function protectTelemetryAccess(req, res, next) {
  // Temporarily preserve existing IoT ingestion.
  const isIngestion =
    req.method === 'POST' &&
    (req.path === '/' || req.path === '/bulk');

  if (isIngestion) {
    return next();
  }

  return requireAuth(req, res, next);
}

// Public health check
router.use('/health', healthRoutes);

// Authentication and administrator routes
router.use('/auth', authRoutes);

// Protect telemetry queries while preserving ingestion
router.use(
  '/telemetry',
  protectTelemetryAccess,
  telemetryRoutes
);

// Protected device management
router.use(
  '/devices',
  requireAuth,
  protectMutationOrigin,
  deviceRoutes
);

// Protected workflow management
router.use(
  '/workflows',
  requireAuth,
  protectMutationOrigin,
  workflowRoutes
);

// Protected execution history and alerts
router.use(
  '/execution-history',
  requireAuth,
  protectMutationOrigin,
  executionHistoryRoutes
);

// Root API endpoint: /api
router.get('/', (req, res) => {
  ApiResponse.success(
    res,
    {
      name: 'NexusFlow API',
      version: '0.1.0',
      docs: '/api/docs',
      health: '/api/health',
      endpoints: {
        health: 'GET /api/health',
        ingestTelemetry: 'POST /api/telemetry',
        ingestTelemetryBulk: 'POST /api/telemetry/bulk',
        getTelemetryBySensor: 'GET /api/telemetry/:sensorId',
        getLatestTelemetry: 'GET /api/telemetry/:sensorId/latest',
        createWorkflow: 'POST /api/workflows',
        getWorkflows: 'GET /api/workflows',
        getWorkflow: 'GET /api/workflows/:id',
        updateWorkflow: 'PUT /api/workflows/:id',
        deleteWorkflow: 'DELETE /api/workflows/:id',
        getWorkflowById: 'GET /api/workflows/:id',
        listWorkflows: 'GET /api/workflows',
        listDevices: 'GET /api/devices',
        registerDevice: 'POST /api/devices',
        updateDevice: 'PUT /api/devices/:sensorId',
        updateDeviceStatus: 'PATCH /api/devices/:sensorId/status',
      },
    },
    'Welcome to NexusFlow API'
  );
});

export default router;
