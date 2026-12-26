import {
  authenticateDevice,
} from '../services/deviceAuth.service.js';

import {
  normalizeTelemetry,
  telemetryContract,
  getSensorQueryKey,
} from '../config/database.contract.js';

import { ApiError } from '../utils/apiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export function getTelemetrySensorId(record) {
  const normalized = normalizeTelemetry(
    record,
    telemetryContract
  );

  const sensorId = getSensorQueryKey(telemetryContract)
    .split('.')
    .reduce(
      (value, field) => value?.[field],
      normalized
    );

  if (
    typeof sensorId !== 'string' ||
    !sensorId.trim() ||
    sensorId.length > 120
  ) {
    throw ApiError.badRequest(
      'Invalid telemetry sensor ID'
    );
  }

  const identifiers = [
    record.metadata?.sensorId,
    record.sensorId,
    record.deviceId,
    record.id,
  ];

  for (const identifier of identifiers) {
    if (identifier === undefined || identifier === null) {
      continue;
    }

    if (
      typeof identifier !== 'string' ||
      identifier.trim() !== sensorId
    ) {
      throw ApiError.badRequest(
        'Conflicting telemetry sensor IDs'
      );
    }
  }

  return sensorId;
}

function getDeviceKey(req) {
  const apiKey = req.get('X-Device-Key');

  if (!apiKey) {
    throw ApiError.unauthorized(
      'Device API key is required'
    );
  }

  return apiKey;
}

export function createDeviceAuthMiddleware(
  verifyDevice = authenticateDevice
) {
  const requireDeviceAuth = asyncHandler(
  async (req, res, next) => {
    const apiKey = getDeviceKey(req);

    const sensorId = getTelemetrySensorId(
      req.body
    );

    req.authenticatedDevice =
      await verifyDevice(
        sensorId,
        apiKey
      );

    next();
  }
);

const requireBulkDeviceAuth = asyncHandler(
  async (req, res, next) => {
    const apiKey = getDeviceKey(req);

    const records = req.validatedRecords;

    if (
      !Array.isArray(records) ||
      records.length === 0
    ) {
      throw ApiError.badRequest(
        'Validated telemetry records are required'
      );
    }

    const sensorIds = new Set(
      records.map(getTelemetrySensorId)
    );

    if (sensorIds.size !== 1) {
      throw ApiError.forbidden(
        'A bulk request must contain telemetry from one authenticated sensor'
      );
    }

    const sensorId = [...sensorIds][0];

    req.authenticatedDevice =
      await verifyDevice(
        sensorId,
        apiKey
      );

    next();
  }
);
  return {
    requireDeviceAuth,
    requireBulkDeviceAuth,
  };
}

export const {
  requireDeviceAuth,
  requireBulkDeviceAuth,
} = createDeviceAuthMiddleware();