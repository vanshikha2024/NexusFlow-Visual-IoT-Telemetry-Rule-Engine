import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { authDatabase } from '../src/services/auth.service.js';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';

import app from '../src/app.js';
import { User } from '../src/models/user.model.js';
import { Session } from '../src/models/session.model.js';

const trustedOrigin = 'http://localhost:5173';

const userId = '507f1f77bcf86cd799439011';

const testSecret =
  'nexusflow-isolated-session-test-secret-not-for-production';

function createToken(sessionId, expiresIn = '8h') {
  return jwt.sign({}, testSecret, {
    algorithm: 'HS256',
    subject: userId,
    jwtid: sessionId,
    issuer: 'nexusflow',
    audience: 'nexusflow-client',
    expiresIn,
  });
}

function setup(t, options = {}) {
  const originalSecret = process.env.JWT_SECRET;

  process.env.JWT_SECRET = testSecret;

  t.after(() => {
    if (originalSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalSecret;
    }
  });

  const sessionId = randomUUID();

  const session = {
    sessionId,
    userId,
    revokedAt: options.revoked ? new Date() : null,
    expiresAt: new Date(
      Date.now() + (options.expired ? -1000 : 3600000)
    ),
  };

  t.mock.method(authDatabase, 'isConnected', () => true);

  t.mock.method(Session, 'exists', async (query) => {
    const valid =
      query.sessionId === session.sessionId &&
      String(query.userId) === session.userId &&
      session.revokedAt === null &&
      session.expiresAt > query.expiresAt.$gt;

    return valid ? { _id: userId } : null;
  });

  t.mock.method(User, 'findById', async () => ({
    _id: userId,
    name: 'Session Test User',
    email: 'session-test@example.com',
    role: options.role || 'user',
    isActive: options.isActive !== false,
    lastLogin: null,
    createdAt: new Date(),
  }));

  t.mock.method(Session, 'updateOne', async (filter, update) => {
    if (
      filter.sessionId === session.sessionId &&
      session.revokedAt === null
    ) {
      session.revokedAt = update.$set.revokedAt;

      return { matchedCount: 1, modifiedCount: 1 };
    }

    return { matchedCount: 0, modifiedCount: 0 };
  });

  return {
    session,
    cookie: `nexusflow_token=${createToken(sessionId)}`,
  };
}

describe('JWT Session Security API', () => {
  it('accepts a valid active session', async (t) => {
    const { cookie } = setup(t);

    const response = await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookie)
      .expect(200);

    assert.equal(response.body.data.id, userId);
  });

  it('rejects a revoked session', async (t) => {
    const { cookie } = setup(t, { revoked: true });

    await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookie)
      .expect(401);
  });

  it('rejects an expired database session', async (t) => {
    const { cookie } = setup(t, { expired: true });

    await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookie)
      .expect(401);
  });

  it('rejects an inactive user with a valid session', async (t) => {
    const { cookie } = setup(t, { isActive: false });

    await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookie)
      .expect(401);
  });

  it('revokes a session on logout and rejects JWT replay', async (t) => {
    const { cookie, session } = setup(t);

    await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookie)
      .expect(200);

    await request(app)
      .post('/api/auth/logout')
      .set('Origin', trustedOrigin)
      .set('Cookie', cookie)
      .expect(200);

    assert.ok(session.revokedAt instanceof Date);

    // Attempt to reuse the original JWT after logout.
    await request(app)
      .get('/api/auth/me')
      .set('Cookie', cookie)
      .expect(401);
  });

  it('rejects regular users from administrator endpoints', async (t) => {
    const { cookie } = setup(t);

    await request(app)
      .get('/api/auth/users')
      .set('Cookie', cookie)
      .expect(403);
  });

  it('rejects JWTs with an expired signature lifetime', async (t) => {
    const { session } = setup(t);

    const expiredToken = createToken(
      session.sessionId,
      -1
    );

    await request(app)
      .get('/api/auth/me')
      .set('Cookie', `nexusflow_token=${expiredToken}`)
      .expect(401);
  });
});
