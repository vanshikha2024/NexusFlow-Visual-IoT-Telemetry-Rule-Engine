import { defer, from } from 'rxjs';
import { map, tap, mergeMap, takeLast, filter } from 'rxjs/operators';

import { telemetryStreamService } from '../services/telemetryStream.service.js';
import { telegramService } from '../services/telegram.service.js';
import { webhookService } from '../services/webhook.service.js';
import { telemetryService } from '../services/telemetry.service.js';
import { normalizeTelemetry } from './handlers/dataSource.handler.js';
import { telemetryContract } from '../config/database.contract.js';
import { createMovingAverageOperator } from './handlers/movingAverage.handler.js';

/**
 * Production MongoDB telemetry source.
 * Queries MongoDB when the RxJS stream is subscribed,
 * rather than during workflow compilation.
 */
export const createMongoTelemetrySource = (node, context, options = {}) => {
  const service = options.telemetryService || telemetryService;

  const sensorId =
    node.config?.sensorId ||
    node.data?.sensorId ||
    node.id;

  return defer(() =>
    from(service.getLatestTelemetry(sensorId))
  ).pipe(
    map((record) => {
      if (!record) {
        throw new Error(
          `No telemetry reading found for sensor "${sensorId}".`
        );
      }

      return normalizeTelemetry(
        {
          sensorId: record.metadata?.sensorId || sensorId,
          value: record.value,
          unit: record.unit,
          timestamp: record.timestamp,
          metadata: record.metadata || {},
        },
        sensorId
      );
    }),
    tap((event) => {
      context?.recordEmission?.(node.id, event);
    })
  );
};

export const createProductionMovingAverageOperator = (
  node,
  context,
  options = {}
) => {
  const service = options.telemetryService || telemetryService;

  return (source$) =>
    source$.pipe(
      mergeMap((event) => {
        const sensorId =
          event.sensorId ||
          event.metadata?.sensorId ||
          node.config?.sensorId ||
          node.data?.sensorId;

        if (!sensorId) {
          throw new Error(
            `Moving-average node "${node.id}" has no sensorId.`
          );
        }

        const windowSize = Number(
          node.config?.windowSize ??
          node.config?.window ??
          node.data?.windowSize ??
          3
        );

        if (!Number.isInteger(windowSize) || windowSize < 1) {
          throw new Error(
            `Moving-average node "${node.id}" requires a positive integer windowSize.`
          );
        }

        return defer(() =>
          from(
            service.getTelemetryBySensor(sensorId, {
              limit: windowSize,
              sort: {
                [telemetryContract.timeField]: 1,
              },
            })
          )
        ).pipe(
          mergeMap((records) => {
            const samples =
              Array.isArray(records) && records.length > 0
                ? records
                : [event];

            const normalizedSamples = samples.map((record) =>
              normalizeTelemetry(
                {
                  sensorId:
                    record.metadata?.sensorId ||
                    record.sensorId ||
                    sensorId,
                  value: record.value,
                  unit: record.unit,
                  timestamp: record.timestamp,
                  metadata: record.metadata || {},
                },
                sensorId
              )
            );

            const movingAverageNode = {
              ...node,
              config: {
                ...node.config,
                windowSize,
                partialWindow: true,
              },
            };

            return from(normalizedSamples).pipe(
              createMovingAverageOperator(movingAverageNode, null),
              takeLast(1),
              tap((result) => {
                context?.recordEmission?.(node.id, result);
              })
            );
          })
        );
      })
    );
};
const runTrackedAction = (context, task) => {
  if (typeof context?.trackAction === 'function') {
    return context.trackAction(task);
  }

  return Promise.resolve().then(task);
};

/**
 * Production Telegram sink.
 * Sends a real Telegram message for each incoming event.
 */
