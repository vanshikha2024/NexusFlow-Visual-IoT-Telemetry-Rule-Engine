import {
  issueDeviceKey,
  revokeDeviceKey,
} from '../services/deviceAuth.service.js';

import {
  DeviceCredential,
} from '../models/deviceCredential.model.js';

import { Device } from '../models/device.model.js';
import { isConnected } from '../config/db.js';
import { ApiError } from '../utils/apiError.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getDeviceCredentialStatus = asyncHandler(
  async (req, res) => {
    if (!isConnected()) {
      throw new ApiError(503, 'Database unavailable');
    }

    const { sensorId } = req.params;

    const device = await Device.findOne({
      sensorId,
    }).lean();

    if (!device) {
      throw ApiError.notFound(
        'Registered device not found'
      );
    }

    const credential = await DeviceCredential
      .findOne({ sensorId })
      .select(
        'sensorId revokedAt rotatedAt lastUsedAt createdAt'
      )
      .lean();

    res.set('Cache-Control', 'no-store');

    return ApiResponse.success(
      res,
      {
        sensorId,
        enabled: device.enabled,
        hasCredential: Boolean(credential),
        credentialActive: Boolean(
          credential && !credential.revokedAt
        ),
        canAuthenticate: Boolean(
          device.enabled &&
          credential &&
          !credential.revokedAt
        ),
        rotatedAt: credential?.rotatedAt ?? null,
        revokedAt: credential?.revokedAt ?? null,
        lastUsedAt: credential?.lastUsedAt ?? null,
      },
      'Device credential status retrieved'
    );
  }
);

export const generateDeviceCredential = asyncHandler(
  async (req, res) => {
    const result = await issueDeviceKey(
      req.params.sensorId
    );

    res.set('Cache-Control', 'no-store');

    return ApiResponse.success(
      res,
      result,
      'Device API key generated. Store it securely.',
      201
    );
  }
);

export const revokeDeviceCredential = asyncHandler(
  async (req, res) => {
    const result = await revokeDeviceKey(
      req.params.sensorId
    );

    res.set('Cache-Control', 'no-store');

    return ApiResponse.success(
      res,
      result,
      result.revoked
        ? 'Device API key revoked successfully'
        : 'No active device API key found'
    );
  }
);