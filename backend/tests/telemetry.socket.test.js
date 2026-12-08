
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';

import {
  attachWebSocketGateway,
  closeWebSocketGateway,
} from '../src/websocket/index.js';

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

test('Native WebSocket connects clients and broadcasts single and bulk telemetry', async () => {
  const httpServer = createServer();
  let client;

  try {
    const gateway = attachWebSocketGateway(httpServer);

    await new Promise((resolve) => {
      httpServer.listen(0, '127.0.0.1', resolve);
    });

    const address = httpServer.address();

   client = new WebSocket(
      `ws://127.0.0.1:${address.port}/ws`
    );

    // Register the listener before the connection opens.
    const connectedFrames = waitForFrames(
      client,
      1,
      (frame) => frame.type === 'connected'
    );

    await once(client, 'open');

    const [connectionFrame] = await connectedFrames;

    assert.ok(connectionFrame);
    assert.equal(gateway.getStats().connectedClients, 1);

    // Test a single telemetry record.
    const singleRecord = {
      sensorId: 'socket-test-single',
      value: 25,
      timestamp: new Date().toISOString(),
    };

    const singleBroadcast = waitForFrames(
      client,
      1,
      (frame) => frame.type === 'telemetry'
    );

    const singleAck = waitForFrames(
      client,
      1,
      (frame) => frame.type === 'telemetry_ack'
    );

    client.send(JSON.stringify({
      type: 'telemetry',
      payload: singleRecord,
    }));

    const [[receivedSingle], [singleAckFrame]] = await Promise.all([
      singleBroadcast,
      singleAck,
    ]);

    assert.equal(receivedSingle.payload.sensorId, singleRecord.sensorId);
    assert.equal(receivedSingle.payload.value, singleRecord.value);
    assert.equal(singleAckFrame.type, 'telemetry_ack');

    // Test multiple telemetry records.
    const bulkRecords = [
      {
        sensorId: 'socket-test-bulk-1',
        value: 30,
        timestamp: new Date().toISOString(),
      },
      {
        sensorId: 'socket-test-bulk-2',
        value: 31,
        timestamp: new Date().toISOString(),
      },
    ];

    const bulkBroadcasts = waitForFrames(
      client,
      bulkRecords.length,
      (frame) => frame.type === 'telemetry' &&
        bulkRecords.some(
          (record) => record.sensorId === frame.payload?.sensorId
        )
    );

    const bulkAcks = waitForFrames(
      client,
      bulkRecords.length,
      (frame) => frame.type === 'telemetry_ack'
    );

    for (const record of bulkRecords) {
      client.send(JSON.stringify({
        type: 'telemetry',
        payload: record,
      }));
    }

    const [receivedBulk] = await Promise.all([
      bulkBroadcasts,
      bulkAcks,
    ]);

    assert.deepEqual(
      receivedBulk.map((frame) => frame.payload.sensorId).sort(),
      bulkRecords.map((record) => record.sensorId).sort()
    );

    const stats = gateway.getStats();

    assert.equal(stats.accepted, 3);
    assert.equal(stats.rejected, 0);
  } finally {
    if (client && client.readyState === WebSocket.OPEN) {
      client.close();
      await once(client, 'close');
    }

    await closeWebSocketGateway();

    if (httpServer.listening) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
  }
});
