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

const buildLinearAlertWorkflow = ({
  id,
  name = 'Temp Monitor',
  status = 'active',
  sensorId = 'turbine-temp-01',
  windowSize = 3,
  operator = '>',
  threshold = 80,
  sinkType = 'smsAlert',
  sinkId = 'sms_sink',
}) => ({
  id,
  name,
  status,
  version: 1,
  nodes: [
    {
      id: 'temp_src',
      type: 'temperatureSensor',
      config: { sensorId },
    },
    ...(windowSize
      ? [
          {
            id: 'avg_node',
            type: 'movingAverage',
            config: { windowSize, partialWindow: false },
          },
        ]
      : []),
    {
      id: 'thresh_node',
      type: 'threshold',
      config: { operator, threshold },
    },
    {
      id: sinkId,
      type: sinkType,
      config:
        sinkType === 'webhook'
          ? { url: 'https://example.com/hook' }
          : { recipient: '+15550199' },
    },
  ],
  edges: windowSize
    ? [
        { id: 'e1', source: 'temp_src', target: 'avg_node' },
        { id: 'e2', source: 'avg_node', target: 'thresh_node' },
        { id: 'e3', source: 'thresh_node', target: sinkId },
      ]
    : [
        { id: 'e1', source: 'temp_src', target: 'thresh_node' },
        { id: 'e2', source: 'thresh_node', target: sinkId },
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

describe('Week 3 Day 3: RuleExecutionService & Live Telemetry-to-RxJS Pipeline Integration', () => {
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
  // 1. Successful Workflow Lookup & Activation
  // --------------------------------------------------------------------------
  describe('Workflow Lookup & Registry Management', () => {
    it('looks up a saved workflow by ID, compiles it, and registers it in memory', async () => {
      const saved = await workflowRepo.createWorkflow(
        buildLinearAlertWorkflow({
          id: 'wf_lookup_1',
          name: 'Boiler Safety Flow',
          sensorId: 'boiler-sensor-01',
        })
      );

      const res = await ruleService.activateWorkflowById(saved.id);
      assert.equal(res.success, true);
      assert.equal(res.workflowId, saved.id);
      assert.equal(res.workflowName, 'Boiler Safety Flow');
      assert.deepEqual(res.sensorIds, ['boiler-sensor-01']);

      const active = ruleService.getActiveWorkflow(saved.id);
      assert.ok(active);
      assert.equal(active.eventsEvaluated, 0);
      assert.equal(ruleService.listActiveWorkflows().length, 1);
    });

    it('loads only active workflows on startup via loadActiveWorkflows()', async () => {
      await workflowRepo.createWorkflow(
        buildLinearAlertWorkflow({
          name: 'Active Flow 1',
          status: 'active',
          sensorId: 'sensor-a',
        })
      );
      await workflowRepo.createWorkflow(
        buildLinearAlertWorkflow({
          name: 'Draft Flow 2',
          status: 'draft',
          sensorId: 'sensor-b',
        })
      );

      const loadResult = await ruleService.loadActiveWorkflows();
      assert.equal(loadResult.loaded, 1);
      assert.equal(loadResult.failed, 0);
      assert.equal(ruleService.listActiveWorkflows().length, 1);
      assert.equal(ruleService.listActiveWorkflows()[0].workflowName, 'Active Flow 1');
    });
  });

  // --------------------------------------------------------------------------
  // 2. Successful Telemetry-to-Pipeline Delivery
  // --------------------------------------------------------------------------
  describe('Live Telemetry-to-Pipeline Delivery', () => {
    it('delivers live TelemetryEvents into compiled RxJS sliding-window pipeline and emits RuleExecutionResults', async () => {
      const wf = buildLinearAlertWorkflow({
        id: 'wf_turbine_ma',
        name: 'Turbine Overheat Moving Average',
        sensorId: 'turbine-temp-01',
        windowSize: 3,
        operator: '>',
        threshold: 80,
      });

      const reg = ruleService.registerWorkflow(wf);
      assert.equal(reg.success, true);

      const streamedResults = [];
      const sub = ruleService
        .getExecutionResultsStream()
        .subscribe((r) => streamedResults.push(r));

      const sequence = [70, 75, 78, 82, 85, 90];
      const allDispatchOutputs = [];

      for (const value of sequence) {
        const res = await streamService.handleLiveTelemetry({
          sensorId: 'turbine-temp-01',
          value,
          unit: '°C',
          sensorType: 'temperatureSensor',
        });
        assert.equal(res.accepted, true);
        assert.equal(res.matchedWorkflows, 1);
        allDispatchOutputs.push(res);
      }

      // Samples 1..4 should not trigger alerts; samples 5 (avg 81.67) and 6 (avg 85.67) trigger 1 alert each
      assert.equal(allDispatchOutputs[0].alerts.length, 0);
      assert.equal(allDispatchOutputs[1].alerts.length, 0);
      assert.equal(allDispatchOutputs[2].alerts.length, 0);
      assert.equal(allDispatchOutputs[3].alerts.length, 0);
      assert.equal(allDispatchOutputs[4].alerts.length, 1);
      assert.equal(allDispatchOutputs[5].alerts.length, 1);

      assert.equal(streamedResults.length, 2);
      const alert1 = streamedResults[0];
      assert.equal(alert1.workflowId, 'wf_turbine_ma');
      assert.equal(alert1.workflowName, 'Turbine Overheat Moving Average');
      assert.equal(alert1.nodeId, 'sms_sink');
      assert.equal(alert1.nodeType, 'smsAlert');
      assert.equal(alert1.sensorId, 'turbine-temp-01');
      assert.equal(alert1.status, 'DISPATCHED_MOCK');
      assert.equal(alert1.isMock, true);
      assert.ok(Math.abs(alert1.movingAverage - 81.6667) < 0.001);
      assert.deepEqual(alert1.condition, {
        operator: '>',
        threshold: 80,
        actualValue: alert1.movingAverage,
      });

      const alert2 = streamedResults[1];
      assert.ok(Math.abs(alert2.movingAverage - 85.6667) < 0.001);

      const meta = ruleService.getActiveWorkflow('wf_turbine_ma');
      assert.equal(meta.eventsEvaluated, 6);
      assert.equal(meta.alertsTriggered, 2);

      sub.unsubscribe();
    });
  });

  // --------------------------------------------------------------------------
  // 3. Unknown Workflow & Unknown Source/Device Handling
  // --------------------------------------------------------------------------
  describe('Unknown Workflow & Unknown Source Isolation', () => {
    it('handles lookup/activation of an unknown workflow ID safely without throwing', async () => {
      const res = await ruleService.activateWorkflowById('non_existent_wf_999');
      assert.equal(res.success, false);
      assert.equal(res.code, 'WORKFLOW_NOT_FOUND');
      assert.equal(ruleService.getStats().totalUnknownWorkflows, 1);
      assert.equal(ruleService.listActiveWorkflows().length, 0);
    });

    it('handles telemetry targeting an unknown workflow ID safely', async () => {
      ruleService.registerWorkflow(
        buildLinearAlertWorkflow({
          id: 'wf_known',
          sensorId: 'sensor-1',
          windowSize: null,
          threshold: 50,
        })
      );

      const res = await streamService.handleLiveTelemetry(
        { sensorId: 'sensor-1', value: 99 },
        { workflowId: 'unknown_wf_id' }
      );

      assert.equal(res.accepted, true);
      assert.equal(res.matchedWorkflows, 0);
      assert.equal(res.alerts.length, 0);
      assert.equal(ruleService.getStats().totalUnknownWorkflows, 1);
    });

    it('handles unknown telemetry source/device safely without crashing or hitting other workflows', async () => {
      ruleService.registerWorkflow(
        buildLinearAlertWorkflow({
          id: 'wf_only_turbine',
          sensorId: 'turbine-01',
          windowSize: null,
          threshold: 50,
        })
      );

      const res = await streamService.handleLiveTelemetry({
        sensorId: 'unknown-device-xyz',
        value: 500,
      });

      assert.equal(res.accepted, true);
      assert.equal(res.matchedWorkflows, 0);
      assert.equal(res.alerts.length, 0);
      assert.equal(ruleService.getStats().totalUnknownSources, 1);
      assert.equal(ruleService.getActiveWorkflow('wf_only_turbine').eventsEvaluated, 0);
    });
  });

  // --------------------------------------------------------------------------
  // 4. Pipeline Compilation Failure Handling
  // --------------------------------------------------------------------------
  describe('Pipeline Compilation Failure Resilience', () => {
    it('rejects cyclic or misconfigured workflows without registering broken state or crashing', () => {
      const cyclicWorkflow = {
        id: 'wf_broken_cycle',
        name: 'Broken Cycle',
        nodes: [
          { id: 's1', type: 'temperatureSensor', config: { sensorId: 'temp-1' } },
          { id: 't1', type: 'threshold', config: { operator: '>', threshold: 80 } },
          { id: 'a1', type: 'smsAlert', config: { recipient: '+1555' } },
        ],
        edges: [
          { id: 'e1', source: 's1', target: 't1' },
          { id: 'e2', source: 't1', target: 's1' }, // Cycle back to source
          { id: 'e3', source: 't1', target: 'a1' },
        ],
      };

      const resCycle = ruleService.registerWorkflow(cyclicWorkflow);
      assert.equal(resCycle.success, false);
      assert.ok(resCycle.errors.length > 0);
      assert.equal(ruleService.getActiveWorkflow('wf_broken_cycle'), null);

      const missingConfigWorkflow = {
        id: 'wf_missing_cfg',
        name: 'Missing Config',
        nodes: [
          { id: 's1', type: 'temperatureSensor', config: {} }, // missing sensorId
          { id: 'a1', type: 'smsAlert', config: { recipient: '+1555' } },
        ],
        edges: [{ id: 'e1', source: 's1', target: 'a1' }],
      };

      const resCfg = ruleService.registerWorkflow(missingConfigWorkflow);
      assert.equal(resCfg.success, false);
      assert.ok(resCfg.errors.some((e) => e.code === 'INVALID_NODE_CONFIG'));

      const resMalformed = ruleService.registerWorkflow('{not valid json');
      assert.equal(resMalformed.success, false);
      assert.equal(ruleService.getStats().totalCompilationFailures, 3);
      assert.equal(ruleService.listActiveWorkflows().length, 0);
    });
  });

  // --------------------------------------------------------------------------
  // 5. Multiple Workflows & Source-Specific Routing
  // --------------------------------------------------------------------------
  describe('Multi-Workflow Routing & Device Isolation', () => {
    it('routes telemetry strictly to workflows configured for that sensor and supports multiple subscribers', async () => {
      // wf_A & wf_B listen to sensor-alpha; wf_C listens to sensor-beta
      ruleService.registerWorkflow(
        buildLinearAlertWorkflow({
          id: 'wf_A',
          name: 'Alpha > 50 SMS',
          sensorId: 'sensor-alpha',
          windowSize: null,
          threshold: 50,
          sinkType: 'smsAlert',
          sinkId: 'sms_A',
        })
      );
      ruleService.registerWorkflow(
        buildLinearAlertWorkflow({
          id: 'wf_B',
          name: 'Alpha > 80 Webhook',
          sensorId: 'sensor-alpha',
          windowSize: null,
          threshold: 80,
          sinkType: 'webhook',
          sinkId: 'hook_B',
        })
      );
      ruleService.registerWorkflow(
        buildLinearAlertWorkflow({
          id: 'wf_C',
          name: 'Beta > 10 SMS',
          sensorId: 'sensor-beta',
          windowSize: null,
          threshold: 10,
          sinkType: 'smsAlert',
          sinkId: 'sms_C',
        })
      );

      // 1. Feed sensor-alpha = 60 -> hits wf_A & wf_B, triggers only wf_A; wf_C untouched
      const res1 = await streamService.handleLiveTelemetry({
        sensorId: 'sensor-alpha',
        value: 60,
      });
      assert.equal(res1.matchedWorkflows, 2);
      assert.equal(res1.alerts.length, 1);
      assert.equal(res1.alerts[0].workflowId, 'wf_A');
      assert.equal(res1.alerts[0].nodeId, 'sms_A');
      assert.equal(ruleService.getActiveWorkflow('wf_C').eventsEvaluated, 0);

      // 2. Feed sensor-alpha = 90 -> hits wf_A & wf_B, triggers both
      const res2 = await streamService.handleLiveTelemetry({
        sensorId: 'sensor-alpha',
        value: 90,
      });
      assert.equal(res2.matchedWorkflows, 2);
      assert.equal(res2.alerts.length, 2);
      const alertWfIds = res2.alerts.map((a) => a.workflowId).sort();
      assert.deepEqual(alertWfIds, ['wf_A', 'wf_B']);

      // 3. Feed sensor-beta = 25 -> hits ONLY wf_C
      const res3 = await streamService.handleLiveTelemetry({
        sensorId: 'sensor-beta',
        value: 25,
      });
      assert.equal(res3.matchedWorkflows, 1);
      assert.equal(res3.alerts.length, 1);
      assert.equal(res3.alerts[0].workflowId, 'wf_C');
      assert.equal(res3.alerts[0].nodeId, 'sms_C');

      // 4. Deactivate wf_A -> sensor-alpha now routes only to wf_B
      assert.equal(ruleService.deactivateWorkflow('wf_A'), true);
      const res4 = await streamService.handleLiveTelemetry({
        sensorId: 'sensor-alpha',
        value: 95,
      });
      assert.equal(res4.matchedWorkflows, 1);
      assert.equal(res4.alerts.length, 1);
      assert.equal(res4.alerts[0].workflowId, 'wf_B');
    });

    it('synchronizes workflow lifecycle on update and status change', () => {
      const wf = buildLinearAlertWorkflow({
        id: 'wf_sync',
        status: 'active',
        sensorId: 'sync-sensor-1',
        windowSize: null,
        threshold: 50,
      });

      const sync1 = ruleService.syncWorkflowLifecycle(wf, 'upsert');
      assert.equal(sync1.active, true);
      assert.deepEqual(sync1.sensorIds, ['sync-sensor-1']);

      // Update sensorId and verify old sensor index is cleared
      const updatedWf = buildLinearAlertWorkflow({
        id: 'wf_sync',
        status: 'active',
        sensorId: 'sync-sensor-2',
        windowSize: null,
        threshold: 50,
      });
      const sync2 = ruleService.syncWorkflowLifecycle(updatedWf, 'upsert');
      assert.equal(sync2.active, true);
      assert.deepEqual(sync2.sensorIds, ['sync-sensor-2']);
      assert.equal(ruleService.sensorIndex.has('sync-sensor-1'), false);

      // Pause workflow -> deactivates cleanly
      const sync3 = ruleService.syncWorkflowLifecycle({ ...updatedWf, status: 'paused' }, 'upsert');
      assert.equal(sync3.active, false);
      assert.equal(ruleService.getActiveWorkflow('wf_sync'), null);
    });
  });

  // --------------------------------------------------------------------------
  // 6. End-to-End WebSocket -> StreamService -> RuleExecutionService -> Broadcast
  // --------------------------------------------------------------------------
  describe('End-to-End WebSocket Live Rule Execution Flow', () => {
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

    it('processes live WebSocket telemetry through compiled RxJS pipeline and broadcasts rule_execution frame', async () => {
      resetAlertCounter();
      liveRules.registerWorkflow(
        buildLinearAlertWorkflow({
          id: 'wf_ws_live',
          name: 'WS Live Temp Monitor',
          sensorId: 'ws-turbine-01',
          windowSize: 3,
          operator: '>',
          threshold: 80,
          sinkId: 'ws_sms_node',
        })
      );

      const { ws, greeting, nextMessage } = await connectWsClient(wsUrl);
      assert.equal(greeting.type, 'connected');

      ws.send(JSON.stringify({ type: 'subscribe_workflow', workflowId: 'wf_ws_live' }));
      const subAck = await nextMessage();
      assert.equal(subAck.type, 'subscribed');

      // Send 5 samples: [70, 75, 78, 82, 85] -> sample 5 crosses avg > 80 (81.67)
      const samples = [70, 75, 78, 82, 85];
      for (let i = 0; i < samples.length; i++) {
        ws.send(
          JSON.stringify({
            type: 'telemetry',
            payload: { sensorId: 'ws-turbine-01', value: samples[i], unit: '°C' },
          })
        );
        const ack = await nextMessage();
        assert.equal(ack.type, 'telemetry_ack');
        assert.equal(ack.sensorId, 'ws-turbine-01');
        assert.equal(ack.matchedWorkflows, 1);
      }

      // 5th sample triggers rule_execution broadcast immediately after telemetry_ack
      const ruleEvent = await nextMessage();
      assert.equal(ruleEvent.type, 'rule_execution');
      assert.equal(ruleEvent.workflowId, 'wf_ws_live');
      assert.equal(ruleEvent.nodeId, 'ws_sms_node');
      assert.equal(ruleEvent.sensorId, 'ws-turbine-01');
      assert.equal(ruleEvent.status, 'DISPATCHED_MOCK');
      assert.ok(Math.abs(ruleEvent.movingAverage - 81.6667) < 0.001);

      // Unknown source over WebSocket still succeeds cleanly without crashing server
      ws.send(
        JSON.stringify({
          type: 'telemetry',
          payload: { sensorId: 'unsubscribed-device', value: 999 },
        })
      );
      const unknownAck = await nextMessage();
      assert.equal(unknownAck.type, 'telemetry_ack');
      assert.equal(unknownAck.matchedWorkflows, 0);

      await closeWsClient(ws);
    });
  });
});
