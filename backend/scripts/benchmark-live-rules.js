/**
 * NexusFlow Week 3 Day 5 – Sustained Live WebSocket + RxJS Rule Evaluation Benchmark
 *
 * Measures real observed behavior across the complete live pipeline:
 *   WebSocket Telemetry -> TelemetryStreamService -> RuleExecutionService -> RxJS Pipelines -> rule_execution Broadcast
 *
 * Run with:
 *   npm run benchmark:live
 */

import os from 'node:os';
import process from 'node:process';
import WebSocket from 'ws';
import app from '../src/app.js';
import { telemetryStreamService } from '../src/services/telemetryStream.service.js';
import { ruleExecutionService } from '../src/services/ruleExecution.service.js';
import {
  attachWebSocketGateway,
  closeWebSocketGateway,
} from '../src/websocket/index.js';
import { logger } from '../src/utils/logger.js';

const percentile = (sorted, p) => {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1
  );
  return Number(sorted[idx].toFixed(3));
};

const connectWs = (url) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });

const closeWs = (ws) =>
  new Promise((resolve) => {
    if (!ws || ws.readyState === WebSocket.CLOSED) return resolve();
    ws.once('close', () => resolve());
    ws.close();
  });

const runBenchmark = async () => {
  // Silence verbose INFO logs during throughput benchmark
  process.env.LOG_LEVEL = 'error';

  telemetryStreamService.resetStats();
  ruleExecutionService.disposeAll();
  ruleExecutionService.attachToStream();

  const workflows = [
    {
      id: 'bench_wf_1',
      name: 'Turbine MA(5) > 80',
      nodes: [
        { id: 's1', type: 'temperatureSensor', config: { sensorId: 'bench-turbine-01' } },
        { id: 'ma1', type: 'movingAverage', config: { windowSize: 5, partialWindow: false } },
        { id: 't1', type: 'threshold', config: { operator: '>', threshold: 80 } },
        { id: 'a1', type: 'smsAlert', config: { recipient: '+15550101' } },
      ],
      edges: [
        { id: 'e1', source: 's1', target: 'ma1' },
        { id: 'e2', source: 'ma1', target: 't1' },
        { id: 'e3', source: 't1', target: 'a1' },
      ],
    },
    {
      id: 'bench_wf_2',
      name: 'Turbine Spike > 92',
      nodes: [
        { id: 's1', type: 'temperatureSensor', config: { sensorId: 'bench-turbine-01' } },
        { id: 't2', type: 'threshold', config: { operator: '>', threshold: 92 } },
        { id: 'a2', type: 'webhook', config: { url: 'https://example.com/spike' } },
      ],
      edges: [
        { id: 'e1', source: 's1', target: 't2' },
        { id: 'e2', source: 't2', target: 'a2' },
      ],
    },
    {
      id: 'bench_wf_3',
      name: 'Boiler Pressure > 115',
      nodes: [
        { id: 's2', type: 'pressureSensor', config: { sensorId: 'bench-boiler-02' } },
        { id: 't3', type: 'threshold', config: { operator: '>', threshold: 115 } },
        { id: 'a3', type: 'smsAlert', config: { recipient: '+15550102' } },
      ],
      edges: [
        { id: 'e1', source: 's2', target: 't3' },
        { id: 'e2', source: 't3', target: 'a3' },
      ],
    },
    {
      id: 'bench_wf_4',
      name: 'Compressor Vibration >= 45',
      nodes: [
        { id: 's3', type: 'vibrationSensor', config: { sensorId: 'bench-comp-03' } },
        { id: 't4', type: 'threshold', config: { operator: '>=', threshold: 45 } },
        { id: 'a4', type: 'smsAlert', config: { recipient: '+15550103' } },
      ],
      edges: [
        { id: 'e1', source: 's3', target: 't4' },
        { id: 'e2', source: 't4', target: 'a4' },
      ],
    },
  ];

  for (const wf of workflows) {
    ruleExecutionService.registerWorkflow(wf, { maxHistory: 200 });
  }

  let httpServer;
  let wsUrl;

  await new Promise((resolve) => {
    httpServer = app.listen(0, () => {
      const { port } = httpServer.address();
      wsUrl = `ws://127.0.0.1:${port}/ws/telemetry`;
      resolve();
    });
  });

  const gateway = attachWebSocketGateway(httpServer, {
    streamService: telemetryStreamService,
    heartbeatIntervalMs: 0,
  });

  const MESSAGES_PER_DEVICE = 500;
  const DEVICE_CONFIGS = [
    { sensorId: 'bench-turbine-01', values: [72, 76, 82, 88, 95] }, // 500 msgs -> 1000 evals across wf1+wf2
    { sensorId: 'bench-boiler-02', values: [105, 122] }, // 500 msgs -> 500 evals, 250 alerts
    { sensorId: 'bench-comp-03', values: [30, 50] }, // 500 msgs -> 500 evals, 250 alerts
    { sensorId: 'bench-humidity-04', values: [52, 54] }, // 500 msgs -> unsubscribed device (0 evals)
  ];
  const TOTAL_MESSAGES = MESSAGES_PER_DEVICE * DEVICE_CONFIGS.length; // 2,000 messages

  const listener = await connectWs(wsUrl);
  let broadcastAlertsReceived = 0;
  listener.on('message', (raw) => {
    const frame = JSON.parse(raw.toString('utf8'));
    if (frame.type === 'rule_execution') {
      broadcastAlertsReceived += 1;
    }
  });

  const deviceSockets = await Promise.all(
    DEVICE_CONFIGS.map(() => connectWs(wsUrl))
  );

  // Allow initial greetings to flush before starting timed burst
  await new Promise((r) => setTimeout(r, 30));

  const memBefore = process.memoryUsage();
  let peakHeapUsed = memBefore.heapUsed;
  let peakRss = memBefore.rss;

  const latenciesMs = [];
  const startNs = process.hrtime.bigint();

  await Promise.all(
    DEVICE_CONFIGS.map(
      (cfg, devIdx) =>
        new Promise((resolve, reject) => {
          const ws = deviceSockets[devIdx];
          let idx = 0;
          let sentAtNs = 0n;

          const sendNext = () => {
            if (idx >= MESSAGES_PER_DEVICE) {
              return resolve();
            }
            const value = cfg.values[idx % cfg.values.length];
            idx += 1;
            sentAtNs = process.hrtime.bigint();
            ws.send(
              JSON.stringify({
                type: 'telemetry',
                payload: { sensorId: cfg.sensorId, value },
              })
            );
          };

          ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString('utf8'));
            if (msg.type === 'telemetry_ack') {
              const dtMs = Number(process.hrtime.bigint() - sentAtNs) / 1e6;
              latenciesMs.push(dtMs);

              const currentMem = process.memoryUsage();
              if (currentMem.heapUsed > peakHeapUsed) peakHeapUsed = currentMem.heapUsed;
              if (currentMem.rss > peakRss) peakRss = currentMem.rss;

              sendNext();
            } else if (msg.type === 'error') {
              reject(new Error(`WS error during benchmark: ${msg.message}`));
            }
          });

          sendNext();
        })
    )
  );

  const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
  await new Promise((r) => setTimeout(r, 30));
  const memAfter = process.memoryUsage();

  latenciesMs.sort((a, b) => a - b);
  const avgLatency =
    latenciesMs.reduce((sum, x) => sum + x, 0) / latenciesMs.length;

  const streamStats = telemetryStreamService.getStats();
  const ruleStats = ruleExecutionService.getStats();
  const gwStats = gateway.getStats();

  const summary = {
    environment: {
      nodeVersion: process.version,
      platform: `${os.type()} ${os.release()} (${os.arch()})`,
      cpuModel: os.cpus()[0]?.model || 'Unknown',
      cpuCores: os.cpus().length,
    },
    workload: {
      totalMessagesSent: TOTAL_MESSAGES,
      concurrentDevices: DEVICE_CONFIGS.length,
      activeWorkflows: ruleStats.activeWorkflowCount,
    },
    results: {
      telemetryEventsReceived: streamStats.totalAccepted,
      ruleEvaluationsCompleted: ruleStats.totalMatchedDeliveries,
      ruleTriggersGenerated: ruleStats.totalAlertsTriggered,
      broadcastFramesReceived: broadcastAlertsReceived,
      processingErrors:
        streamStats.totalRejected +
        ruleStats.totalRuntimeErrors +
        gwStats.totalValidationErrors +
        gwStats.totalSocketErrors,
    },
    performance: {
      durationMs: Number(elapsedMs.toFixed(2)),
      telemetryThroughputPerSec: Number(
        (streamStats.totalAccepted / (elapsedMs / 1000)).toFixed(2)
      ),
      ruleEvaluationsPerSec: Number(
        (ruleStats.totalMatchedDeliveries / (elapsedMs / 1000)).toFixed(2)
      ),
      latencyMs: {
        min: Number(latenciesMs[0].toFixed(3)),
        avg: Number(avgLatency.toFixed(3)),
        p50: percentile(latenciesMs, 50),
        p95: percentile(latenciesMs, 95),
        p99: percentile(latenciesMs, 99),
        max: Number(latenciesMs[latenciesMs.length - 1].toFixed(3)),
      },
    },
    memoryMB: {
      heapBefore: Number((memBefore.heapUsed / 1024 / 1024).toFixed(2)),
      heapPeak: Number((peakHeapUsed / 1024 / 1024).toFixed(2)),
      heapAfter: Number((memAfter.heapUsed / 1024 / 1024).toFixed(2)),
      rssBefore: Number((memBefore.rss / 1024 / 1024).toFixed(2)),
      rssPeak: Number((peakRss / 1024 / 1024).toFixed(2)),
      rssAfter: Number((memAfter.rss / 1024 / 1024).toFixed(2)),
    },
  };

  console.log('\n=== NEXUSFLOW WEEK 3 LIVE RULE EXECUTION BENCHMARK ===');
  console.log(JSON.stringify(summary, null, 2));

  await Promise.all([...deviceSockets.map(closeWs), closeWs(listener)]);
  ruleExecutionService.stop();
  await closeWebSocketGateway();
  await new Promise((resolve) => httpServer.close(resolve));
};

runBenchmark().catch((err) => {
  logger.error('Live rule benchmark failed:', err);
  process.exit(1);
});
