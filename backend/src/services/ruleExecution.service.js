import { Subject } from 'rxjs';
import { defaultCompiler } from '../compiler/index.js';
import { ExecutionContext } from '../compiler/executionContext.js';
import { workflowRepository } from '../repositories/workflow.repository.js';
import { telemetryStreamService } from './telemetryStream.service.js';
import { isConnected } from '../config/db.js';
import { logger } from '../utils/logger.js';
import { executionHistoryRepository } from '../repositories/executionHistory.repository.js';

/**
 * Extracts unique sensor/device identifiers configured on a compiled workflow's source nodes.
 * Reuses existing React Flow node fields (config.sensorId, config.deviceId, data.sensorId, id).
 *
 * @param {Object} plan - Execution plan produced by NexusFlowLogicCompiler / GraphDependencyResolver
 * @returns {Set<string>}
 */
export const extractPlanSensorIds = (plan) => {
  const sensorIds = new Set();
  if (!plan || !Array.isArray(plan.sources)) {
    return sensorIds;
  }

  for (const sourceNode of plan.sources) {
    const rawId =
      sourceNode.config?.sensorId ||
      sourceNode.config?.deviceId ||
      sourceNode.data?.sensorId ||
      sourceNode.data?.deviceId ||
      sourceNode.id;

    if (typeof rawId === 'string' && rawId.trim() !== '') {
      sensorIds.add(rawId.trim());
    }
  }

  return sensorIds;
};

/**
 * Rule Execution Service (Week 3, Day 3)
 *
 * Connects incoming live telemetry (via TelemetryStreamService) to dynamically
 * compiled RxJS Observable pipelines (via NexusFlowLogicCompiler).
 *
 * Responsibilities:
 * - Maintain an in-memory registry of active compiled workflow pipelines.
 * - Maintain an O(1) sensorId -> Set<workflowId> routing index.
 * - Route each incoming TelemetryEvent strictly to workflows consuming that sensorId.
 * - Feed events into each pipeline's ExecutionContext in the format expected by RxJS operators.
 * - Collect RuleExecutionResult outputs safely without crashing on missing workflows,
 *   unknown sources, or compilation errors.
 */
export class RuleExecutionService {
  /**
   * @param {Object} [options={}]
   * @param {import('../compiler/logicCompiler.js').NexusFlowLogicCompiler} [options.compiler]
   * @param {import('../repositories/workflow.repository.js').WorkflowRepository} [options.workflowRepo]
   * @param {import('./telemetryStream.service.js').TelemetryStreamService} [options.streamService]
   * @param {string} [options.evaluatorId='rule-execution-service']
   * @param {boolean} [options.autoRegister=true]
   */
  constructor(options = {}) {
    this.compiler = options.compiler || defaultCompiler;
    this.workflowRepo = options.workflowRepo || workflowRepository;
    this.streamService = options.streamService || telemetryStreamService;
    this.evaluatorId = options.evaluatorId || 'rule-execution-service';

    // In-memory registry: workflowId -> RuntimePipelineEntry
    this.activePipelines = new Map();
    // Routing index: sensorId -> Set<workflowId>
    this.sensorIndex = new Map();
    // Reactive stream of triggered RuleExecutionResult events
    this.executionResults$ = new Subject();

    this.stats = {
      totalEvaluations: 0,
      totalMatchedDeliveries: 0,
      totalAlertsTriggered: 0,
      totalCompilationFailures: 0,
      totalUnknownWorkflows: 0,
      totalUnknownSources: 0,
      totalRuntimeErrors: 0,
    };

    if (options.autoRegister !== false && this.streamService) {
      this.attachToStream();
    }
  }

  /**
   * Registers this service as the live rule evaluator on TelemetryStreamService.
   */
  attachToStream() {
    if (!this.streamService) return;
    this.streamService.registerRuleEvaluator(this.evaluatorId, (event, meta) =>
      this.evaluateTelemetry(event, meta)
    );
  }

