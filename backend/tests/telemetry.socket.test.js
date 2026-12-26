import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { telemetryRepository } from '../src/repositories/telemetry.repository.js';

import {
  attachWebSocketGateway,
  closeWebSocketGateway,
} from '../src/websocket/index.js';
import {
  setupTestAuthentication,
} from './helpers/authenticatedRequest.js';
import {
  DeviceCredential,
} from '../src/models/deviceCredential.model.js';

import {
  setupTestDeviceAuthentication,
  testDeviceKey,
} from './helpers/authenticatedDevice.js';

function waitForFrames(client, expectedCount, predicate) {
  return new Promise((resolve, reject) => {
    const frames = [];

    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for WebSocket frames'));
    }, 5000);

    const onMessage = (raw) => {
      try {
        const frame = JSON.parse(raw.toString());

        if (predicate(frame)) {
          frames.push(frame);

          if (frames.length === expectedCount) {
            cleanup();
            resolve(frames);
          }
        }
      } catch (error) {
        cleanup();
        reject(error);
      }
    };

    const cleanup = () => {
      clearTimeout(timeout);
      client.off('message', onMessage);
    };

    client.on('message', onMessage);
  });
}

test(
  'Authenticated WebSocket ingestion and subscriber broadcasts',
  async (t) => {
    const auth = setupTestAuthentication(t);
    setupTestDeviceAuthentication(t);

    const httpServer = createServer();
    const persistedRecords = [];

    let subscriber;
    let device;

    const sensorId = 'socket-test-single';

    telemetryRepository.setCollection({
      insertOne: async (doc) => {
        persistedRecords.push(doc);

        return {
          acknowledged: true,
          insertedId: `socket-test-${persistedRecords.length}`,
        };
      },
    });

    try {
      const gateway = attachWebSocketGateway(httpServer);

      await new Promise((resolve) => {
        httpServer.listen(0, '127.0.0.1', resolve);
      });

      const address = httpServer.address();
      const url = `ws://127.0.0.1:${address.port}/ws`;

      // Authenticated browser subscriber.
      subscriber = new WebSocket(url, {
        headers: {
          Cookie: auth.cookie,
          Origin: auth.origin,
        },
      });

      await once(subscriber, 'open');

      // Authenticated hardware producer.
      device = new WebSocket(url, {
        headers: {
          'X-Device-Key': testDeviceKey(sensorId),
          'X-Sensor-Id': sensorId,
        },
      });

      await once(device, 'open');

      assert.equal(
        gateway.getStats().connectedClients,
        2
      );

      const deviceBroadcasts = [];

      device.on('message', (raw) => {
        const frame = JSON.parse(raw.toString());

        if (
          frame.type === 'telemetry' ||
          frame.type === 'workflow_activity'
        ) {
          deviceBroadcasts.push(frame);
        }
      });

      // Reject telemetry submitted by a browser.
      const browserError = waitForFrames(
        subscriber,
        1,
        (frame) => frame.code === 'FORBIDDEN'
      );

      subscriber.send(JSON.stringify({
        type: 'telemetry',
        payload: {
          sensorId,
          value: 99,
        },
      }));

      await browserError;

      assert.equal(persistedRecords.length, 0);

      // Reject sensor impersonation.
      const mismatchError = waitForFrames(
        device,
        1,
        (frame) => frame.code === 'SENSOR_MISMATCH'
      );

      device.send(JSON.stringify({
        type: 'telemetry',
        payload: {
          sensorId: 'another-sensor',
          value: 99,
        },
      }));

      await mismatchError;

      assert.equal(persistedRecords.length, 0);

      // Accept authenticated telemetry.
      const broadcasts = waitForFrames(
        subscriber,
        3,
        (frame) =>
          frame.type === 'telemetry' &&
          frame.payload?.sensorId === sensorId
      );

      const acknowledgements = waitForFrames(
        device,
        3,
        (frame) => frame.type === 'telemetry_ack'
      );

      for (const value of [25, 30, 31]) {
        device.send(JSON.stringify({
          type: 'telemetry',
          payload: {
            sensorId,
            value,
            timestamp: new Date().toISOString(),
          },
        }));
      }

      const [received, acks] = await Promise.all([
        broadcasts,
        acknowledgements,
      ]);

      assert.deepEqual(
        received.map((frame) => frame.payload.value)
          .sort((a, b) => a - b),
        [25, 30, 31]
      );

      assert.equal(acks.length, 3);
      assert.equal(persistedRecords.length, 3);
      assert.equal(deviceBroadcasts.length, 0);

      const stats = gateway.getStats();

      assert.equal(stats.accepted, 3);
      assert.equal(stats.rejected, 2);

    } finally {
      for (const socket of [subscriber, device]) {
        if (
          socket &&
          socket.readyState !== WebSocket.CLOSED
        ) {
          const closed = new Promise((resolve) => {
            socket.once('close', resolve);
          });

          socket.on('error', () => {});
          socket.terminate();

          await closed;
        }
      }

      try {
        await closeWebSocketGateway();

        if (httpServer.listening) {
          await new Promise((resolve) => {
            httpServer.close(resolve);
          });
        }
      } finally {
        telemetryRepository.resetCollection();
      }
    }
  }
);test(
  'Authenticated WebSocket ingestion and subscriber broadcasts',
  async (t) => {
    const auth = setupTestAuthentication(t);
    setupTestDeviceAuthentication(t);

    const httpServer = createServer();
    const persistedRecords = [];

    let subscriber;
    let device;

    const sensorId = 'socket-test-single';

    telemetryRepository.setCollection({
      insertOne: async (doc) => {
        persistedRecords.push(doc);

        return {
          acknowledged: true,
          insertedId: `socket-test-${persistedRecords.length}`,
        };
      },
    });

    try {
      const gateway = attachWebSocketGateway(httpServer);

      await new Promise((resolve) => {
        httpServer.listen(0, '127.0.0.1', resolve);
      });

      const address = httpServer.address();
      const url = `ws://127.0.0.1:${address.port}/ws`;

      // Authenticated browser subscriber.
      subscriber = new WebSocket(url, {
        headers: {
          Cookie: auth.cookie,
          Origin: auth.origin,
        },
      });

      await once(subscriber, 'open');

      // Authenticated hardware producer.
      device = new WebSocket(url, {
        headers: {
          'X-Device-Key': testDeviceKey(sensorId),
          'X-Sensor-Id': sensorId,
        },
      });

      await once(device, 'open');

      assert.equal(
        gateway.getStats().connectedClients,
        2
      );

      const deviceBroadcasts = [];

      device.on('message', (raw) => {
        const frame = JSON.parse(raw.toString());

        if (
          frame.type === 'telemetry' ||
          frame.type === 'workflow_activity'
        ) {
          deviceBroadcasts.push(frame);
        }
      });

      // Reject telemetry submitted by a browser.
      const browserError = waitForFrames(
        subscriber,
        1,
        (frame) => frame.code === 'FORBIDDEN'
      );

      subscriber.send(JSON.stringify({
        type: 'telemetry',
        payload: {
          sensorId,
          value: 99,
        },
      }));

      await browserError;

      assert.equal(persistedRecords.length, 0);

      // Reject sensor impersonation.
      const mismatchError = waitForFrames(
        device,
        1,
        (frame) => frame.code === 'SENSOR_MISMATCH'
      );

      device.send(JSON.stringify({
        type: 'telemetry',
        payload: {
          sensorId: 'another-sensor',
          value: 99,
        },
      }));

      await mismatchError;

      assert.equal(persistedRecords.length, 0);

      // Accept authenticated telemetry.
      const broadcasts = waitForFrames(
        subscriber,
        3,
        (frame) =>
          frame.type === 'telemetry' &&
          frame.payload?.sensorId === sensorId
      );

      const acknowledgements = waitForFrames(
        device,
        3,
        (frame) => frame.type === 'telemetry_ack'
      );

      for (const value of [25, 30, 31]) {
        device.send(JSON.stringify({
          type: 'telemetry',
          payload: {
            sensorId,
            value,
            timestamp: new Date().toISOString(),
          },
        }));
      }

      const [received, acks] = await Promise.all([
        broadcasts,
        acknowledgements,
      ]);

      assert.deepEqual(
        received.map((frame) => frame.payload.value)
          .sort((a, b) => a - b),
        [25, 30, 31]
      );

      assert.equal(acks.length, 3);
      assert.equal(persistedRecords.length, 3);
      assert.equal(deviceBroadcasts.length, 0);

      const stats = gateway.getStats();

      assert.equal(stats.accepted, 3);
      assert.equal(stats.rejected, 2);

    } finally {
      for (const socket of [subscriber, device]) {
        if (
          socket &&
          socket.readyState !== WebSocket.CLOSED
        ) {
          const closed = new Promise((resolve) => {
            socket.once('close', resolve);
          });

          socket.on('error', () => {});
          socket.terminate();

          await closed;
        }
      }

      try {
        await closeWebSocketGateway();

        if (httpServer.listening) {
          await new Promise((resolve) => {
            httpServer.close(resolve);
          });
        }
      } finally {
        telemetryRepository.resetCollection();
      }
    }
  }
);
test('WebSocket rejects unauthorized connections', async (t) => {
  const auth = setupTestAuthentication(t);
  setupTestDeviceAuthentication(t);

  const httpServer = createServer();

  try {
    const gateway = attachWebSocketGateway(httpServer);

    await new Promise((resolve) => {
      httpServer.listen(0, '127.0.0.1', resolve);
    });

    const { port } = httpServer.address();
    const url = `ws://127.0.0.1:${port}/ws`;

    const cases = [
      {
        name: 'Anonymous connection',
        headers: {},
        expected: 403,
      },
      {
        name: 'Missing browser session',
        headers: {
          Origin: auth.origin,
        },
        expected: 401,
      },
      {
        name: 'Untrusted browser origin',
        headers: {
          Cookie: auth.cookie,
          Origin: 'https://untrusted.example',
        },
        expected: 403,
      },
      {
        name: 'Invalid device key',
        headers: {
          'X-Sensor-Id': 'socket-test-single',
          'X-Device-Key': 'invalid-key',
        },
        expected: 401,
      },
      {
        name: 'Wrong sensor key',
        headers: {
          'X-Sensor-Id': 'socket-test-single',
          'X-Device-Key': testDeviceKey('another-sensor'),
        },
        expected: 401,
      },
      {
        name: 'Revoked device credentials',
        headers: {
          'X-Sensor-Id': 'revoked-test-device',
          'X-Device-Key': testDeviceKey('revoked-test-device'),
        },
        expected: 401,
      },
      {
        name: 'Disabled device',
        headers: {
          'X-Sensor-Id': 'disabled-test-device',
          'X-Device-Key': testDeviceKey('disabled-test-device'),
        },
        expected: 403,
      },
    ];

    for (const testCase of cases) {
      await t.test(testCase.name, async () => {
        const socket = new WebSocket(url, {
          headers: testCase.headers,
          handshakeTimeout: 3000,
        });

        const closed = new Promise((resolve) => {
          socket.once('close', resolve);
        });

        const error = await new Promise((resolve, reject) => {
          socket.once('error', resolve);

          socket.once('open', () => {
            socket.terminate();
            reject(new Error('Unauthorized connection accepted'));
          });
        });

        await closed;

        assert.match(
          error.message,
          new RegExp(
            `Unexpected server response: ${testCase.expected}`
          )
        );

        assert.equal(
          gateway.getStats().connectedClients,
          0
        );
      });
    }
  } finally {
    await closeWebSocketGateway();

    if (httpServer.listening) {
      await new Promise((resolve) => {
        httpServer.close(resolve);
      });
    }
  }
});
test('WebSocket rejects telemetry after device credential revocation', async (t) => {
  setupTestDeviceAuthentication(t);

  const httpServer = createServer();
  const sensorId = 'socket-revocation-test';

  let device;
  let revoked = false;
  let persistedCount = 0;

  const originalFindOne = DeviceCredential.findOne;

  t.mock.method(DeviceCredential, 'findOne', (query) => {
    if (revoked && query.sensorId === sensorId) {
      return {
        select: () => ({
          lean: async () => null,
        }),
      };
    }

    return originalFindOne.call(DeviceCredential, query);
  });

  telemetryRepository.setCollection({
    insertOne: async () => {
      persistedCount++;

      return {
        acknowledged: true,
        insertedId: `revocation-test-${persistedCount}`,
      };
    },
  });

  try {
    attachWebSocketGateway(httpServer);

    await new Promise((resolve) => {
      httpServer.listen(0, '127.0.0.1', resolve);
    });

    const { port } = httpServer.address();

    device = new WebSocket(
      `ws://127.0.0.1:${port}/ws`,
      {
        headers: {
          'X-Sensor-Id': sensorId,
          'X-Device-Key': testDeviceKey(sensorId),
        },
      }
    );

    await once(device, 'open');

    const ack = waitForFrames(
      device,
      1,
      (frame) => frame.type === 'telemetry_ack'
    );

    device.send(JSON.stringify({
      type: 'telemetry',
      payload: {
        sensorId,
        value: 40,
      },
    }));

    await ack;

    assert.equal(persistedCount, 1);

    // Simulate revocation while the socket is connected.
    revoked = true;

    const closed = once(device, 'close');

    device.send(JSON.stringify({
      type: 'telemetry',
      payload: {
        sensorId,
        value: 95,
      },
    }));

    const [closeCode] = await closed;

    assert.equal(closeCode, 1008);
    assert.equal(persistedCount, 1);

  } finally {
    if (device && device.readyState !== WebSocket.CLOSED) {
      const closed = new Promise((resolve) => {
        device.once('close', resolve);
      });

      device.on('error', () => {});
      device.terminate();

      await closed;
    }

    try {
      await closeWebSocketGateway();

      if (httpServer.listening) {
        await new Promise((resolve) => {
          httpServer.close(resolve);
        });
      }
    } finally {
      telemetryRepository.resetCollection();
    }
  }
});