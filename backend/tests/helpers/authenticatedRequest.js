import request from 'supertest';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';

import { User } from '../../src/models/user.model.js';
import { Session } from '../../src/models/session.model.js';
import { authDatabase } from '../../src/services/auth.service.js';

export function setupTestAuthentication(t) {
  const originalSecret = process.env.JWT_SECRET;
  const originalOrigin = process.env.FRONTEND_URL;

  const testSecret =
    'nexusflow-isolated-api-test-secret-not-for-production';

  const origin = 'http://localhost:5173';
  const userId = '507f1f77bcf86cd799439011';
  const sessionId = randomUUID();

  process.env.JWT_SECRET = testSecret;
  process.env.FRONTEND_URL = origin;

  const token = jwt.sign({}, testSecret, {
    algorithm: 'HS256',
    subject: userId,
    jwtid: sessionId,
    issuer: 'nexusflow',
    audience: 'nexusflow-client',
    expiresIn: '1h',
  });

  const cookie = `nexusflow_token=${token}`;

  t.mock.method(authDatabase, 'isConnected', () => true);

  t.mock.method(Session, 'exists', async (query) => {
    if (
      query.sessionId === sessionId &&
      String(query.userId) === userId &&
      query.revokedAt === null
    ) {
      return { _id: userId };
    }

    return null;
  });

  t.mock.method(User, 'findById', async (id) => {
    if (String(id) !== userId) return null;

    return {
      _id: userId,
      name: 'API Test User',
      email: 'api-test@example.com',
      role: 'user',
      isActive: true,
      lastLogin: null,
      createdAt: new Date(),
    };
  });

  t.after(() => {
    if (originalSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalSecret;
    }

    if (originalOrigin === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = originalOrigin;
    }
  });

  return {
    cookie,
    origin,

    request(app) {
      const client = request(app);

      for (const method of [
        'get',
        'post',
        'put',
        'patch',
        'delete',
        'head',
        'options',
      ]) {
        const original = client[method].bind(client);

        client[method] = (...args) =>
          original(...args)
            .set('Cookie', cookie)
            .set('Origin', origin);
      }

      return client;
    },
  };
}