  /**
   * Unregisters from TelemetryStreamService and disposes all active compiled pipelines.
   */
  stop() {
    if (this.streamService) {
      this.streamService.unregisterRuleEvaluator(this.evaluatorId);
    }
    this.disposeAll();
  }

  /**
   * Exposes an Observable of triggered RuleExecutionResult objects.
   *
   * @returns {import('rxjs').Observable<Object>}
   */
  getExecutionResultsStream() {
    return this.executionResults$.asObservable();
  }

  /**
   * Compiles and registers a workflow object/JSON in the in-memory runtime registry.
   * Reuses NexusFlowLogicCompiler without modifying or duplicating compiler logic.
   *
   * @param {Object|string} workflowInput
   * @param {Object} [options={}]
   * @returns {{
   *   success: boolean,
   *   workflowId: string|null,
   *   workflowName?: string,
   *   sensorIds?: Array<string>,
   *   plan?: Object,
   *   errors?: Array<Object>,
   *   warnings?: Array<Object>
   * }}
   */
  registerWorkflow(workflowInput, options = {}) {
    if (!workflowInput || (typeof workflowInput !== 'object' && typeof workflowInput !== 'string')) {
      this.stats.totalCompilationFailures += 1;
      return {
        success: false,
        workflowId: options.workflowId || null,
        errors: [
          {
            code: 'INVALID_WORKFLOW_INPUT',
            message: 'Workflow input must be a valid workflow object or JSON string.',
          },
        ],
      };
    }

    let parsedObj = workflowInput;
    if (typeof workflowInput === 'string') {
      try {
        parsedObj = JSON.parse(workflowInput);
      } catch (err) {
        this.stats.totalCompilationFailures += 1;
        return {
          success: false,
          workflowId: options.workflowId || null,
          errors: [
            {
              code: 'INVALID_JSON',
              message: `Malformed workflow JSON: ${err.message}`,
            },
          ],
        };
      }
    }

    const workflowId =
      options.workflowId ||
      parsedObj.id ||
      parsedObj._id?.toString?.() ||
      `wf_runtime_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const workflowName = options.workflowName || parsedObj.name || 'Workflow';

    // Avoid recreating active subscription if caller requested idempotent activation
    if (options.ifNotActive === true && this.activePipelines.has(workflowId)) {
      const existing = this.activePipelines.get(workflowId);
      const hasClosedSub = existing.compiled?.context?.subscriptions?.some((s) => s.closed);
      if (existing.compiled?.context && !existing.compiled.context.isDisposed && !hasClosedSub) {
        return {
          success: true,
          alreadyActive: true,
          workflowId,
          workflowName: existing.workflowName,
          sensorIds: Array.from(existing.sensorIds),
          plan: existing.compiled.plan,
          warnings: [],
        };
      }
    }

    const pendingAlerts = [];
    const executionContext = new ExecutionContext({
      maxHistory: typeof options.maxHistory === 'number' ? options.maxHistory : 200,
      onAlert: (alert) => pendingAlerts.push(alert),
    });
    let compiled;

    try {
      compiled = this.compiler.compile(parsedObj, {
        workflowId,
        workflowName,
        context: executionContext,
        strategy: options.strategy,
      });
    } catch (err) {
      executionContext.dispose();
      this.stats.totalCompilationFailures += 1;
      logger.error(`Unexpected compilation crash for workflow "${workflowId}": ${err.message}`);
      return {
        success: false,
        workflowId,
        errors: [{ code: 'COMPILER_EXCEPTION', message: err.message }],
      };
    }

    if (!compiled || !compiled.success) {
      executionContext.dispose();
      this.stats.totalCompilationFailures += 1;
      logger.warn(
        `Workflow "${workflowId}" failed compilation: ${(compiled?.errors || [])
          .map((e) => e.message)
          .join('; ')}`
      );
      return {
        success: false,
        workflowId,
        errors: compiled?.errors || [{ code: 'COMPILATION_FAILED', message: 'Workflow compilation failed.' }],
        warnings: compiled?.warnings || [],
      };
    }

    // If re-registering an existing workflow ID, cleanly dispose its prior pipeline first
    if (this.activePipelines.has(workflowId)) {
      this.deactivateWorkflow(workflowId);
    }

    const sensorIds = extractPlanSensorIds(compiled.plan);

    const entry = {
      workflowId,
      workflowName: compiled.workflowName || workflowName,
      version: parsedObj.version || 1,
      status: parsedObj.status || 'active',
      workflow: parsedObj,
      compiled,
      pendingAlerts,
      sensorIds,
      registeredAt: new Date().toISOString(),
      lastEvaluatedAt: null,
      lastEvaluationStatus: null,
      eventsEvaluated: 0,
      alertsTriggered: 0,
    };

    this.activePipelines.set(workflowId, entry);

    for (const sensorId of sensorIds) {
      if (!this.sensorIndex.has(sensorId)) {
        this.sensorIndex.set(sensorId, new Set());
      }
      this.sensorIndex.get(sensorId).add(workflowId);
    }

    logger.info(
      `Registered active RxJS pipeline for workflow "${entry.workflowName}" (ID: ${workflowId}, sensors: [${Array.from(
        sensorIds
      ).join(', ')}])`
    );

    return {
      success: true,
      workflowId,
      workflowName: entry.workflowName,
      sensorIds: Array.from(sensorIds),
      plan: compiled.plan,
      warnings: compiled.warnings || [],
    };
  }

  /**
   * Looks up a saved workflow from the workflow repository by ID, compiles it,
   * and activates it in the in-memory runtime registry.
   *
   * @param {string} workflowId
   * @param {Object} [options={}]
   * @returns {Promise<Object>}
   */
  async activateWorkflowById(workflowId, options = {}) {
    if (!workflowId || typeof workflowId !== 'string' || workflowId.trim() === '') {
      this.stats.totalUnknownWorkflows += 1;
      return {
        success: false,
        code: 'INVALID_WORKFLOW_ID',
        message: 'workflowId must be a non-empty string.',
      };
    }

    const cleanId = workflowId.trim();

    if (options.ifNotActive === true && this.activePipelines.has(cleanId)) {
      const existing = this.activePipelines.get(cleanId);
      const hasClosedSub = existing.compiled?.context?.subscriptions?.some((s) => s.closed);
      if (existing.compiled?.context && !existing.compiled.context.isDisposed && !hasClosedSub) {
        return {
          success: true,
          alreadyActive: true,
          workflowId: cleanId,
          workflowName: existing.workflowName,
          sensorIds: Array.from(existing.sensorIds),
          plan: existing.compiled.plan,
        };
      }
    }

    let workflow;

    try {
      workflow = await this.workflowRepo.findWorkflowById(cleanId);
    } catch (err) {
      logger.warn(`Failed looking up workflow "${cleanId}" from repository: ${err.message}`);
      return {
        success: false,
        workflowId: cleanId,
        code: 'WORKFLOW_LOOKUP_ERROR',
        message: err.message,
      };
    }

    if (!workflow) {
      this.stats.totalUnknownWorkflows += 1;
      logger.warn(`Cannot activate unknown workflow ID: "${cleanId}"`);
      return {
        success: false,
        workflowId: cleanId,
        code: 'WORKFLOW_NOT_FOUND',
        message: `Workflow not found with ID "${cleanId}".`,
      };
    }

    return this.registerWorkflow(workflow, { ...options, workflowId: cleanId });
  }

  /**
   * Deactivates and disposes an active compiled workflow pipeline.
   *
   * @param {string} workflowId
   * @returns {boolean} True if workflow was active and deactivated
   */
  deactivateWorkflow(workflowId) {
    const entry = this.activePipelines.get(workflowId);
    if (!entry) return false;

    for (const sensorId of entry.sensorIds) {
      const wfSet = this.sensorIndex.get(sensorId);
      if (wfSet) {
        wfSet.delete(workflowId);
        if (wfSet.size === 0) {
          this.sensorIndex.delete(sensorId);
        }
      }
    }

    try {
      entry.compiled.dispose();
    } catch (err) {
      logger.warn(`Error disposing pipeline for workflow "${workflowId}": ${err.message}`);
    }

    this.activePipelines.delete(workflowId);
    logger.info(`Deactivated RxJS pipeline for workflow "${workflowId}"`);
    return true;
  }

  /**
   * Explicit lifecycle helper: starts an active pipeline from a saved workflow ID or workflow object.
   *
   * @param {string|Object} workflowOrId
   * @param {Object} [options={}]
   * @returns {Promise<Object>}
   */
  async startWorkflow(workflowOrId, options = {}) {
    if (typeof workflowOrId === 'string') {
      return await this.activateWorkflowById(workflowOrId, options);
    }
    return this.registerWorkflow(workflowOrId, options);
  }

  /**
   * Explicit lifecycle helper: stops and unsubscribes an active compiled workflow pipeline.
   *
   * @param {string} workflowId
   * @returns {{ workflowId: string, stopped: boolean }}
   */
  stopWorkflow(workflowId) {
    const stopped = this.deactivateWorkflow(workflowId);
    return { workflowId, stopped };
  }

  /**
   * Explicit lifecycle helper: atomically compiles and replaces an active workflow pipeline
   * without leaving duplicate subscriptions or dropping the existing pipeline if replacement fails.
   *
   * @param {string|Object} workflowOrId
   * @param {Object} [options={}]
   * @returns {Promise<Object>}
   */
  async replaceWorkflow(workflowOrId, options = {}) {
    if (typeof workflowOrId === 'string') {
      return await this.activateWorkflowById(workflowOrId, {
        ...options,
        ifNotActive: false,
      });
    }
    return this.registerWorkflow(workflowOrId, {
      ...options,
      ifNotActive: false,
    });
  }

  /**
   * Synchronizes in-memory pipeline state when a workflow is created, updated, or deleted.
   * Never throws on compilation failure so workflow saving remains resilient.
   *
   * @param {Object|null} workflow
   * @param {'upsert'|'delete'} [action='upsert']
   * @param {string} [workflowId]
   */
  syncWorkflowLifecycle(workflow, action = 'upsert', workflowId = null) {
    const id = workflowId || workflow?.id || workflow?._id?.toString?.();
    if (!id) return { synced: false };

    if (action === 'delete' || !workflow) {
      const removed = this.deactivateWorkflow(id);
      return { synced: true, active: false, removed };
    }

    if (workflow.status === 'active') {
      const result = this.registerWorkflow(workflow, { workflowId: id });
      if (!result.success) {
        this.deactivateWorkflow(id);
        return { synced: true, active: false, errors: result.errors };
      }
      return { synced: true, active: true, sensorIds: result.sensorIds };
    }

    // Non-active status (draft, paused, completed, archived) -> deactivate if running
    const removed = this.deactivateWorkflow(id);
    return { synced: true, active: false, removed };
  }

  /**
   * Loads and compiles all persisted workflows matching the given status (default: 'active').
   * Safe when database is disconnected during development or mock testing.
   *
   * @param {Object} [options={}]
   * @param {string} [options.status='active']
   * @returns {Promise<{ loaded: number, failed: number, skippedDbUnavailable?: boolean }>}
   */
  async loadActiveWorkflows(options = {}) {
    const status = options.status || 'active';

    // Do not crash if running without live DB and no mock store injected
    if (!this.workflowRepo._mockStore && !isConnected()) {
      logger.debug('Skipping loadActiveWorkflows: MongoDB is not connected.');
      return { loaded: 0, failed: 0, skippedDbUnavailable: true };
    }

    let workflows = [];
    try {
      workflows = await this.workflowRepo.findWorkflows({ status }, { limit: 500 });
    } catch (err) {
      logger.warn(`Failed loading active workflows on startup: ${err.message}`);
      return { loaded: 0, failed: 0, error: err.message };
    }

    let loaded = 0;
    let failed = 0;

    for (const wf of workflows) {
      const res = this.registerWorkflow(wf);
      if (res.success) {
        loaded += 1;
      } else {
        failed += 1;
      }
    }

    logger.info(`Loaded ${loaded} active workflow pipelines (${failed} failed compilation).`);
    return { loaded, failed };
  }

  /**
   * Finds all active compiled pipeline entries configured for a given sensor/device ID.
   *
   * @param {string} sensorId
   * @param {string} [targetWorkflowId] - Optional explicit workflow ID filter
   * @returns {{ entries: Array<Object>, unknownWorkflow: boolean, unknownSource: boolean }}
   */
  findMatchingPipelines(sensorId, targetWorkflowId = null) {
    if (targetWorkflowId) {
      const entry = this.activePipelines.get(targetWorkflowId);
      if (!entry) {
        return { entries: [], unknownWorkflow: true, unknownSource: false };
      }
      if (!sensorId || !entry.sensorIds.has(sensorId)) {
        return { entries: [], unknownWorkflow: false, unknownSource: true };
      }
      return { entries: [entry], unknownWorkflow: false, unknownSource: false };
    }

    if (!sensorId) {
      return { entries: [], unknownWorkflow: false, unknownSource: true };
    }

    const matchingIds = this.sensorIndex.get(sensorId);
    if (!matchingIds || matchingIds.size === 0) {
      return { entries: [], unknownWorkflow: false, unknownSource: true };
    }

    const entries = [];
    for (const wfId of matchingIds) {
      const entry = this.activePipelines.get(wfId);
      if (entry) {
        entries.push(entry);
      }
    }

    return {
      entries,
      unknownWorkflow: false,
      unknownSource: entries.length === 0,
    };
  }

  /**
   * Counts total recorded operator/sink errors currently stored in an ExecutionContext.
   *
   * @param {ExecutionContext} context
   * @returns {number}
   */
  _countContextErrors(context) {
    if (!context || !(context.errors instanceof Map)) return 0;
    let total = 0;
    for (const errs of context.errors.values()) {
      total += errs.length;
    }
    return total;
  }

  /**
   * Formats a raw sink alert payload from ExecutionContext into the Day 1
   * RuleExecutionResult contract expected by WebSocket subscribers and frontend canvas.
   *
   * @param {Object} alert
   * @param {Object} entry - Active workflow registry entry
   * @param {Object} telemetryEvent - Normalized TelemetryEvent
   * @returns {Object} RuleExecutionResult
   */
  _formatRuleExecutionResult(alert, entry, telemetryEvent) {
    const matchedCondition = alert.telemetry?.matchedCondition || null;
    const ruleId = alert.telemetry?.ruleNodeId || null;

    return {
      executionId:
        alert.alertId ||
        alert.dispatchId ||
        `exec_${entry.workflowId}_${alert.nodeId || 'sink'}_${Date.now()}`,
      workflowId: entry.workflowId,
      workflowName: entry.workflowName,
      ...(ruleId ? { ruleId } : {}),
      actionId: alert.nodeId,
      nodeId: alert.nodeId,
      nodeType: alert.nodeType,
      evaluationResult: true,
      status: alert.status || 'DISPATCHED_MOCK',
      ...(alert.recipient ? { recipient: alert.recipient } : {}),
      message:
        alert.message ||
        `[ALERT] Workflow "${entry.workflowName}" triggered at node "${alert.nodeId}"`,
      timestamp: alert.timestamp || new Date().toISOString(),
      sensorId: telemetryEvent.sensorId,
      sampleValue: alert.sampleValue,
      movingAverage: alert.movingAverage ?? null,
      ...(matchedCondition ? { condition: matchedCondition } : {}),
      telemetry: alert.telemetry || telemetryEvent,
      isMock: alert.isMock !== false,
    };
  }

  /**
   * Evaluates a normalized TelemetryEvent against all matching active compiled RxJS pipelines.
   * Safely handles unknown workflows, unknown sources, and pipeline errors without throwing.
   *
   * @param {Object} event - Normalized TelemetryEvent ({ sensorId, value, timestamp, ... })
   * @param {Object} [meta={}]
   * @param {string} [meta.workflowId] - Optional specific workflow ID to target
   * @returns {{
   *   matchedWorkflows: number,
   *   alerts: Array<Object>,
   *   evaluations: Array<Object>,
   *   evaluatedWorkflowIds: Array<string>,
   *   unknownWorkflow?: boolean,
   *   unknownSource?: boolean
   * }}
   */

  async persistLiveExecution({
  entry,
  sensorId,
  telemetry,
  status,
  triggered,
  alerts = [],
  emissions = {},
  errors = {},
  timestamp = new Date().toISOString(),
  pipelineError = null,
}) {
  try {
    const nodes = Array.isArray(entry.workflow?.nodes)
      ? entry.workflow.nodes
      : [];

    const nodeMap = new Map(
      nodes.map((node) => [
        node.id,
        node.label ||
        node.data?.label ||
          node.data?.name ||
          node.type ||
          'Workflow Node',
      ])
    );

    const nodeIds = new Set([
      ...Object.keys(emissions),
      ...Object.keys(errors),
    ]);

    const executionLog = Array.from(nodeIds).map((nodeId) => {
      const nodeErrors = errors[nodeId] || [];
      const nodeEmissions = emissions[nodeId] || [];

      return {
        nodeId,
        nodeName: nodeMap.get(nodeId) || 'Workflow Node',
        output: nodeEmissions.length
          ? nodeEmissions[nodeEmissions.length - 1]
          : null,
        status: nodeErrors.length ? 'failed' : 'success',
        error: nodeErrors.map((item) => item.message).join('; '),
      };
    });

    if (pipelineError) {
      executionLog.push({
        nodeId: 'pipeline',
        nodeName: 'Pipeline Evaluation',
        output: null,
        status: 'failed',
        error: pipelineError,
      });
    }

    const allErrors = Object.values(errors).flat();
    const errorMessage = [
      ...allErrors.map((item) => item.message),
      ...(pipelineError ? [pipelineError] : []),
    ].filter(Boolean).join('; ');

    await executionHistoryRepository.createExecution({
      workflowId: entry.workflowId,
      workflowName: entry.workflowName,
      status:
        errors && Object.keys(errors).length > 0
          ? 'failed'
          : status === 'EVALUATION_ERROR' || status === 'PIPELINE_ERROR'
          ? 'failed'
          : 'completed',
      mode: 'live',
      results: {
        sensorId,
        telemetry,
        evaluationStatus: status,
        triggered,
        alertCount: alerts.length,
        alerts,
        emissions,
        errors,
        timestamp,
      },
      executionLog,
      error: errorMessage,
      executedAt: new Date(timestamp),
    });
  } catch (error) {
    // History failures must never interrupt live telemetry processing.
    logger.error(
      `Failed to persist live execution history for workflow "${entry.workflowId}": ${error.message}`
    );
  }
}
  async evaluateTelemetry(event, meta = {}) {
    this.stats.totalEvaluations += 1;

    if (!event || typeof event !== 'object') {
      return {
        matchedWorkflows: 0,
        alerts: [],
        evaluations: [],
        evaluatedWorkflowIds: [],
        unknownSource: true,
      };
    }

    const sensorId =
      typeof event.sensorId === 'string' && event.sensorId.trim() !== ''
        ? event.sensorId.trim()
        : typeof event.deviceId === 'string' && event.deviceId.trim() !== ''
        ? event.deviceId.trim()
        : null;

    const targetWorkflowId =
      typeof meta?.workflowId === 'string' && meta.workflowId.trim() !== ''
        ? meta.workflowId.trim()
        : null;

    const { entries, unknownWorkflow, unknownSource } = this.findMatchingPipelines(
      sensorId,
      targetWorkflowId
    );

    if (unknownWorkflow) {
      this.stats.totalUnknownWorkflows += 1;
      logger.debug(`Telemetry targeted unknown or inactive workflow "${targetWorkflowId}".`);
      return {
        matchedWorkflows: 0,
        alerts: [],
        evaluations: [],
        evaluatedWorkflowIds: [],
        unknownWorkflow: true,
      };
    }

    if (unknownSource || entries.length === 0) {
      this.stats.totalUnknownSources += 1;
      logger.debug(`No active workflows subscribed to sensor "${sensorId}".`);
      return {
        matchedWorkflows: 0,
        alerts: [],
        evaluations: [],
        evaluatedWorkflowIds: [],
        unknownSource: true,
      };
    }

    const triggeredResults = [];
    const evaluations = [];
    const evaluatedWorkflowIds = [];

    for (let entry of entries) {
      let { context } = entry.compiled;

      if (!context || context.isDisposed) {
        logger.warn(`Skipping disposed ExecutionContext for workflow "${entry.workflowId}".`);
        continue;
      }

      // If an RxJS Observable error terminated a sink subscription earlier, recover the pipeline cleanly
      const hasClosedSub =
        Array.isArray(context.subscriptions) &&
        context.subscriptions.some((sub) => sub.closed);

      if (hasClosedSub) {
        logger.warn(
          `Detected terminated Observable subscription on workflow "${entry.workflowId}"; recompiling pipeline for recovery.`
        );
        const recovered = this.registerWorkflow(entry.workflow, {
          workflowId: entry.workflowId,
          workflowName: entry.workflowName,
        });
        if (!recovered.success) {
          this.stats.totalRuntimeErrors += 1;
          evaluations.push({
            workflowId: entry.workflowId,
            workflowName: entry.workflowName,
            sensorId,
            triggered: false,
            evaluationResult: false,
            status: 'PIPELINE_ERROR',
            alertCount: 0,
            hasErrors: true,
            timestamp: new Date().toISOString(),
          });
          continue;
        }
        entry = this.activePipelines.get(entry.workflowId);
        context = entry.compiled.context;
      }

      try {
        if (Array.isArray(entry.pendingAlerts)) {
          entry.pendingAlerts.length = 0;
        }
        const beforeAlertCount = context.dispatchedAlerts.length;
        const beforeErrorCount = this._countContextErrors(context);
        const beforeEmissions = context.getAllEmissions();
        const beforeErrors = context.getErrors();

        // Ensure sample carries canonical sensorId expected by dataSource.handler.js
        const sampleForPipeline =
          event.sensorId === sensorId ? event : { ...event, sensorId };

        context.feed(sensorId, sampleForPipeline);

        const afterEmissions = context.getAllEmissions();
        const afterErrors = context.getErrors();

        const emissionDelta = {};
        const errorDelta = {};

        for (const [nodeId, items] of Object.entries(afterEmissions)) {
          const previousCount = beforeEmissions[nodeId]?.length || 0;
          const newItems = items.slice(previousCount);

          if (newItems.length) {
            emissionDelta[nodeId] = newItems;
          }
        }

        for (const [nodeId, items] of Object.entries(afterErrors)) {
          const previousCount = beforeErrors[nodeId]?.length || 0;
          const newItems = items.slice(previousCount);

          if (newItems.length) {
            errorDelta[nodeId] = newItems;
          }
        }
        

        const afterErrorCount = this._countContextErrors(context);
        const hadNewErrors = afterErrorCount > beforeErrorCount;
        if (hadNewErrors) {
          this.stats.totalRuntimeErrors += afterErrorCount - beforeErrorCount;
        }

        const evalTimestamp = new Date().toISOString();
        entry.eventsEvaluated += 1;
        entry.lastEvaluatedAt = evalTimestamp;
        this.stats.totalMatchedDeliveries += 1;
        evaluatedWorkflowIds.push(entry.workflowId);

        const newRawAlerts = Array.isArray(entry.pendingAlerts)
          ? entry.pendingAlerts.splice(0, entry.pendingAlerts.length)
          : context.dispatchedAlerts.slice(beforeAlertCount);
        const triggered = newRawAlerts.length > 0;
        const evalStatus = triggered
          ? 'RULE_TRIGGERED'
          : hadNewErrors
          ? 'EVALUATION_ERROR'
          : 'RULE_NOT_MATCHED';

        entry.lastEvaluationStatus = evalStatus;
        await this.persistLiveExecution({
          entry,
          sensorId,
          telemetry: sampleForPipeline,
          status: evalStatus,
          triggered,
          alerts: newRawAlerts,
          emissions: emissionDelta,
          errors: errorDelta,
          timestamp: evalTimestamp,
        });

        for (const rawAlert of newRawAlerts) {
          const formattedResult = this._formatRuleExecutionResult(
            rawAlert,
            entry,
            sampleForPipeline
          );
          entry.alertsTriggered += 1;
          this.stats.totalAlertsTriggered += 1;
          triggeredResults.push(formattedResult);
          this.executionResults$.next(formattedResult);
        }

        evaluations.push({
          workflowId: entry.workflowId,
          workflowName: entry.workflowName,
          sensorId,
          triggered,
          evaluationResult: triggered,
          status: evalStatus,
          alertCount: newRawAlerts.length,
          hasErrors: hadNewErrors,
          timestamp: evalTimestamp,
        });
      } catch (err) {
        this.stats.totalRuntimeErrors += 1;
        entry.lastEvaluationStatus = 'PIPELINE_ERROR';
        await this.persistLiveExecution({
          entry,
          sensorId,
          telemetry: event,
          status: 'PIPELINE_ERROR',
          triggered: false,
          alerts: [],
          pipelineError: err.message,
          timestamp: new Date().toISOString(),
        });
        logger.error(
          `Pipeline evaluation error for workflow "${entry.workflowId}" (sensor "${sensorId}"): ${err.message}`
        );
        evaluations.push({
          workflowId: entry.workflowId,
          workflowName: entry.workflowName,
          sensorId,
          triggered: false,
          evaluationResult: false,
          status: 'PIPELINE_ERROR',
          alertCount: 0,
          hasErrors: true,
          error: err.message,
          timestamp: new Date().toISOString(),
        });
      }
    }

    return {
      matchedWorkflows: evaluatedWorkflowIds.length,
      alerts: triggeredResults,
      evaluations,
      evaluatedWorkflowIds,
    };
  }

  /**
   * Returns metadata for an active registered workflow pipeline, or null if inactive.
   *
   * @param {string} workflowId
   * @returns {Object|null}
   */
  getActiveWorkflow(workflowId) {
    const entry = this.activePipelines.get(workflowId);
    if (!entry) return null;

    return {
      workflowId: entry.workflowId,
      workflowName: entry.workflowName,
      version: entry.version,
      status: entry.status,
      sensorIds: Array.from(entry.sensorIds),
      registeredAt: entry.registeredAt,
      lastEvaluatedAt: entry.lastEvaluatedAt,
      lastEvaluationStatus: entry.lastEvaluationStatus,
      eventsEvaluated: entry.eventsEvaluated,
      alertsTriggered: entry.alertsTriggered,
    };
  }

  /**
   * Lists all active workflows currently loaded in memory.
   *
   * @returns {Array<Object>}
   */
  listActiveWorkflows() {
    const list = [];
    for (const id of this.activePipelines.keys()) {
      list.push(this.getActiveWorkflow(id));
    }
    return list;
  }

  /**
   * Resets cumulative diagnostic counters (useful for test isolation).
   */
  resetStats() {
    this.stats = {
      totalEvaluations: 0,
      totalMatchedDeliveries: 0,
      totalAlertsTriggered: 0,
      totalCompilationFailures: 0,
      totalUnknownWorkflows: 0,
      totalUnknownSources: 0,
      totalRuntimeErrors: 0,
    };
  }

  /**
   * Returns runtime statistics for monitoring and diagnostics.
   */
  getStats() {
    return {
      activeWorkflowCount: this.activePipelines.size,
      indexedSensorCount: this.sensorIndex.size,
      ...this.stats,
    };
  }

  /**
   * Disposes all active pipelines and clears the in-memory registry.
   */
  disposeAll() {
    for (const workflowId of Array.from(this.activePipelines.keys())) {
      this.deactivateWorkflow(workflowId);
    }
    this.activePipelines.clear();
    this.sensorIndex.clear();
  }
}

export const ruleExecutionService = new RuleExecutionService();
export default ruleExecutionService;
