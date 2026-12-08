import { Subject } from 'rxjs';
import { validateTelemetryRecord } from '../validators/telemetry.validator.js';
import { logger } from '../utils/logger.js';

/**
 * Telemetry Stream Service (Week 3 - Live Execution Ingestion Layer)
 *
 * Dedicated service that separates live WebSocket telemetry validation,
 * normalization (Day 1 TelemetryEvent contract), and in-memory RxJS stream
 * dispatch from MongoDB REST persistence.
 */
export class TelemetryStreamService {
  /**
   * @param {Object} [options={}]
   * @param {Function} [options.persistenceHandler] - Optional single-write persistence hook (disabled by default)
   */
  constructor(options = {}) {
    this.liveTelemetry$ = new Subject();
    this.ruleEvaluators = new Map(); // id -> (event, contextMeta) => { matchedWorkflows?, alerts? }
    this.persistenceHandler = options.persistenceHandler || null;
    this.resetStats();
  }

  /**
   * Resets in-memory stream statistics.
   */
  resetStats() {
    this.stats = {
      totalReceived: 0,
      totalAccepted: 0,
      totalRejected: 0,
      totalAlertsTriggered: 0,
      lastEventAt: null,
    };
  }

  /**
   * Returns a snapshot of live stream metrics.
   */
  getStats() {
    return {
      ...this.stats,
      registeredEvaluators: this.ruleEvaluators.size,
    };
  }

  /**
   * Exposes the live normalized TelemetryEvent Observable stream.
   *
   * @returns {import('rxjs').Observable<Object>}
   */
  getStream() {
    return this.liveTelemetry$.asObservable();
  }

  /**
   * Registers an in-memory rule evaluator callback (used by Day 3 WorkflowRuntimeManager).
   *
   * @param {string} id
   * @param {Function} evaluatorFn
   */
  registerRuleEvaluator(id, evaluatorFn) {
    if (!id || typeof evaluatorFn !== 'function') {
      throw new Error('Rule evaluator requires a non-empty id and evaluator function.');
    }
    this.ruleEvaluators.set(id, evaluatorFn);
  }

  /**
   * Unregisters an in-memory rule evaluator.
   *
   * @param {string} id
   */
  unregisterRuleEvaluator(id) {
    return this.ruleEvaluators.delete(id);
  }

  /**
   * Clears all registered rule evaluators (useful for test isolation).
   */
  clearRuleEvaluators() {
    this.ruleEvaluators.clear();
  }

  /**
   * Validates raw incoming telemetry against the agreed contract and normalizes
   * it into the Day 1 internal TelemetryEvent format.
   *
   * @param {any} rawPayload
   * @returns {{
   *   isValid: boolean,
   *   errors: Array<{ field: string, message: string }>,
   *   event: Object|null
   * }}
   */
  validateAndNormalize(rawPayload) {
    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      return {
        isValid: false,
        errors: [
          {
            field: 'payload',
            message: 'Telemetry payload must be a valid non-null JSON object.',
          },
        ],
        event: null,
      };
    }

    // Reject explicitly blank or boolean timestamps before normalizing
    const explicitTime =
      rawPayload.timestamp !== undefined
        ? rawPayload.timestamp
        : rawPayload.time !== undefined
        ? rawPayload.time
        : rawPayload.createdAt;
    if (
      explicitTime !== undefined &&
      explicitTime !== null &&
      (explicitTime === '' || typeof explicitTime === 'boolean')
    ) {
      return {
        isValid: false,
        errors: [
          {
            field: 'timestamp',
            message: 'timestamp must be a valid ISO 8601 date string, epoch timestamp, or Date.',
          },
        ],
        event: null,
      };
    }

    // Clone shallowly so validator's _parsedTimestamp annotation does not mutate caller object
    const candidate = { ...rawPayload };
    const { isValid, errors, sensorId } = validateTelemetryRecord(candidate);

    if (!isValid) {
      return {
        isValid: false,
        errors,
        event: null,
      };
    }

    const numericValue =
      candidate.value !== undefined ? candidate.value : candidate.reading;

    const parsedTimestamp =
      candidate._parsedTimestamp instanceof Date
        ? candidate._parsedTimestamp
        : new Date();

    const unit =
      typeof candidate.unit === 'string' ? candidate.unit.trim() : '';

