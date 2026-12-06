import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import app from '../src/app.js';
import { TelemetryStreamService } from '../src/services/telemetryStream.service.js';
import {
  TelemetryWebSocketGateway,
  attachWebSocketGateway,
  closeWebSocketGateway,
  safeSendJson,
  parseWebSocketFrame,
} from '../src/websocket/index.js';
import { telemetryRepository } from '../src/repositories/telemetry.repository.js';

/**
 * Helper to connect a WebSocket client and wait for the initial 'connected' frame.
 */
const connectWsClient = (url) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    const waiters = [];

    const dispatchOrQueue = (msg) => {
      if (waiters.length > 0) {
        const nextWaiter = waiters.shift();
        nextWaiter(msg);
      } else {
        messages.push(msg);
      }
    };

    ws.on('message', (data) => {
      try {
        dispatchOrQueue(JSON.parse(data.toString('utf8')));
      } catch (err) {
        dispatchOrQueue({ raw: data.toString('utf8'), parseError: err });
      }
    });

    const nextMessage = (timeoutMs = 2000) => {
      if (messages.length > 0) {
        return Promise.resolve(messages.shift());
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(onMsg);
          if (idx !== -1) waiters.splice(idx, 1);
          rej(new Error(`Timed out waiting for WebSocket message after ${timeoutMs}ms`));
        }, timeoutMs);

        const onMsg = (msg) => {
          clearTimeout(timer);
          res(msg);
        };
        waiters.push(onMsg);
      });
    };

    ws.once('open', async () => {
      try {
        const greeting = await nextMessage();
        resolve({ ws, greeting, nextMessage });
      } catch (err) {
        reject(err);
      }
    });

    ws.once('error', reject);
  });

const closeWsClient = (ws) =>
  new Promise((resolve) => {
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      return resolve();
    }
    ws.once('close', () => resolve());
    ws.close();
  });

