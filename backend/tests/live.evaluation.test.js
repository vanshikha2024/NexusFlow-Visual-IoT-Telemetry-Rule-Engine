import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import app from '../src/app.js';
import { TelemetryStreamService } from '../src/services/telemetryStream.service.js';
import { RuleExecutionService } from '../src/services/ruleExecution.service.js';
import { WorkflowRepository } from '../src/repositories/workflow.repository.js';
import {
  attachWebSocketGateway,
  closeWebSocketGateway,
} from '../src/websocket/index.js';
import { resetAlertCounter } from '../src/compiler/index.js';

const createThresholdWorkflow = ({
  id = 'wf_thresh',
  name = 'Direct Threshold Rule',
  sensorId = 'sensor-01',
  operator = '>',
  threshold = 80,
} = {}) => ({
  id,
  name,
  status: 'active',
  nodes: [
    { id: 'src_node', type: 'temperatureSensor', config: { sensorId } },
    { id: 'rule_thresh', type: 'threshold', config: { operator, threshold } },
    {
      id: 'action_sms',
      type: 'smsAlert',
      config: { recipient: '+15550199', message: 'Threshold exceeded' },
    },
  ],
  edges: [
    { id: 'e1', source: 'src_node', target: 'rule_thresh' },
    { id: 'e2', source: 'rule_thresh', target: 'action_sms' },
  ],
});

