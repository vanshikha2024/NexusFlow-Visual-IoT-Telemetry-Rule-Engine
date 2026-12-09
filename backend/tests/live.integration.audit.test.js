import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import app from '../src/app.js';
import { workflowRepository } from '../src/repositories/workflow.repository.js';
import { telemetryRepository } from '../src/repositories/telemetry.repository.js';
import { ruleExecutionService } from '../src/services/ruleExecution.service.js';
import { telemetryStreamService } from '../src/services/telemetryStream.service.js';
import {
  attachWebSocketGateway,
  closeWebSocketGateway,
} from '../src/websocket/index.js';
import { resetAlertCounter } from '../src/compiler/index.js';

const connectWsClient = (url) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    const waiters = [];

    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString('utf8'));
      if (waiters.length > 0) {
        waiters.shift()(parsed);
      } else {
        messages.push(parsed);
      }
    });

    const nextMessage = (timeoutMs = 3000) => {
      if (messages.length > 0) return Promise.resolve(messages.shift());
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(onMsg);
          if (idx !== -1) waiters.splice(idx, 1);
          rej(new Error(`Timed out waiting for WS message after ${timeoutMs}ms`));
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
    if (!ws || ws.readyState === WebSocket.CLOSED) return resolve();
    ws.once('close', () => resolve());
    ws.close();
  });

