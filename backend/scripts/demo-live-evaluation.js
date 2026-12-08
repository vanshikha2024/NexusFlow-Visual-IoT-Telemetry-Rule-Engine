/**
 * Reproducible Live Telemetry Evaluation Example (Week 3, Day 4)
 *
 * Demonstrates continuous in-memory RxJS rule evaluation:
 *   Incoming Telemetry -> TelemetryStreamService -> RuleExecutionService -> Compiled RxJS Pipeline
 *
 * Workflow: temperatureSensor (turbine-temp-01) -> movingAverage (windowSize: 3) -> threshold (> 80) -> smsAlert (mock)
 * Input Sequence: [70, 75, 78, 82, 85, 90]
 *
 * Expected Results:
 * - Sample 1 (70): RULE_NOT_MATCHED (window [70] incomplete) -> 0 alerts
 * - Sample 2 (75): RULE_NOT_MATCHED (window [70, 75] incomplete) -> 0 alerts
 * - Sample 3 (78): RULE_NOT_MATCHED (window [70, 75, 78], avg = 74.33 <= 80) -> 0 alerts
 * - Sample 4 (82): RULE_NOT_MATCHED (window [75, 78, 82], avg = 78.33 <= 80) -> 0 alerts
 * - Sample 5 (85): RULE_TRIGGERED   (window [78, 82, 85], avg = 81.67 > 80)  -> Alert #1
 * - Sample 6 (90): RULE_TRIGGERED   (window [82, 85, 90], avg = 85.67 > 80)  -> Alert #2
 *
 * Run with:
 *   node backend/scripts/demo-live-evaluation.js
 */

import { TelemetryStreamService } from '../src/services/telemetryStream.service.js';
import { RuleExecutionService } from '../src/services/ruleExecution.service.js';

const streamService = new TelemetryStreamService();
const ruleService = new RuleExecutionService({ streamService });

const workflow = {
  id: 'wf_demo_turbine',
  name: 'Turbine Moving Average Alert',
  status: 'active',
  nodes: [
    { id: 'temp_src', type: 'temperatureSensor', config: { sensorId: 'turbine-temp-01' } },
    { id: 'ma_3', type: 'movingAverage', config: { windowSize: 3, partialWindow: false } },
    { id: 'thresh_80', type: 'threshold', config: { operator: '>', threshold: 80 } },
    { id: 'sms_mock', type: 'smsAlert', config: { recipient: '+15550199' } },
  ],
  edges: [
    { id: 'e1', source: 'temp_src', target: 'ma_3' },
    { id: 'e2', source: 'ma_3', target: 'thresh_80' },
    { id: 'e3', source: 'thresh_80', target: 'sms_mock' },
  ],
};

const run = async () => {
  const registered = ruleService.registerWorkflow(workflow);
  if (!registered.success) {
    console.error('Failed to register workflow:', registered.errors);
    process.exit(1);
  }

  const samples = [70, 75, 78, 82, 85, 90];
  console.log('=== NexusFlow Week 3 Day 4 Reproducible Live Evaluation Demo ===');

  for (const [idx, val] of samples.entries()) {
    const res = await streamService.handleLiveTelemetry({
      sensorId: 'turbine-temp-01',
      value: val,
      unit: '°C',
      sensorType: 'temperatureSensor',
    });

    const evalInfo = res.evaluations[0];
    if (evalInfo.triggered) {
      const alert = res.alerts[0];
      console.log(
        `Sample ${idx + 1} (${val}°C): [${evalInfo.status}] avg=${alert.movingAverage.toFixed(
          2
        )} -> Alert triggered at ${alert.actionId} (rule=${alert.ruleId}, isMock=${alert.isMock})`
      );
    } else {
      console.log(`Sample ${idx + 1} (${val}°C): [${evalInfo.status}] -> No alert triggered`);
    }
  }

  const summary = ruleService.getActiveWorkflow('wf_demo_turbine');
  console.log('\nWorkflow Runtime Summary:', {
    workflowId: summary.workflowId,
    eventsEvaluated: summary.eventsEvaluated,
    alertsTriggered: summary.alertsTriggered,
    lastEvaluationStatus: summary.lastEvaluationStatus,
  });

  ruleService.stop();
};

run().catch((err) => {
  console.error('Demo failed:', err);
  process.exit(1);
});
