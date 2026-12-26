import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

import app from '../src/app.js';

const trustedOrigin = 'http://localhost:5173';

describe('Authentication API', () => {
  it('rejects profile requests without authentication', async () => {
    const response = await request(app)
      .get('/api/auth/me');

    assert.equal(response.status, 401);
    assert.equal(response.body.success, false);
  });

  it('rejects an invalid JWT cookie', async () => {
    const response = await request(app)
      .get('/api/auth/me')
      .set('Cookie', 'nexusflow_token=invalid-token');

    assert.equal(response.status, 401);
    assert.equal(response.body.success, false);
  });

  it('rejects login from an untrusted origin', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://untrusted.example')
      .send({});

    assert.equal(response.status, 403);
  });

  it('rejects registration from an untrusted origin', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .set('Origin', 'https://untrusted.example')
      .send({});

    assert.equal(response.status, 403);
  });

  it('rejects logout from an untrusted origin', async () => {
    const response = await request(app)
      .post('/api/auth/logout')
      .set('Origin', 'https://untrusted.example');

    assert.equal(response.status, 403);
  });

  it('rejects login without an origin header', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .send({});

    assert.equal(response.status, 403);
  });

  it('clears the authentication cookie on logout', async () => {
    const response = await request(app)
      .post('/api/auth/logout')
      .set('Origin', trustedOrigin);

    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);

    const cookies = response.headers['set-cookie'] || [];

    assert.ok(
      cookies.some(cookie =>
        cookie.startsWith('nexusflow_token=;')
      )
    );
  });

  it('rejects profile access after logout', async () => {
    const agent = request.agent(app);

    await agent
      .post('/api/auth/logout')
      .set('Origin', trustedOrigin)
      .expect(200);

    await agent
      .get('/api/auth/me')
      .expect(401);
  });

  it('includes security headers', async () => {
    const response = await request(app)
      .get('/api/auth/me');

    assert.equal(
      response.headers['x-content-type-options'],
      'nosniff'
    );

    assert.ok(response.headers['x-frame-options']);
  });
});
describe('Administrator User Management API', () => {
  const testUserId = '507f1f77bcf86cd799439011';

  it('rejects unauthenticated user list requests', async () => {
    await request(app)
      .get('/api/auth/users')
      .expect(401);
  });

  it('rejects invalid JWT on user list requests', async () => {
    await request(app)
      .get('/api/auth/users')
      .set('Cookie', 'nexusflow_token=invalid-token')
      .expect(401);
  });

  it('rejects unauthenticated account updates', async () => {
    await request(app)
      .patch(`/api/auth/users/${testUserId}/status`)
      .set('Origin', trustedOrigin)
      .send({ isActive: true })
      .expect(401);
  });

  it('rejects account updates from untrusted origins', async () => {
    await request(app)
      .patch(`/api/auth/users/${testUserId}/status`)
      .set('Origin', 'https://untrusted.example')
      .send({ isActive: true })
      .expect(403);
  });

  it('rejects account updates without an origin', async () => {
    await request(app)
      .patch(`/api/auth/users/${testUserId}/status`)
      .send({ isActive: true })
      .expect(403);
  });
});