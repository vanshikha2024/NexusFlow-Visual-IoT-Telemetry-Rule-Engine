import {
  verifyToken,
  validateSession,
  getAuthenticatedUser,
} from '../services/auth.service.js';

import {
  authenticateDevice,
} from '../services/deviceAuth.service.js';

import {
  getAllowedOrigins,
} from '../middleware/origin.middleware.js';

import { ApiError } from '../utils/apiError.js';

function getSessionCookie(request) {
  const cookies = request.headers.cookie || '';

  for (const entry of cookies.split(';')) {
    const separator = entry.indexOf('=');

    if (separator === -1) continue;

    const name = entry.slice(0, separator).trim();

    if (name === 'nexusflow_token') {
      try {
        return decodeURIComponent(
          entry.slice(separator + 1).trim()
        );
      } catch {
        throw ApiError.unauthorized('Invalid session cookie');
      }
    }
  }

  return null;
}

export async function authenticateWebSocket(request) {
  const origin = request.headers.origin;

  if (origin && !getAllowedOrigins().includes(origin)) {
    throw ApiError.forbidden('Untrusted WebSocket origin');
  }

  const apiKey = request.headers['x-device-key'];
  const sensorId = request.headers['x-sensor-id'];

  // Hardware and server-side telemetry producers.
  if (apiKey !== undefined || sensorId !== undefined) {
    if (
      origin ||
      typeof apiKey !== 'string' ||
      typeof sensorId !== 'string'
    ) {
      throw ApiError.unauthorized(
        'Invalid device connection credentials'
      );
    }

    const device = await authenticateDevice(
      sensorId,
      apiKey
    );

    return {
      type: 'device',
      sensorId: device.sensorId,
      apiKey,
    };
  }

  // Authenticated browser subscribers.
  if (!origin || !getAllowedOrigins().includes(origin)) {
    throw ApiError.forbidden('Trusted origin required');
  }

  const token = getSessionCookie(request);

  if (!token) {
    throw ApiError.unauthorized('Authentication required');
  }

  const decoded = verifyToken(token);

  if (!decoded.jti) {
    throw ApiError.unauthorized('Invalid session');
  }

  await validateSession(decoded.jti, decoded.sub);
  await getAuthenticatedUser(decoded.sub);

  return {
    type: 'subscriber',
    userId: decoded.sub,
    sessionId: decoded.jti,
    token,
  };
}

export async function revalidateWebSocket(auth) {
  if (auth?.type === 'device') {
    await authenticateDevice(
      auth.sensorId,
      auth.apiKey
    );

    return;
  }

  if (auth?.type === 'subscriber') {
    const decoded = verifyToken(auth.token);

    await validateSession(
      decoded.jti,
      decoded.sub
    );

    await getAuthenticatedUser(decoded.sub);

    return;
  }

  throw ApiError.unauthorized('Authentication required');
}