describe('Week 3 Day 2: WebSocket Telemetry Integration', () => {
  // --------------------------------------------------------------------------
  // 1. TelemetryStreamService Unit Tests
  // --------------------------------------------------------------------------
  describe('TelemetryStreamService (Validation, Normalization & Routing)', () => {
    let streamService;

    beforeEach(() => {
      streamService = new TelemetryStreamService();
    });

    it('validates and normalizes valid telemetry into Day 1 TelemetryEvent format', () => {
      const result = streamService.validateAndNormalize({
        sensorId: '  turbine-temp-01  ',
        value: 85.5,
        unit: '°C',
        sensorType: 'temperatureSensor',
        location: 'Sector 4',
        timestamp: '2026-12-06T09:00:00.000Z',
        metadata: { boilerId: 'B-402' },
      });

      assert.equal(result.isValid, true);
      assert.equal(result.errors.length, 0);
      assert.deepEqual(result.event, {
        sensorId: 'turbine-temp-01',
        value: 85.5,
        unit: '°C',
        sensorType: 'temperatureSensor',
        timestamp: '2026-12-06T09:00:00.000Z',
        location: 'Sector 4',
        metadata: { boilerId: 'B-402' },
      });
    });

    it('rejects missing sensorId, invalid values, and invalid timestamps', () => {
      const noSensor = streamService.validateAndNormalize({ value: 50 });
      assert.equal(noSensor.isValid, false);
      assert.ok(noSensor.errors.some((e) => e.field.includes('sensorId')));

      const badValue = streamService.validateAndNormalize({ sensorId: 's1', value: 'hot' });
      assert.equal(badValue.isValid, false);
      assert.ok(badValue.errors.some((e) => e.field.includes('value')));

      const badTime = streamService.validateAndNormalize({
        sensorId: 's1',
        value: 42,
        timestamp: 'not-a-date',
      });
      assert.equal(badTime.isValid, false);
      assert.ok(badTime.errors.some((e) => e.field.includes('timestamp')));
    });

    it('emits normalized events on RxJS stream and invokes registered evaluators without double-persisting', async () => {
      let persistenceCalls = 0;
      const serviceWithPersistence = new TelemetryStreamService({
        persistenceHandler: async () => {
          persistenceCalls += 1;
        },
      });

      const receivedOnStream = [];
      const sub = serviceWithPersistence.getStream().subscribe((ev) => receivedOnStream.push(ev));

      serviceWithPersistence.registerRuleEvaluator('mock-runtime', async (event) => ({
        matchedWorkflows: 2,
        alerts: [{ workflowId: 'wf_1', sensorId: event.sensorId, value: event.value }],
      }));

      // Default live WS dispatch does not trigger DB persistence
      const res = await serviceWithPersistence.handleLiveTelemetry({
        sensorId: 'turbine-01',
        value: 91.2,
      });

      assert.equal(res.accepted, true);
      assert.equal(res.matchedWorkflows, 2);
      assert.equal(res.alerts.length, 1);
      assert.equal(res.persisted, false);
      assert.equal(persistenceCalls, 0);
      assert.equal(receivedOnStream.length, 1);
      assert.equal(receivedOnStream[0].sensorId, 'turbine-01');

      sub.unsubscribe();
    });

    it('isolates errors inside a rule evaluator without crashing stream handling', async () => {
      streamService.registerRuleEvaluator('broken-eval', () => {
        throw new Error('Evaluator crash');
      });

      const res = await streamService.handleLiveTelemetry({
        sensorId: 'sensor-safe',
        value: 44,
      });

      assert.equal(res.accepted, true);
      assert.equal(res.matchedWorkflows, 0);
    });
  });

  // --------------------------------------------------------------------------
  // 2. Frame Parser Unit Tests
  // --------------------------------------------------------------------------
  describe('WebSocket Frame Parser', () => {
    it('parses wrapped telemetry frames, flat telemetry frames, and control frames', () => {
      const wrapped = parseWebSocketFrame(
        JSON.stringify({ type: 'telemetry', payload: { sensorId: 's1', value: 10 } })
      );
      assert.equal(wrapped.ok, true);
      assert.equal(wrapped.kind, 'telemetry');
      assert.equal(wrapped.payload.sensorId, 's1');

      const flat = parseWebSocketFrame(JSON.stringify({ sensorId: 's2', value: 20 }));
      assert.equal(flat.ok, true);
      assert.equal(flat.kind, 'telemetry');
      assert.equal(flat.payload.sensorId, 's2');

      const ping = parseWebSocketFrame(JSON.stringify({ type: 'ping' }));
      assert.equal(ping.ok, true);
      assert.equal(ping.kind, 'ping');

      const sub = parseWebSocketFrame(
        JSON.stringify({ type: 'subscribe_workflow', workflowId: 'wf_123' })
      );
      assert.equal(sub.ok, true);
      assert.equal(sub.kind, 'subscribe_workflow');
      assert.equal(sub.workflowId, 'wf_123');
    });

    it('rejects malformed JSON, non-objects, and unsupported message types', () => {
      const empty = parseWebSocketFrame('   ');
      assert.equal(empty.ok, false);
      assert.equal(empty.code, 'INVALID_JSON');

      const badJson = parseWebSocketFrame('{sensorId: broken}');
      assert.equal(badJson.ok, false);
      assert.equal(badJson.code, 'INVALID_JSON');

      const arrayFrame = parseWebSocketFrame(JSON.stringify([1, 2, 3]));
      assert.equal(arrayFrame.ok, false);
      assert.equal(arrayFrame.code, 'INVALID_MESSAGE_FORMAT');

      const unknownType = parseWebSocketFrame(JSON.stringify({ type: 'drop_database' }));
      assert.equal(unknownType.ok, false);
      assert.equal(unknownType.code, 'UNSUPPORTED_MESSAGE_TYPE');
    });
  });

  // --------------------------------------------------------------------------
  // 3. End-to-End WebSocket + Express Single-Server Integration Tests
  // --------------------------------------------------------------------------
  describe('Express + WebSocket Single-Server Integration', () => {
    let httpServer;
    let gateway;
    let streamService;
    let baseUrl;
    let wsUrl;
    let restStore = [];

    before(async () => {
      restStore = [];
      telemetryRepository.setCollection({
        insertOne: async (doc) => {
          const _id = `rest_mock_${Date.now()}`;
          restStore.push({ _id, ...doc });
          return { acknowledged: true, insertedId: _id };
        },
      });

      streamService = new TelemetryStreamService();

      await new Promise((resolve) => {
        httpServer = app.listen(0, () => {
          const { port } = httpServer.address();
          baseUrl = `http://127.0.0.1:${port}`;
          wsUrl = `ws://127.0.0.1:${port}/ws/telemetry`;
          resolve();
        });
      });

      gateway = attachWebSocketGateway(httpServer, {
        streamService,
        heartbeatIntervalMs: 0, // disable timer during fast tests
      });
    });

    after(async () => {
      telemetryRepository.resetCollection();
      await closeWebSocketGateway();
      await new Promise((resolve) => httpServer.close(resolve));
    });

    beforeEach(() => {
      restStore.length = 0;
      streamService.clearRuleEvaluators();
      streamService.resetStats();
    });

    it('shares the single HTTP server port with existing REST API routes without regressions', async () => {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);

      const apiRes = await fetch(`${baseUrl}/api`);
      assert.equal(apiRes.status, 200);
      const apiBody = await apiRes.json();
      assert.equal(apiBody.data.endpoints.websocketTelemetry, 'WS /ws/telemetry');

      // Existing REST telemetry ingestion still persists once to repository
      const postRes = await fetch(`${baseUrl}/api/telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sensorId: 'rest-sensor-1', value: 42 }),
      });
      assert.equal(postRes.status, 201);
      assert.equal(restStore.length, 1);
    });

    it('accepts WebSocket connections on /ws/telemetry, sends greeting, and routes valid telemetry', async () => {
      const streamedEvents = [];
      const sub = streamService.getStream().subscribe((ev) => streamedEvents.push(ev));

      streamService.registerRuleEvaluator('test-rule', (event) => ({
        matchedWorkflows: event.sensorId === 'turbine-temp-01' ? 1 : 0,
        alerts: [],
      }));

      const { ws, greeting, nextMessage } = await connectWsClient(wsUrl);
      assert.equal(greeting.type, 'connected');
      assert.ok(greeting.connectionId);
      assert.equal(greeting.path, '/ws/telemetry');
      assert.equal(gateway.getStats().activeConnections, 1);

      // Send wrapped telemetry frame
      ws.send(
        JSON.stringify({
          type: 'telemetry',
          payload: {
            sensorId: 'turbine-temp-01',
            value: 84.2,
            unit: '°C',
            sensorType: 'temperatureSensor',
            timestamp: '2026-12-06T09:15:00.000Z',
          },
        })
      );

      const ack1 = await nextMessage();
      assert.equal(ack1.type, 'telemetry_ack');
      assert.equal(ack1.sensorId, 'turbine-temp-01');
      assert.equal(ack1.timestamp, '2026-12-06T09:15:00.000Z');
      assert.equal(ack1.matchedWorkflows, 1);

      // Send flat telemetry frame without 'type' wrapper
      ws.send(
        JSON.stringify({
          deviceId: 'pressure-02',
          reading: 101.8,
          unit: 'PSI',
        })
      );

      const ack2 = await nextMessage();
      assert.equal(ack2.type, 'telemetry_ack');
      assert.equal(ack2.sensorId, 'pressure-02');
      assert.equal(ack2.matchedWorkflows, 0);

      assert.equal(streamedEvents.length, 2);
      assert.equal(streamedEvents[0].value, 84.2);
      assert.equal(streamedEvents[1].value, 101.8);
      // Confirm WebSocket telemetry did not trigger duplicate REST database insertion
      assert.equal(restStore.length, 0);

      sub.unsubscribe();
      await closeWsClient(ws);
    });

    it('supports /ws alias path and ping/subscribe_workflow control frames', async () => {
      const aliasUrl = wsUrl.replace('/ws/telemetry', '/ws');
      const { ws, greeting, nextMessage } = await connectWsClient(aliasUrl);
      assert.equal(greeting.type, 'connected');

      ws.send(JSON.stringify({ type: 'ping' }));
      const pong = await nextMessage();
      assert.equal(pong.type, 'pong');
      assert.ok(pong.serverTime);

      ws.send(JSON.stringify({ type: 'subscribe_workflow', workflowId: 'wf_alpha' }));
      const subAck = await nextMessage();
      assert.equal(subAck.type, 'subscribed');
      assert.equal(subAck.workflowId, 'wf_alpha');

      // Broadcast targeted rule execution
      const sent = gateway.broadcastRuleExecution({
        workflowId: 'wf_alpha',
        sensorId: 'temp-1',
        status: 'DISPATCHED_MOCK',
      });
      assert.equal(sent, 1);

      const ruleMsg = await nextMessage();
      assert.equal(ruleMsg.type, 'rule_execution');
      assert.equal(ruleMsg.workflowId, 'wf_alpha');

      ws.send(JSON.stringify({ type: 'unsubscribe_workflow', workflowId: 'wf_alpha' }));
      const unsubAck = await nextMessage();
      assert.equal(unsubAck.type, 'unsubscribed');

      await closeWsClient(ws);
    });

    it('rejects malformed JSON, missing identifiers, invalid values, and bad timestamps safely', async () => {
      const { ws, nextMessage } = await connectWsClient(wsUrl);

      // 1. Malformed JSON
      ws.send('{not valid json');
      const errJson = await nextMessage();
      assert.equal(errJson.type, 'error');
      assert.equal(errJson.code, 'INVALID_JSON');

      // 2. Non-object JSON (array)
      ws.send(JSON.stringify([{ sensorId: 's1', value: 10 }]));
      const errArr = await nextMessage();
      assert.equal(errArr.type, 'error');
      assert.equal(errArr.code, 'INVALID_MESSAGE_FORMAT');

      // 3. Missing sensorId
      ws.send(JSON.stringify({ type: 'telemetry', payload: { value: 75 } }));
      const errSensor = await nextMessage();
      assert.equal(errSensor.type, 'error');
      assert.equal(errSensor.code, 'VALIDATION_ERROR');
      assert.ok(errSensor.errors.some((e) => e.field.includes('sensorId')));

      // 4. Invalid non-numeric value
      ws.send(JSON.stringify({ type: 'telemetry', payload: { sensorId: 's1', value: 'NaN_str' } }));
      const errVal = await nextMessage();
      assert.equal(errVal.type, 'error');
      assert.equal(errVal.code, 'VALIDATION_ERROR');
      assert.ok(errVal.errors.some((e) => e.field.includes('value')));

      // 5. Invalid timestamp
      ws.send(
        JSON.stringify({
          type: 'telemetry',
          payload: { sensorId: 's1', value: 75, timestamp: 'bad-timestamp' },
        })
      );
      const errTime = await nextMessage();
      assert.equal(errTime.type, 'error');
      assert.equal(errTime.code, 'VALIDATION_ERROR');
      assert.ok(errTime.errors.some((e) => e.field.includes('timestamp')));

      // 6. Null payload & unsupported message type
      ws.send(JSON.stringify({ type: 'telemetry', payload: null }));
      const errNullPayload = await nextMessage();
      assert.equal(errNullPayload.type, 'error');
      assert.equal(errNullPayload.code, 'VALIDATION_ERROR');

      ws.send(JSON.stringify({ type: 'unknown_command' }));
      const errUnsupported = await nextMessage();
      assert.equal(errUnsupported.type, 'error');
      assert.equal(errUnsupported.code, 'UNSUPPORTED_MESSAGE_TYPE');

      ws.send(JSON.stringify({ type: 'subscribe_workflow' }));
      const errMissingWf = await nextMessage();
      assert.equal(errMissingWf.type, 'error');
      assert.equal(errMissingWf.code, 'VALIDATION_ERROR');

      // 7. Client remains alive and can still send valid telemetry afterward
      ws.send(JSON.stringify({ type: 'telemetry', payload: { sensorId: 's1', value: 75 } }));
      const okAck = await nextMessage();
      assert.equal(okAck.type, 'telemetry_ack');
      assert.equal(okAck.sensorId, 's1');

      await closeWsClient(ws);
    });

    it('rejects WebSocket upgrade requests on unsupported paths cleanly', async () => {
      const invalidUrl = wsUrl.replace('/ws/telemetry', '/ws/invalid-path');
      await assert.rejects(
        () =>
          new Promise((resolve, reject) => {
            const ws = new WebSocket(invalidUrl);
            ws.once('open', () => resolve());
            ws.once('error', (err) => reject(err));
          }),
        /404|Unexpected server response/i
      );
    });

    it('handles client disconnections safely without throwing when sending or broadcasting', async () => {
      const { ws } = await connectWsClient(wsUrl);
      assert.equal(gateway.getStats().activeConnections, 1);

      await closeWsClient(ws);

      // Give close event loop a tick to settle
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(gateway.getStats().activeConnections, 0);

      // safeSendJson on closed socket returns false cleanly without throwing
      const sentDirect = safeSendJson(ws, { type: 'telemetry_ack', sensorId: 's1' });
      assert.equal(sentDirect, false);

      // Broadcast when zero clients are connected returns 0 cleanly
      const broadcastCount = gateway.broadcastRuleExecution({
        workflowId: 'wf_1',
        status: 'DISPATCHED_MOCK',
      });
      assert.equal(broadcastCount, 0);
    });
  });
});