export const createTelegramSink = (
  node,
  context,
  options = {}
) => {
  const config = node.config || {};
  const service = options.telegramService || telegramService;
  const message = config.message || 'NexusFlow workflow alert';

  return (source$) =>
    source$.pipe(
      mergeMap((event) => {
        if (event?.thresholdPassed !== true) {
          return from([]);
        }

        return defer(() =>
          from(
            runTrackedAction(context, async () => {
              try {
                const result = await service.sendMessage(message);

                const output = {
                  ...result,
                  nodeId: node.id,
                  input: event,
                };

                context?.recordEmission?.(node.id, output);

                context?.recordAlert?.({
                  ...result,
                  type: 'telegram',
                  nodeId: node.id,
                  message,
                  telemetry: event,
                  sampleValue: event.value,
                  isMock: false,
                  status: 'DISPATCHED',
                });

                return output;
              } catch (error) {
                context?.recordError?.(node.id, error);
                return null;
              }
            })
          )
        ).pipe(
          filter((result) => result !== null)
        );
      })
    );
};

/**
 * Production webhook sink.
 * Uses the existing WebhookService security validations.
 */
export const createWebhookSink = (
  node,
  context,
  options = {}
) => {
  const config = node.config || {};
  const service = options.webhookService || webhookService;

  return (source$) =>
    source$.pipe(
      mergeMap((event) => {
        if (event?.thresholdPassed !== true) {
          return from([]);
        }

        const workflowId = options.workflowId || 'unknown';
        const workflowName = options.workflowName || 'Workflow';

        const nodeName =
          node.data?.label ||
          node.label ||
          node.type ||
          'Webhook';

        const payload = {
          workflowId: String(workflowId),
          workflowName,
          nodeId: node.id,
          nodeName,
          triggeredAt: new Date().toISOString(),
          inputs: event,
        };

        return defer(() =>
          from(
            runTrackedAction(context, async () => {
              try {
                const result = await service.sendWebhook({
                  url: config.url,
                  method: config.method || 'POST',
                  payload,
                });

                const output = {
                  ...result,
                  nodeId: node.id,
                  input: event,
                };

                context?.recordEmission?.(node.id, output);

                context?.recordAlert?.({
                  ...result,
                  type: 'webhook',
                  nodeId: node.id,
                  telemetry: event,
                  sampleValue: event.value,
                  isMock: false,
                  status: 'DISPATCHED',
                });

                return output;
              } catch (error) {
                context?.recordError?.(node.id, error);
                return null;
              }
            })
          )
        ).pipe(
          filter((result) => result !== null)
        );
      })
    );
};
/**
 * Routes generic alert nodes to their actual production action.
 */
export const createAlertSink = (node, context, options = {}) => {
  const config = node.config || {};

  const label = String(
    node.data?.label ||
    node.label ||
    node.type ||
    ''
  ).trim().toLowerCase();

  const channel = String(config.channel || '').trim().toLowerCase();

  if (
    label === 'telegram' ||
    label === 'telegram alert' ||
    channel === 'telegram'
  ) {
    return createTelegramSink(node, context, options);
  }

  throw new Error(
    `Unsupported alert action "${label || channel || 'unknown'}" on node "${node.id}".`
  );
};

/**
 * Continuous live telemetry source.
 * Receives live telemetry:new events and filters by sensorId.
 */

/**
 * Continuous RxJS telemetry source.
 * Receives live readings from the shared telemetry stream.
 */
export const createLiveTelemetrySource = (node, context) => {
  const sensorId =
    node.config?.sensorId ||
    node.data?.sensorId ||
    node.id;

  return telemetryStreamService.getStream().pipe(
    filter((event) => {
      const incomingSensorId =
        event?.metadata?.sensorId ||
        event?.sensorId;

      return incomingSensorId === sensorId;
    }),
    map((event) => normalizeTelemetry(event, sensorId)),
    tap((event) => {
      context?.recordEmission?.(node.id, event);
    })
  );
};

/**
 * Moving average operator for continuous live telemetry.
 * Uses incoming WebSocket readings instead of querying MongoDB.
 */
export const createLiveMovingAverageOperator = (
  node,
  context
) => {
  return createMovingAverageOperator(node, context);
};
