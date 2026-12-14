
import { Subject } from 'rxjs';
import { validateTelemetryRecord } from '../validators/telemetry.validator.js';
import { normalizeTelemetry } from '../compiler/handlers/dataSource.handler.js';
import { logger } from '../utils/logger.js';

export class TelemetryStreamService {
  constructor(options = {}) {
    this.liveTelemetry$ = new Subject();
    this.ruleEvaluators = new Map();
    this.persistenceHandler = options.persistenceHandler || null;
    this.resetStats();
  }

  resetStats() {
    this.stats = {
      totalReceived: 0,
      totalAccepted: 0,
      totalRejected: 0,
      totalAlertsTriggered: 0,
      lastEventAt: null,
    };
  }

  getStats() {
    return {
      ...this.stats,
      registeredEvaluators: this.ruleEvaluators.size,
    };
  }

  getStream() {
    return this.liveTelemetry$.asObservable();
  }

  registerRuleEvaluator(id, evaluatorFn) {
    if (!id || typeof evaluatorFn !== 'function') {
      throw new Error('Rule evaluator requires an id and evaluator function.');
    }
    this.ruleEvaluators.set(id, evaluatorFn);
  }

  unregisterRuleEvaluator(id) {
    return this.ruleEvaluators.delete(id);
  }

  clearRuleEvaluators() {
    this.ruleEvaluators.clear();
  }

  validateAndNormalize(rawPayload) {
    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      return {
        isValid: false,
        errors: [{ field: 'payload', message: 'Telemetry payload must be a JSON object.' }],
        event: null,
      };
    }

    const explicitTime =
      rawPayload.timestamp ?? rawPayload.time ?? rawPayload.createdAt;

    if (
      explicitTime !== undefined &&
      explicitTime !== null &&
      (explicitTime === '' || typeof explicitTime === 'boolean')
    ) {
      return {
        isValid: false,
        errors: [{ field: 'timestamp', message: 'Invalid timestamp.' }],
        event: null,
      };
    }

    const candidate = { ...rawPayload };
    const { isValid, errors } = validateTelemetryRecord(candidate);

    if (!isValid) {
      return { isValid: false, errors, event: null };
    }

    const sensorId =
      candidate.metadata?.sensorId ||
      candidate.sensorId ||
      candidate.deviceId ||
      candidate.id;

    const event = normalizeTelemetry(
      {
        ...candidate,
        sensorId,
        value: candidate.value ?? candidate.reading,
        timestamp: candidate.timestamp ?? candidate.time ?? candidate.createdAt ?? Date.now(),
        metadata: {
          ...(candidate.metadata || {}),
          sensorId,
        },
      },
      sensorId
    );

    return { isValid: true, errors: [], event };
  }

  async handleLiveTelemetry(rawPayload, options = {}) {
    this.stats.totalReceived += 1;

    let normalized;

    try {
      normalized = this.validateAndNormalize(rawPayload);
    } catch (error) {
      normalized = {
        isValid: false,
        errors: [{ field: 'payload', message: error.message }],
        event: null,
      };
    }

    const { isValid, errors, event } = normalized;

    if (!isValid || !event) {
      this.stats.totalRejected += 1;
      logger.warn(`Rejected live telemetry: ${errors.map((e) => e.message).join('; ')}`);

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

    this.liveTelemetry$.next(event);

    let matchedWorkflows = 0;
    const alerts = [];
    const evaluations = [];

    for (const [evaluatorId, evaluatorFn] of this.ruleEvaluators.entries()) {
      try {
        const result = await evaluatorFn(event, options);

        if (result) {
          matchedWorkflows += result.matchedWorkflows || 0;

          if (Array.isArray(result.alerts)) alerts.push(...result.alerts);
          if (Array.isArray(result.evaluations)) evaluations.push(...result.evaluations);
        }
      } catch (error) {
        logger.error(`Rule evaluator "${evaluatorId}" failed: ${error.message}`);
      }
    }

    this.stats.totalAlertsTriggered += alerts.length;

    let persisted = false;

    if (options.persist === true && typeof this.persistenceHandler === 'function') {
      try {
        await this.persistenceHandler(event);
        persisted = true;
      } catch (error) {
        logger.warn(`Telemetry persistence failed: ${error.message}`);
      }
    }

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
