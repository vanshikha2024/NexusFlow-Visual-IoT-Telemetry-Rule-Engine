import { Device } from '../models/device.model.js';
import { ApiError } from '../utils/apiError.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getDatabase, isConnected } from '../config/db.js';
import { telemetryContract } from '../config/database.contract.js';

const validateDevice = (body, isUpdate = false) => {
  const errors = [];

  if (!isUpdate || body.sensorId !== undefined) {
    if (
      typeof body.sensorId !== 'string' ||
      !body.sensorId.trim()
    ) {
      errors.push({
        field: 'sensorId',
        message: 'A valid sensor ID is required.',
      });
    }
  }

  if (!isUpdate || body.name !== undefined) {
    if (
      typeof body.name !== 'string' ||
      !body.name.trim()
    ) {
      errors.push({
        field: 'name',
        message: 'A valid device name is required.',
      });
    }
  }

  if (
    body.sensorType !== undefined &&
    typeof body.sensorType !== 'string'
  ) {
    errors.push({
      field: 'sensorType',
      message: 'Sensor type must be text.',
    });
  }

  if (
    body.location !== undefined &&
    typeof body.location !== 'string'
  ) {
    errors.push({
      field: 'location',
      message: 'Location must be text.',
    });
  }

  if (
    body.description !== undefined &&
    typeof body.description !== 'string'
  ) {
    errors.push({
      field: 'description',
      message: 'Description must be text.',
    });
  }

  if (errors.length) {
    throw new ApiError(400, 'Device validation failed.', errors);
  }
};

const checkDatabase = () => {
  if (!isConnected()) {
    throw new ApiError(503, 'Database is unavailable.');
  }
};

const getLatestTelemetry = async () => {
  const collection = getDatabase().collection(
    telemetryContract.collectionName
  );

  const timeField = telemetryContract.timeField;

  return collection.aggregate([
    {
      $match: {
        'metadata.sensorId': {
          $exists: true,
          $ne: null,
        },
      },
    },
    {
      $sort: {
        [timeField]: -1,
      },
    },
    {
      $group: {
        _id: '$metadata.sensorId',
        latest: { $first: '$$ROOT' },
      },
    },
    {
      $project: {
        _id: 0,
        sensorId: '$_id',
        timestamp: `$latest.${timeField}`,
        value: '$latest.value',
        unit: '$latest.unit',
        metadata: '$latest.metadata',
      },
    },
  ]).toArray();
};

/**
 * GET /api/devices
 * Combines registered devices and devices discovered from telemetry.
 */
export const listDevices = asyncHandler(async (req, res) => {
  checkDatabase();

  const [registeredDevices, telemetryDevices] = await Promise.all([
    Device.find().sort({ createdAt: -1 }).lean(),
    getLatestTelemetry(),
  ]);

  const registryMap = new Map(
    registeredDevices.map((device) => [
      device.sensorId,
      device,
    ])
  );

  const telemetryMap = new Map(
    telemetryDevices.map((device) => [
      device.sensorId,
      device,
    ])
  );

  const sensorIds = new Set([
    ...registryMap.keys(),
    ...telemetryMap.keys(),
  ]);

  const devices = [...sensorIds].map((sensorId) => {
    const registered = registryMap.get(sensorId);
    const telemetry = telemetryMap.get(sensorId);

    return {
      ...(registered || {}),
      sensorId,
      name: registered?.name || sensorId,
      sensorType:
        registered?.sensorType ||
        telemetry?.metadata?.sensorType ||
        telemetry?.unit ||
        'Sensor',
      location:
        registered?.location ||
        telemetry?.metadata?.location ||
        '',
      description: registered?.description || '',
      enabled: registered ? registered.enabled : true,
      registered: Boolean(registered),
      timestamp: telemetry?.timestamp || null,
      value: telemetry?.value ?? null,
      unit: telemetry?.unit || '',
    };
  });

  devices.sort((a, b) => a.name.localeCompare(b.name));

  return ApiResponse.success(
    res,
    devices,
    'Devices retrieved successfully'
  );
});

/**
 * POST /api/devices
 * Register a device.
 */
export const registerDevice = asyncHandler(async (req, res) => {
  checkDatabase();
  validateDevice(req.body);

  const {
    sensorId,
    name,
    sensorType,
    location = '',
    description = '',
  } = req.body;

  try {
    const device = await Device.create({
      sensorId: sensorId.trim(),
      name: name.trim(),
      sensorType: sensorType?.trim() || 'Sensor',
      location: location.trim(),
      description: description.trim(),
    });

    return ApiResponse.success(
      res,
      device,
      'Device registered successfully',
      201
    );
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(
        409,
        'A device with this sensor ID is already registered.'
      );
    }

    throw error;
  }
});

/**
 * PUT /api/devices/:sensorId
 * Update device details.
 */
export const updateDevice = asyncHandler(async (req, res) => {
  checkDatabase();
  validateDevice(req.body, true);

  const { sensorId } = req.params;

  if (req.body.sensorId !== undefined &&
      req.body.sensorId.trim() !== sensorId) {
    throw new ApiError(
      400,
      'Sensor ID cannot be changed. Register a separate device instead.'
    );
  }

  const allowedFields = [
    'name',
    'sensorType',
    'location',
    'description',
  ];

  const updates = {};

  for (const field of allowedFields) {
    if (req.body[field] !== undefined) {
      updates[field] = req.body[field].trim();
    }
  }

  const device = await Device.findOneAndUpdate(
    { sensorId },
    { $set: updates },
    { new: true, runValidators: true }
  );

  if (!device) {
    throw new ApiError(404, 'Registered device not found.');
  }

  return ApiResponse.success(
    res,
    device,
    'Device updated successfully'
  );
});

/**
 * PATCH /api/devices/:sensorId/status
 * Enable or disable a registered device.
 */
export const updateDeviceStatus = asyncHandler(async (req, res) => {
  checkDatabase();

  if (typeof req.body.enabled !== 'boolean') {
    throw new ApiError(400, 'The enabled field must be true or false.');
  }

  const device = await Device.findOneAndUpdate(
    { sensorId: req.params.sensorId },
    { $set: { enabled: req.body.enabled } },
    { new: true }
  );

  if (!device) {
    throw new ApiError(404, 'Registered device not found.');
  }

  return ApiResponse.success(
    res,
    device,
    `Device ${device.enabled ? 'enabled' : 'disabled'} successfully`
  );
});