    const sensorType =
      typeof candidate.sensorType === 'string' && candidate.sensorType.trim() !== ''
        ? candidate.sensorType.trim()
        : typeof candidate.metadata?.sensorType === 'string'
        ? candidate.metadata.sensorType.trim()
        : 'sensor';

    const location =
      typeof candidate.location === 'string' && candidate.location.trim() !== ''
        ? candidate.location.trim()
        : typeof candidate.metadata?.location === 'string'
        ? candidate.metadata.location.trim()
        : undefined;

    const metadata =
      candidate.metadata &&
      typeof candidate.metadata === 'object' &&
      !Array.isArray(candidate.metadata)
        ? { ...candidate.metadata }
        : {};

    const normalizedEvent = {
      sensorId,
      value: numericValue,
      ...(unit ? { unit } : {}),
      sensorType,
      timestamp: parsedTimestamp.toISOString(),
      ...(location ? { location } : {}),
      metadata,
    };

    return {
      isValid: true,
      errors: [],
      event: normalizedEvent,
    };
  }

  /**
   * Handles a live incoming telemetry payload:
   * 1. Validates and normalizes into TelemetryEvent.
   * 2. Emits onto in-memory liveTelemetry$ stream.
   * 3. Dispatches to registered in-memory rule evaluators.
   * 4. Optionally forwards once to separate persistence handler only if explicitly enabled.
   *
   * @param {Object} rawPayload
   * @param {Object} [options={}]
   * @param {string} [options.clientId]
   * @param {boolean} [options.persist=false] - Explicitly opt-in persistence (default false to separate responsibilities)
   * @returns {Promise<{
   *   accepted: boolean,
   *   event: Object|null,
   *   errors: Array<Object>,
   *   matchedWorkflows: number,
   *   alerts: Array<Object>,
   *   persisted: boolean
   * }>}
   */
  async handleLiveTelemetry(rawPayload, options = {}) {
    this.stats.totalReceived += 1;

    const { isValid, errors, event } = this.validateAndNormalize(rawPayload);
    if (!isValid || !event) {
      this.stats.totalRejected += 1;
      logger.warn(
        `Rejected invalid live telemetry${options.clientId ? ` from client ${options.clientId}` : ''}: ${errors
          .map((e) => e.message)
          .join('; ')}`
      );
      return {
        accepted: false,
        event: null,
        errors,
        matchedWorkflows: 0,
        alerts: [],
        persisted: false,
      };
    }

    this.stats.totalAccepted += 1;
    this.stats.lastEventAt = event.timestamp;

    // 1. Emit onto in-memory RxJS stream
    this.liveTelemetry$.next(event);

    // 2. Dispatch to registered in-memory rule evaluators (without blocking on DB)
    let matchedWorkflows = 0;
    const alerts = [];
    const evaluations = [];

    for (const [evaluatorId, evaluatorFn] of this.ruleEvaluators.entries()) {
      try {
        const evalResult = await evaluatorFn(event, options);
        if (evalResult) {
          if (typeof evalResult.matchedWorkflows === 'number') {
            matchedWorkflows += evalResult.matchedWorkflows;
          }
          if (Array.isArray(evalResult.alerts) && evalResult.alerts.length > 0) {
            alerts.push(...evalResult.alerts);
          }
          if (Array.isArray(evalResult.evaluations) && evalResult.evaluations.length > 0) {
            evaluations.push(...evalResult.evaluations);
          }
        }
      } catch (err) {
        logger.error(
          `In-memory rule evaluator "${evaluatorId}" failed for sensor "${event.sensorId}": ${err.message}`
        );
      }
    }

    if (alerts.length > 0) {
      this.stats.totalAlertsTriggered += alerts.length;
    }

    // 3. Optional single-write persistence (disabled by default to keep live evaluation decoupled from DB)
    let persisted = false;
    if (options.persist === true && typeof this.persistenceHandler === 'function') {
      try {
        await this.persistenceHandler(event);
        persisted = true;
      } catch (err) {
        logger.warn(
          `Optional live telemetry persistence failed for sensor "${event.sensorId}": ${err.message}`
        );
      }
    }

    logger.debug(
      `Live telemetry routed for sensor "${event.sensorId}" (value=${event.value}, matchedWorkflows=${matchedWorkflows})`
    );

    return {
      accepted: true,
      event,
      errors: [],
      matchedWorkflows,
      alerts,
      evaluations,
      persisted,
    };
  }
}

export const telemetryStreamService = new TelemetryStreamService();
export default telemetryStreamService;