describe('Week 3 Day 5: Live Rule Execution Integration & Lifecycle Audit', () => {
  let httpServer;
  let gateway;
  let baseUrl;
  let wsUrl;
  let mockWorkflowStore = [];
  let mockTelemetryStore = [];

  before(async () => {
    mockWorkflowStore = [];
    mockTelemetryStore = [];
    workflowRepository.setStore(mockWorkflowStore);
    telemetryRepository.setCollection({
      insertOne: async (doc) => {
        const _id = `ts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const saved = { _id, ...doc };
        mockTelemetryStore.push(saved);
        return { acknowledged: true, insertedId: _id };
      },
      insertMany: async (docs) => {
        const insertedIds = {};
        docs.forEach((doc, idx) => {
          const _id = `ts_bulk_${idx}_${Date.now()}`;
          insertedIds[idx] = _id;
          mockTelemetryStore.push({ _id, ...doc });
        });
        return { acknowledged: true, insertedCount: docs.length, insertedIds };
      },
    });

    ruleExecutionService.attachToStream();

    await new Promise((resolve) => {
      httpServer = app.listen(0, () => {
        const { port } = httpServer.address();
        baseUrl = `http://127.0.0.1:${port}`;
        wsUrl = `ws://127.0.0.1:${port}/ws/telemetry`;
        resolve();
      });
    });

    gateway = attachWebSocketGateway(httpServer, {
      streamService: telemetryStreamService,
      heartbeatIntervalMs: 0,
    });
  });

  after(async () => {
    ruleExecutionService.stop();
    workflowRepository.resetStore();
    telemetryRepository.resetCollection();
    await closeWebSocketGateway();
    await new Promise((resolve) => httpServer.close(resolve));
  });

  beforeEach(() => {
    resetAlertCounter();
    mockWorkflowStore.length = 0;
    mockTelemetryStore.length = 0;
    ruleExecutionService.disposeAll();
    ruleExecutionService.resetStats();
    telemetryStreamService.resetStats();
  });

  // --------------------------------------------------------------------------
  // 1. Workflow Runtime Lifecycle Controls (Start, Stop, Replace, Prune Stale)
  // --------------------------------------------------------------------------
  it('supports starting, stopping, and atomically replacing active workflows via REST API without duplicate or stale subscriptions', async () => {
    // 1. Create a workflow as 'draft' (not yet active in runtime)
    const createRes = await fetch(`${baseUrl}/api/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Lifecycle Test Flow',
        status: 'draft',
        nodes: [
          { id: 'src', type: 'temperatureSensor', config: { sensorId: 'dev-life-1' } },
          { id: 'thresh', type: 'threshold', config: { operator: '>', threshold: 80 } },
          { id: 'sms', type: 'smsAlert', config: { recipient: '+15550100' } },
        ],
        edges: [
          { id: 'e1', source: 'src', target: 'thresh' },
          { id: 'e2', source: 'thresh', target: 'sms' },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const { data: wf } = await createRes.json();

    assert.equal(ruleExecutionService.listActiveWorkflows().length, 0);

    // 2. Start runtime pipeline via POST /api/workflows/:id/start
    const startRes = await fetch(`${baseUrl}/api/workflows/${wf.id}/start`, {
      method: 'POST',
    });
    assert.equal(startRes.status, 200);
    const startBody = await startRes.json();
    assert.equal(startBody.data.success, true);

    const activeRes = await fetch(`${baseUrl}/api/workflows/runtime/active`);
    assert.equal(activeRes.status, 200);
    const activeBody = await activeRes.json();
    assert.equal(activeBody.data.workflows.length, 1);

    // Connect a WS client subscribed to this workflow
    const { ws, nextMessage } = await connectWsClient(wsUrl);
    ws.send(JSON.stringify({ type: 'subscribe_workflow', workflowId: wf.id }));
    await nextMessage(); // subscribed

    // Verify threshold > 80: 85 triggers 1 alert
    ws.send(JSON.stringify({ type: 'telemetry', payload: { sensorId: 'dev-life-1', value: 85 } }));
    const ack1 = await nextMessage();
    assert.equal(ack1.matchedWorkflows, 1);
    const rule1 = await nextMessage();
    assert.equal(rule1.type, 'rule_execution');
    assert.equal(rule1.condition.threshold, 80);

    // 3. Replace pipeline atomically with stricter threshold (> 90)
    const replaceRes = await fetch(`${baseUrl}/api/workflows/${wf.id}/replace`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Lifecycle Test Flow Replaced',
        nodes: [
          { id: 'src', type: 'temperatureSensor', config: { sensorId: 'dev-life-1' } },
          { id: 'thresh', type: 'threshold', config: { operator: '>', threshold: 90 } },
          { id: 'sms', type: 'smsAlert', config: { recipient: '+15550100' } },
        ],
        edges: [
          { id: 'e1', source: 'src', target: 'thresh' },
          { id: 'e2', source: 'thresh', target: 'sms' },
        ],
      }),
    });
    assert.equal(replaceRes.status, 200);
    assert.equal(ruleExecutionService.listActiveWorkflows().length, 1);

    // Value 85 now evaluates FALSE (no alert, zero duplicate old subscription!)
    ws.send(JSON.stringify({ type: 'telemetry', payload: { sensorId: 'dev-life-1', value: 85 } }));
    const ack2 = await nextMessage();
    assert.equal(ack2.matchedWorkflows, 1);

    // Value 95 triggers exactly 1 alert with threshold 90
    ws.send(JSON.stringify({ type: 'telemetry', payload: { sensorId: 'dev-life-1', value: 95 } }));
    const ack3 = await nextMessage();
    assert.equal(ack3.matchedWorkflows, 1);
    const rule2 = await nextMessage();
    assert.equal(rule2.condition.threshold, 90);

    // 4. Attempting to replace with a cyclic graph returns 400 and preserves active pipeline
    const badReplace = await fetch(`${baseUrl}/api/workflows/${wf.id}/replace`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Broken Cycle',
        nodes: [
          { id: 'src', type: 'temperatureSensor', config: { sensorId: 'dev-life-1' } },
          { id: 'thresh', type: 'threshold', config: { operator: '>', threshold: 50 } },
        ],
        edges: [
          { id: 'e1', source: 'src', target: 'thresh' },
          { id: 'e2', source: 'thresh', target: 'src' },
        ],
      }),
    });
    assert.equal(badReplace.status, 400);
    assert.equal(ruleExecutionService.listActiveWorkflows().length, 1);

    // 5. Stop workflow via POST /api/workflows/:id/stop
    const stopRes = await fetch(`${baseUrl}/api/workflows/${wf.id}/stop`, {
      method: 'POST',
    });
    assert.equal(stopRes.status, 200);
    const stopBody = await stopRes.json();
    assert.equal(stopBody.data.stopped, true);
    assert.equal(ruleExecutionService.listActiveWorkflows().length, 0);

    // Telemetry after stop matches 0 workflows
    ws.send(JSON.stringify({ type: 'telemetry', payload: { sensorId: 'dev-life-1', value: 99 } }));
    const ack4 = await nextMessage();
    assert.equal(ack4.matchedWorkflows, 0);

    // 6. Delete workflow prunes client WebSocket stale workflow subscriptions
    const delRes = await fetch(`${baseUrl}/api/workflows/${wf.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    for (const client of gateway.clients.values()) {
      assert.equal(client.subscribedWorkflows.has(wf.id), false);
    }

    await closeWsClient(ws);
  });

  // --------------------------------------------------------------------------
  // 2. Coexistence of REST MongoDB Persistence + Live WebSocket Rule Evaluation
  // --------------------------------------------------------------------------
  it('keeps REST Time-Series persistence operational while WebSocket live stream evaluates rules without double-storing', async () => {
    ruleExecutionService.registerWorkflow({
      id: 'wf_coexist',
      name: 'Coexistence Flow',
      status: 'active',
      nodes: [
        { id: 'src', type: 'temperatureSensor', config: { sensorId: 'shared-sensor-1' } },
        { id: 'thresh', type: 'threshold', config: { operator: '>', threshold: 75 } },
        { id: 'sink', type: 'smsAlert', config: { recipient: '+1555' } },
      ],
      edges: [
        { id: 'e1', source: 'src', target: 'thresh' },
        { id: 'e2', source: 'thresh', target: 'sink' },
      ],
    });

    // 1. REST POST /api/telemetry stores exactly 1 record in MongoDB Time-Series collection
    const restRes = await fetch(`${baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sensorId: 'shared-sensor-1',
        value: 82.1,
        unit: '°C',
      }),
    });
    assert.equal(restRes.status, 201);
    assert.equal(mockTelemetryStore.length, 1);

    // 2. WebSocket telemetry evaluates rules in memory without creating duplicate MongoDB records
    const { ws, nextMessage } = await connectWsClient(wsUrl);
    ws.send(
      JSON.stringify({
        type: 'telemetry',
        payload: { sensorId: 'shared-sensor-1', value: 88.0, unit: '°C' },
      })
    );
    const ack = await nextMessage();
    assert.equal(ack.type, 'telemetry_ack');
    assert.equal(ack.matchedWorkflows, 1);

    const ruleMsg = await nextMessage();
    assert.equal(ruleMsg.type, 'rule_execution');
    assert.equal(ruleMsg.sampleValue, 88.0);
    assert.equal(mockTelemetryStore.length, 1); // unchanged by WS evaluation

    await closeWsClient(ws);
  });

  // --------------------------------------------------------------------------
  // 3. Multi-Device, Multi-Workflow Sustained Sequence Audit (400 Messages)
  // --------------------------------------------------------------------------
  it('processes a sustained 400-message sequence across 4 devices and 4 active workflows with zero lost or duplicate events', async () => {
    // Register 4 active workflows across 4 devices (wf_turb_ma & wf_turb_peak both share turbine-01)
    const workflows = [
      {
        id: 'wf_turb_ma',
        name: 'Turbine MA(3) > 80',
        nodes: [
          { id: 's1', type: 'temperatureSensor', config: { sensorId: 'turbine-01' } },
          { id: 'ma', type: 'movingAverage', config: { windowSize: 3, partialWindow: false } },
          { id: 't1', type: 'threshold', config: { operator: '>', threshold: 80 } },
          { id: 'a1', type: 'smsAlert', config: { recipient: '+15551111' } },
        ],
        edges: [
          { id: 'e1', source: 's1', target: 'ma' },
          { id: 'e2', source: 'ma', target: 't1' },
          { id: 'e3', source: 't1', target: 'a1' },
        ],
      },
      {
        id: 'wf_turb_peak',
        name: 'Turbine Instant > 90',
        nodes: [
          { id: 's1', type: 'temperatureSensor', config: { sensorId: 'turbine-01' } },
          { id: 't2', type: 'threshold', config: { operator: '>', threshold: 90 } },
          { id: 'a2', type: 'webhook', config: { url: 'https://example.com/peak' } },
        ],
        edges: [
          { id: 'e1', source: 's1', target: 't2' },
          { id: 'e2', source: 't2', target: 'a2' },
        ],
      },
      {
        id: 'wf_boiler',
        name: 'Boiler Pressure > 120',
        nodes: [
          { id: 's2', type: 'pressureSensor', config: { sensorId: 'boiler-02' } },
          { id: 't3', type: 'threshold', config: { operator: '>', threshold: 120 } },
          { id: 'a3', type: 'smsAlert', config: { recipient: '+15552222' } },
        ],
        edges: [
          { id: 'e1', source: 's2', target: 't3' },
          { id: 'e2', source: 't3', target: 'a3' },
        ],
      },
      {
        id: 'wf_comp',
        name: 'Compressor Vibration >= 50',
        nodes: [
          { id: 's3', type: 'vibrationSensor', config: { sensorId: 'compressor-03' } },
          { id: 't4', type: 'threshold', config: { operator: '>=', threshold: 50 } },
          { id: 'a4', type: 'smsAlert', config: { recipient: '+15553333' } },
        ],
        edges: [
          { id: 'e1', source: 's3', target: 't4' },
          { id: 'e2', source: 't4', target: 'a4' },
        ],
      },
    ];

    for (const wf of workflows) {
      const reg = ruleExecutionService.registerWorkflow(wf, { maxHistory: 100 });
      assert.equal(reg.success, true);
    }

    // Separate listener client receives all rule_execution frames cleanly
    const listener = await connectWsClient(wsUrl);
    const deviceClient = await connectWsClient(wsUrl);

    const listenerAlerts = [];
    listener.ws.on('message', (raw) => {
      const frame = JSON.parse(raw.toString('utf8'));
      if (frame.type === 'rule_execution') {
        listenerAlerts.push(frame);
      }
    });

    // Send 400 messages:
    // - 100 for turbine-01: alternating [70, 75, 85, 95] repeating 25 times
    //     - wf_turb_ma (MA3 > 80): triggers on (75,85,95)->85.0 and (85,95,70)->83.33 => 2 triggers per 4-cycle after cycle 1,
    //       let's verify exact deterministic triggers for turbine-01 cycle!
    // - 100 for boiler-02: alternating [100, 130] (50 triggers)
    // - 100 for compressor-03: alternating [40, 60] (50 triggers)
    // - 100 for humidity-04 (unsubscribed device -> 0 triggers, 0 errors)
    const acks = [];
    const totalToSend = 400;

    const sendAllAndWaitAcks = new Promise((resolve, reject) => {
      let ackCount = 0;
      deviceClient.ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'telemetry_ack') {
          acks.push(msg);
          ackCount += 1;
          if (ackCount === totalToSend) {
            resolve();
          }
        } else if (msg.type === 'error') {
          reject(new Error(`Unexpected WS error: ${msg.message}`));
        }
      });

      const turbinePattern = [70, 75, 85, 95];
      for (let i = 0; i < 100; i++) {
        deviceClient.ws.send(
          JSON.stringify({
            type: 'telemetry',
            payload: { sensorId: 'turbine-01', value: turbinePattern[i % 4] },
          })
        );
        deviceClient.ws.send(
          JSON.stringify({
            type: 'telemetry',
            payload: { sensorId: 'boiler-02', value: i % 2 === 0 ? 100 : 130 },
          })
        );
        deviceClient.ws.send(
          JSON.stringify({
            type: 'telemetry',
            payload: { sensorId: 'compressor-03', value: i % 2 === 0 ? 40 : 60 },
          })
        );
        deviceClient.ws.send(
          JSON.stringify({
            type: 'telemetry',
            payload: { sensorId: 'humidity-04', value: 55 },
          })
        );
      }
    });

    await sendAllAndWaitAcks;
    // Allow microtask flush for listener socket reads
    await new Promise((r) => setTimeout(r, 40));

    // Audit exact counts
    assert.equal(acks.length, 400);
    const streamStats = telemetryStreamService.getStats();
    const ruleStats = ruleExecutionService.getStats();

    assert.equal(streamStats.totalAccepted, 400);
    assert.equal(streamStats.totalRejected, 0);

    // Deliveries:
    // turbine-01 (100 msgs * 2 workflows) = 200
    // boiler-02 (100 msgs * 1 workflow) = 100
    // compressor-03 (100 msgs * 1 workflow) = 100
    // humidity-04 (100 msgs * 0 workflows) = 0
    // Total matched deliveries = 400
    assert.equal(ruleStats.totalMatchedDeliveries, 400);
    assert.equal(ruleStats.totalUnknownSources, 100);
    assert.equal(ruleStats.totalRuntimeErrors, 0);

    // Exact per-workflow verification
    const wfTurbMa = ruleExecutionService.getActiveWorkflow('wf_turb_ma');
    const wfTurbPeak = ruleExecutionService.getActiveWorkflow('wf_turb_peak');
    const wfBoiler = ruleExecutionService.getActiveWorkflow('wf_boiler');
    const wfComp = ruleExecutionService.getActiveWorkflow('wf_comp');

    assert.equal(wfTurbMa.eventsEvaluated, 100);
    assert.equal(wfTurbPeak.eventsEvaluated, 100);
    assert.equal(wfTurbPeak.alertsTriggered, 25); // value 95 occurs 25 times
    assert.equal(wfBoiler.eventsEvaluated, 100);
    assert.equal(wfBoiler.alertsTriggered, 50); // value 130 occurs 50 times
    assert.equal(wfComp.eventsEvaluated, 100);
    assert.equal(wfComp.alertsTriggered, 50); // value 60 occurs 50 times

    // Confirm bounded ExecutionContext history capped at maxHistory (100) rather than unbounded growth
    const boilerEntry = ruleExecutionService.activePipelines.get('wf_boiler');
    assert.ok(boilerEntry.compiled.context.dispatchedAlerts.length <= 100);

    // Listener received every single triggered alert
    assert.equal(listenerAlerts.length, ruleStats.totalAlertsTriggered);

    await closeWsClient(deviceClient.ws);
    await closeWsClient(listener.ws);
  });
});