const createMovingAvgThresholdWorkflow = ({
  id = 'wf_ma_thresh',
  name = 'Moving Average + Threshold Rule',
  sensorId = 'turbine-temp-01',
  windowSize = 3,
  operator = '>',
  threshold = 80,
} = {}) => ({
  id,
  name,
  status: 'active',
  nodes: [
    { id: 'temp_src', type: 'temperatureSensor', config: { sensorId } },
    {
      id: 'ma_node',
      type: 'movingAverage',
      config: { windowSize, partialWindow: false },
    },
    { id: 'rule_thresh', type: 'threshold', config: { operator, threshold } },
    {
      id: 'action_sms',
      type: 'smsAlert',
      config: { recipient: '+15550199' },
    },
  ],
  edges: [
    { id: 'e1', source: 'temp_src', target: 'ma_node' },
    { id: 'e2', source: 'ma_node', target: 'rule_thresh' },
    { id: 'e3', source: 'rule_thresh', target: 'action_sms' },
  ],
});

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

    const nextMessage = (timeoutMs = 2000) => {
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

describe('Week 3 Day 4: In-Memory Rule Evaluation & Execution Results', () => {
  let streamService;
  let workflowRepo;
  let mockStore;
  let ruleService;

  beforeEach(() => {
    resetAlertCounter();
    mockStore = [];
    workflowRepo = new WorkflowRepository();
    workflowRepo.setStore(mockStore);
    streamService = new TelemetryStreamService();
    ruleService = new RuleExecutionService({
      workflowRepo,
      streamService,
    });
  });

  // --------------------------------------------------------------------------
  // 1. Threshold Rule Evaluates False
  // --------------------------------------------------------------------------
  it('does not trigger alert and reports RULE_NOT_MATCHED when threshold rule evaluates false', async () => {
    ruleService.registerWorkflow(
      createThresholdWorkflow({
        id: 'wf_false_case',
        sensorId: 'boiler-01',
        operator: '>',
        threshold: 80,
      })
    );

    const emittedEvents = [];
    const sub = ruleService
      .getExecutionResultsStream()
      .subscribe((e) => emittedEvents.push(e));

    const res = await streamService.handleLiveTelemetry({
      sensorId: 'boiler-01',
      value: 75,
      unit: '°C',
    });

    assert.equal(res.accepted, true);
    assert.equal(res.matchedWorkflows, 1);
    assert.equal(res.alerts.length, 0);
    assert.equal(emittedEvents.length, 0);

    assert.equal(res.evaluations.length, 1);
    assert.deepEqual(
      {
        workflowId: res.evaluations[0].workflowId,
        triggered: res.evaluations[0].triggered,
        evaluationResult: res.evaluations[0].evaluationResult,
        status: res.evaluations[0].status,
        alertCount: res.evaluations[0].alertCount,
        hasErrors: res.evaluations[0].hasErrors,
      },
      {
        workflowId: 'wf_false_case',
        triggered: false,
        evaluationResult: false,
        status: 'RULE_NOT_MATCHED',
        alertCount: 0,
        hasErrors: false,
      }
    );

    const meta = ruleService.getActiveWorkflow('wf_false_case');
    assert.equal(meta.eventsEvaluated, 1);
    assert.equal(meta.alertsTriggered, 0);
    assert.equal(meta.lastEvaluationStatus, 'RULE_NOT_MATCHED');

    sub.unsubscribe();
  });

  // --------------------------------------------------------------------------
  // 2. Threshold Rule Evaluates True -> Structured Rule Execution Event
  // --------------------------------------------------------------------------
  it('emits structured rule-execution event with workflow, rule, action, source, telemetry, result, and timestamp when threshold evaluates true', async () => {
    ruleService.registerWorkflow(
      createThresholdWorkflow({
        id: 'wf_true_case',
        name: 'High Temp Threshold',
        sensorId: 'boiler-01',
        operator: '>',
        threshold: 80,
      })
    );

    const emittedResults = [];
    const sub = ruleService
      .getExecutionResultsStream()
      .subscribe((ev) => emittedResults.push(ev));

    const res = await streamService.handleLiveTelemetry({
      sensorId: 'boiler-01',
      value: 88.5,
      unit: '°C',
      timestamp: '2026-12-08T12:00:00.000Z',
    });

    assert.equal(res.accepted, true);
    assert.equal(res.alerts.length, 1);
    assert.equal(emittedResults.length, 1);
    assert.equal(res.evaluations[0].status, 'RULE_TRIGGERED');
    assert.equal(res.evaluations[0].evaluationResult, true);

    const event = res.alerts[0];
    assert.ok(event.executionId);
    assert.equal(event.workflowId, 'wf_true_case');
    assert.equal(event.workflowName, 'High Temp Threshold');
    assert.equal(event.ruleId, 'rule_thresh');
    assert.equal(event.actionId, 'action_sms');
    assert.equal(event.nodeId, 'action_sms');
    assert.equal(event.nodeType, 'smsAlert');
    assert.equal(event.sensorId, 'boiler-01');
    assert.equal(event.sampleValue, 88.5);
    assert.equal(event.evaluationResult, true);
    assert.deepEqual(event.condition, {
      operator: '>',
      threshold: 80,
      actualValue: 88.5,
    });
    assert.equal(event.telemetry.sensorId, 'boiler-01');
    assert.equal(event.telemetry.originalValue ?? event.telemetry.value, 88.5);
    assert.ok(event.timestamp);
    assert.equal(event.isMock, true);
    assert.equal(event.status, 'DISPATCHED_MOCK');

    sub.unsubscribe();
  });

  // --------------------------------------------------------------------------
  // 3. Moving Average Followed by Threshold (Reproducible Telemetry Sequence)
  // --------------------------------------------------------------------------
  it('continuously evaluates Moving Average (W=3) -> Threshold (>80) on reproducible sequence [70, 75, 78, 82, 85, 90]', async () => {
    ruleService.registerWorkflow(
      createMovingAvgThresholdWorkflow({
        id: 'wf_repro_seq',
        sensorId: 'turbine-temp-01',
        windowSize: 3,
        operator: '>',
        threshold: 80,
      })
    );

    const sequence = [
      { value: 70, expectedTriggered: false, expectedStatus: 'RULE_NOT_MATCHED' },
      { value: 75, expectedTriggered: false, expectedStatus: 'RULE_NOT_MATCHED' },
      { value: 78, expectedTriggered: false, expectedStatus: 'RULE_NOT_MATCHED' },
      { value: 82, expectedTriggered: false, expectedStatus: 'RULE_NOT_MATCHED' },
      { value: 85, expectedTriggered: true, expectedStatus: 'RULE_TRIGGERED', expectedAvg: 81.6667 },
      { value: 90, expectedTriggered: true, expectedStatus: 'RULE_TRIGGERED', expectedAvg: 85.6667 },
    ];

    const triggeredAlerts = [];
    for (const step of sequence) {
      const res = await streamService.handleLiveTelemetry({
        sensorId: 'turbine-temp-01',
        value: step.value,
        unit: '°C',
      });

      assert.equal(res.evaluations[0].triggered, step.expectedTriggered);
      assert.equal(res.evaluations[0].status, step.expectedStatus);

      if (step.expectedTriggered) {
        assert.equal(res.alerts.length, 1);
        assert.ok(Math.abs(res.alerts[0].movingAverage - step.expectedAvg) < 0.001);
        assert.equal(res.alerts[0].ruleId, 'rule_thresh');
        assert.equal(res.alerts[0].actionId, 'action_sms');
        triggeredAlerts.push(res.alerts[0]);
      } else {
        assert.equal(res.alerts.length, 0);
      }
    }

    assert.equal(triggeredAlerts.length, 2);
    // Preserve chronological event order: [78, 82, 85] first, then [82, 85, 90]
    assert.deepEqual(triggeredAlerts[0].telemetry.window, [78, 82, 85]);
    assert.deepEqual(triggeredAlerts[1].telemetry.window, [82, 85, 90]);
  });

  // --------------------------------------------------------------------------
  // 4. Multiple Telemetry Events (Rise, Cool Down, Rise Again)
  // --------------------------------------------------------------------------
  it('maintains continuous sliding window state across multiple events (breach -> recovery -> second breach)', async () => {
    ruleService.registerWorkflow(
      createMovingAvgThresholdWorkflow({
        id: 'wf_multi_wave',
        sensorId: 'reactor-1',
        windowSize: 2,
        operator: '>',
        threshold: 80,
      })
    );

    const wave = [85, 90, 60, 60, 95, 95];
    const results = [];
    for (const val of wave) {
      results.push(
        await streamService.handleLiveTelemetry({ sensorId: 'reactor-1', value: val })
      );
    }

    // 1: [85] -> incomplete (false)
    // 2: [85, 90] avg=87.5 -> true
    // 3: [90, 60] avg=75 -> false
    // 4: [60, 60] avg=60 -> false
    // 5: [60, 95] avg=77.5 -> false
    // 6: [95, 95] avg=95 -> true
    assert.deepEqual(
      results.map((r) => r.alerts.length),
      [0, 1, 0, 0, 0, 1]
    );
  });

  // --------------------------------------------------------------------------
  // 5. Invalid Telemetry Resilience
  // --------------------------------------------------------------------------
  it('handles invalid telemetry safely at stream gateway and operator boundaries without corrupting window state', async () => {
    ruleService.registerWorkflow(
      createMovingAvgThresholdWorkflow({
        id: 'wf_invalid_resilience',
        sensorId: 'sensor-resilient',
        windowSize: 2,
        operator: '>',
        threshold: 80,
      })
    );

    // First valid sample (85)
    await streamService.handleLiveTelemetry({ sensorId: 'sensor-resilient', value: 85 });

    // Invalid telemetry rejected by TelemetryStreamService
    const bad1 = await streamService.handleLiveTelemetry({ sensorId: 'sensor-resilient', value: null });
    const bad2 = await streamService.handleLiveTelemetry({ sensorId: 'sensor-resilient', value: 'bad' });
    const bad3 = await streamService.handleLiveTelemetry({ sensorId: 'sensor-resilient', value: Infinity });
    assert.equal(bad1.accepted, false);
    assert.equal(bad2.accepted, false);
    assert.equal(bad3.accepted, false);

    // Direct invalid sample injected straight into RxJS context (tests operator null/boolean/NaN guard)
    const entry = ruleService.activePipelines.get('wf_invalid_resilience');
    entry.compiled.context.feed('sensor-resilient', { sensorId: 'sensor-resilient', value: null });
    entry.compiled.context.feed('sensor-resilient', { sensorId: 'sensor-resilient', value: '' });

    // Second valid sample (95) -> window must still be [85, 95], avg=90 > 80 -> Alert!
    const valid2 = await streamService.handleLiveTelemetry({
      sensorId: 'sensor-resilient',
      value: 95,
    });

    assert.equal(valid2.accepted, true);
    assert.equal(valid2.alerts.length, 1);
    assert.equal(valid2.alerts[0].movingAverage, 90);
    assert.deepEqual(valid2.alerts[0].telemetry.window, [85, 95]);
  });

  // --------------------------------------------------------------------------
  // 6. RxJS Observable Error Handling & Auto-Recovery
  // --------------------------------------------------------------------------
  it('catches RxJS Observable errors without crashing server and recovers pipeline on next telemetry event', async () => {
    ruleService.registerWorkflow(
      createThresholdWorkflow({
        id: 'wf_rxjs_err',
        sensorId: 'fault-sensor',
        operator: '>',
        threshold: 80,
      })
    );

    // Simulate an unhandled Observable error notification on the live Subject
    const activeEntry = ruleService.activePipelines.get('wf_rxjs_err');
    const subject = activeEntry.compiled.context.getOrCreateSensorSubject('fault-sensor');
    subject.error(new Error('Simulated RxJS upstream failure'));

    // Sink subscription is now closed by RxJS error semantics, and server did NOT crash
    assert.equal(activeEntry.compiled.context.hasErrors(), true);

    // Next incoming telemetry event must trigger clean auto-recovery and evaluate normally
    const recoveredRes = await streamService.handleLiveTelemetry({
      sensorId: 'fault-sensor',
      value: 92,
    });

    assert.equal(recoveredRes.accepted, true);
    assert.equal(recoveredRes.matchedWorkflows, 1);
    assert.equal(recoveredRes.alerts.length, 1);
    assert.equal(recoveredRes.alerts[0].sampleValue, 92);
    assert.equal(recoveredRes.evaluations[0].status, 'RULE_TRIGGERED');
  });

  // --------------------------------------------------------------------------
  // 7. No Duplicate Rule Execution / Duplicate Subscription Guards
  // --------------------------------------------------------------------------
  it('prevents duplicate subscriptions and duplicate rule executions across re-registration and rapid WS streaming', async () => {
    const wf = createMovingAvgThresholdWorkflow({
      id: 'wf_no_dup',
      sensorId: 'dup-sensor',
      windowSize: 2,
      operator: '>',
      threshold: 80,
    });

    // Attach to stream multiple times -> idempotent
    ruleService.attachToStream();
    ruleService.attachToStream();

    // Register workflow, feed 1 sample (85), then call idempotent ifNotActive registration
    const r1 = ruleService.registerWorkflow(wf);
    assert.equal(r1.success, true);

    await streamService.handleLiveTelemetry({ sensorId: 'dup-sensor', value: 85 });

    const r2 = ruleService.registerWorkflow(wf, { ifNotActive: true });
    assert.equal(r2.alreadyActive, true);

    // Re-register cleanly without ifNotActive -> disposes prior subscription so no duplicate fires
    ruleService.registerWorkflow({
      ...wf,
      nodes: [
        { id: 'src', type: 'temperatureSensor', config: { sensorId: 'dup-sensor' } },
        { id: 'rule_thresh', type: 'threshold', config: { operator: '>', threshold: 80 } },
        { id: 'action_sms', type: 'smsAlert', config: { recipient: '+15550199' } },
      ],
      edges: [
        { id: 'e1', source: 'src', target: 'rule_thresh' },
        { id: 'e2', source: 'rule_thresh', target: 'action_sms' },
      ],
    });

    const evalRes = await streamService.handleLiveTelemetry({
      sensorId: 'dup-sensor',
      value: 95,
    });

    // Must execute exactly ONCE (1 alert, not 2 or 3!)
    assert.equal(evalRes.matchedWorkflows, 1);
    assert.equal(evalRes.alerts.length, 1);
  });

  // --------------------------------------------------------------------------
  // 8. End-to-End WebSocket Sequential Ordering & Reproducible Sequence Check
  // --------------------------------------------------------------------------
  describe('End-to-End WebSocket Continuous Evaluation & Ordering', () => {
    let httpServer;
    let wsUrl;
    let liveStream;
    let liveRules;

    before(async () => {
      liveStream = new TelemetryStreamService();
      liveRules = new RuleExecutionService({
        streamService: liveStream,
        workflowRepo,
      });

      await new Promise((resolve) => {
        httpServer = app.listen(0, () => {
          const { port } = httpServer.address();
          wsUrl = `ws://127.0.0.1:${port}/ws/telemetry`;
          resolve();
        });
      });

      attachWebSocketGateway(httpServer, {
        streamService: liveStream,
        heartbeatIntervalMs: 0,
      });
    });

    after(async () => {
      liveRules.stop();
      await closeWebSocketGateway();
      await new Promise((resolve) => httpServer.close(resolve));
    });

    it('preserves strict FIFO ordering for rapid WebSocket telemetry without duplicate rule broadcasts', async () => {
      resetAlertCounter();
      liveRules.registerWorkflow(
        createMovingAvgThresholdWorkflow({
          id: 'wf_ws_day4',
          name: 'WS Reproducible Sequence',
          sensorId: 'ws-day4-turbine',
          windowSize: 3,
          operator: '>',
          threshold: 80,
        })
      );

      const { ws, nextMessage } = await connectWsClient(wsUrl);
      ws.send(JSON.stringify({ type: 'subscribe_workflow', workflowId: 'wf_ws_day4' }));
      await nextMessage(); // subscribed

      // Burst send all 6 values back-to-back without awaiting between sends
      const values = [70, 75, 78, 82, 85, 90];
      for (const value of values) {
        ws.send(
          JSON.stringify({
            type: 'telemetry',
            payload: { sensorId: 'ws-day4-turbine', value },
          })
        );
      }

      // Collect all 6 acks + 2 rule_execution broadcasts (8 frames total)
      const received = [];
      for (let i = 0; i < 8; i++) {
        received.push(await nextMessage());
      }

      const acks = received.filter((f) => f.type === 'telemetry_ack');
      const alerts = received.filter((f) => f.type === 'rule_execution');

      assert.equal(acks.length, 6);
      assert.equal(alerts.length, 2);

      // Verify exact FIFO moving average alert order: 81.67 then 85.67
      assert.ok(Math.abs(alerts[0].movingAverage - 81.6667) < 0.001);
      assert.equal(alerts[0].ruleId, 'rule_thresh');
      assert.equal(alerts[0].actionId, 'action_sms');
      assert.equal(alerts[0].evaluationResult, true);

      assert.ok(Math.abs(alerts[1].movingAverage - 85.6667) < 0.001);

      await closeWsClient(ws);
    });
  });
});
