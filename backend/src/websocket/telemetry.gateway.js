import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { auditTime } from 'rxjs';
import { getExecutionHistoryChanges } from '../services/executionHistoryEvents.service.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { telemetryStreamService } from '../services/telemetryStream.service.js';
import {
  telemetryRepository,
} from '../repositories/telemetry.repository.js';
import {
  getWorkflowActivityStream,
} from '../services/workflowActivity.service.js';
import {
  authenticateWebSocket,
  revalidateWebSocket,
} from './websocketAuth.js';

import {
  getTelemetrySensorId,
} from '../middleware/deviceAuth.middleware.js';

const SUPPORTED_WS_PATHS = new Set([env.WS_PATH, '/ws']);

export const safeSendJson = (socket, payload) => {
  if (socket.readyState !== WebSocket.OPEN) return false;

  try {
    socket.send(JSON.stringify(payload));
    return true;
  } catch (error) {
    logger.warn(`WebSocket send failed: ${error.message}`);
    return false;
  }
};

export const parseWebSocketFrame = (rawData) => {
  let parsed;

  try {
    parsed = JSON.parse(rawData.toString());
  } catch {
    return {
      valid: false,
      error: 'Message must contain valid JSON.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      valid: false,
      error: 'Message must be a JSON object.',
    };
  }

  if (parsed.type === 'ping') {
    return { valid: true, type: 'ping' };
  }

  if (
    parsed.type === 'telemetry' &&
    parsed.payload &&
    typeof parsed.payload === 'object' &&
    !Array.isArray(parsed.payload)
  ) {
    return {
      valid: true,
      type: 'telemetry',
      payload: parsed.payload,
    };
  }

  return {
    valid: false,
    error: 'Unsupported message type. Expected telemetry or ping.',
  };
};

export class TelemetryWebSocketGateway {
  constructor({ heartbeatIntervalMs, maxPayloadBytes } = {}) {
    this.heartbeatIntervalMs =
      heartbeatIntervalMs || env.WS_HEARTBEAT_INTERVAL_MS;

    this.maxPayloadBytes =
      maxPayloadBytes || env.WS_MAX_PAYLOAD_BYTES;

    this.wss = null;
    this.httpServer = null;
    this.upgradeHandler = null;
    this.heartbeatTimer = null;
    this.clients = new Map();
    this.telemetrySubscription = null;
    this.workflowActivitySubscription = null;
    this.executionHistorySubscription = null;
    this.stats = {
      connections: 0,
      messagesReceived: 0,
      accepted: 0,
      rejected: 0,
    };
  }

  attach(httpServer) {
    if (this.wss) {
      throw new Error('WebSocket gateway is already attached.');
    }

    this.httpServer = httpServer;
    telemetryStreamService.persistenceHandler =
      (event) => telemetryRepository.insertTelemetry(event);

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: this.maxPayloadBytes,
    });

     this.upgradeHandler = async (request, socket, head) => {
      let pathname;

      try {
        pathname = new URL(
          request.url,
          'http://localhost'
        ).pathname;
      } catch {
        socket.destroy();
        return;
      }

      if (!SUPPORTED_WS_PATHS.has(pathname)) {
        return;
      }

      const wss = this.wss;
      const onSocketError = () => socket.destroy();

      socket.on('error', onSocketError);

      try {
        const auth = await authenticateWebSocket(request);

        if (socket.destroyed || this.wss !== wss || !wss) {
          socket.destroy();
          return;
        }

        socket.removeListener('error', onSocketError);

        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request, auth);
        });
      } catch (error) {
        if (socket.destroyed) return;

        const status =
          error.statusCode === 403 ? 403 :
          error.statusCode === 401 ? 401 : 503;

        const reason =
          status === 403 ? 'Forbidden' :
          status === 401 ? 'Unauthorized' :
          'Service Unavailable';

        socket.end(
          `HTTP/1.1 ${status} ${reason}\r\n` +
          'Connection: close\r\n' +
          'Content-Length: 0\r\n\r\n'
        );
      }
    };

    httpServer.on('upgrade', this.upgradeHandler);

    this.wss.on('connection', (socket, request, auth) => {
      this.handleConnection(socket, request, auth);
    });

    this.telemetrySubscription =
      telemetryStreamService.getStream().subscribe((event) => {
        this.broadcastTelemetry(event);
      });

    this.workflowActivitySubscription =
      getWorkflowActivityStream().subscribe((activity) => {
        this.clients.forEach((client, socket) => {
          if (client.auth?.type !== 'subscriber') return;
          safeSendJson(socket, {
            type: 'workflow_activity',
            payload: activity,
          });
        });
      });

    this.executionHistorySubscription =
      getExecutionHistoryChanges().pipe(auditTime(250)).subscribe(() => {
        this.clients.forEach((client, socket) => {
          if (client.auth?.type !== 'subscriber') return;
          safeSendJson(socket, { type: 'execution_history_changed' });
        });
      });

    this.heartbeatTimer = setInterval(() => {
      this.wss?.clients.forEach((socket) => {
        const client = this.clients.get(socket);

        if (!client) return;

        if (!client.isAlive) {
          this.clients.delete(socket);
          socket.terminate();
          return;
        }

        client.isAlive = false;

        if (socket.readyState !== WebSocket.OPEN) return;

        socket.ping();

        if (client.revalidating) return;

        client.revalidating = true;

        revalidateWebSocket(client.auth)
          .catch(() => {
            this.clients.delete(socket);

          if (socket.readyState === WebSocket.OPEN) {
            socket.close(1008, 'Authentication expired');
          }
        })
        .finally(() => {
          client.revalidating = false;
        });
      });
    }, this.heartbeatIntervalMs);

    this.heartbeatTimer.unref?.();

    logger.info('Native WebSocket gateway attached.');
    return this;
  }

  handleConnection(socket, request, auth) {
    const connectionId = randomUUID();

    this.clients.set(socket, {
      connectionId,
      isAlive: true,
      auth,
      revalidating: false,
    });

    this.stats.connections += 1;

    safeSendJson(socket, {
      type: 'connected',
      connectionId,
      path: new URL(request.url, 'http://localhost').pathname,
      serverTime: new Date().toISOString(),
    });

    socket.on('pong', () => {
      const client = this.clients.get(socket);
      if (client) client.isAlive = true;
    });

    socket.on('message', (rawData) => {
      this.handleMessage(socket, rawData);
    });

    socket.on('error', (error) => {
      logger.warn(`WebSocket client error: ${error.message}`);
    });

    socket.on('close', () => {
      this.clients.delete(socket);
    });
  }


  async handleMessage(socket, rawData) {
    this.stats.messagesReceived += 1;

    const frame = parseWebSocketFrame(rawData);

    if (!frame.valid) {
      this.stats.rejected += 1;

      safeSendJson(socket, {
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: frame.error,
      });

      return;
    }

    if (frame.type === 'ping') {
      safeSendJson(socket, {
        type: 'pong',
        serverTime: new Date().toISOString(),
      });

      return;
    }

    const client = this.clients.get(socket);

    if (!client || client.auth?.type !== 'device') {
      this.stats.rejected += 1;

      safeSendJson(socket, {
        type: 'error',
        code: 'FORBIDDEN',
        message: 'Only authenticated devices can submit telemetry.',
      });

      return;
    }

    let sensorId;

    try {
      sensorId = getTelemetrySensorId(frame.payload);
    } catch {
      this.stats.rejected += 1;

      safeSendJson(socket, {
        type: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Invalid or conflicting telemetry sensor IDs.',
      });

      return;
    }

    if (sensorId !== client.auth.sensorId) {
      this.stats.rejected += 1;

      safeSendJson(socket, {
        type: 'error',
        code: 'SENSOR_MISMATCH',
        message: 'Device cannot submit telemetry for another sensor.',
      });

      return;
    }

    try {
      await revalidateWebSocket(client.auth);
    } catch {
      this.stats.rejected += 1;

      this.clients.delete(socket);

      if (socket.readyState === WebSocket.OPEN) {
        socket.close(1008, 'Authentication expired');
      }

      return;
    }

    if (
      socket.readyState !== WebSocket.OPEN ||
      this.clients.get(socket) !== client
    ) {
      return;
    }

    try {
      const result = await telemetryStreamService.handleLiveTelemetry(
        frame.payload,
        {
          clientId: this.clients.get(socket)?.connectionId,
          channel: 'websocket',
          persist: true,
        }
      );

      if (!result.accepted) {
        this.stats.rejected += 1;

        safeSendJson(socket, {
          type: 'error',
          code: 'VALIDATION_ERROR',
          errors: result.errors,
        });

        return;
      }

      this.stats.accepted += 1;

      safeSendJson(socket, {
        type: 'telemetry_ack',
        sensorId: result.event.sensorId,
        timestamp: result.event.timestamp,
        matchedWorkflows: result.matchedWorkflows,
      });

      if (Array.isArray(result.alerts)) {
        result.alerts.forEach((alert) => {
          this.clients.forEach((client, subscriber) => {
            if (client.auth?.type !== 'subscriber') return;
            safeSendJson(subscriber, {
              type: 'rule_execution',
              payload: alert,
            });
          });
        });
      }
    } catch (error) {
      logger.error(`WebSocket telemetry handling failed: ${error.message}`);

      safeSendJson(socket, {
        type: 'error',
        code: 'TELEMETRY_PROCESSING_ERROR',
        message: 'Unable to process telemetry.',
      });
    }
  }


  broadcastTelemetry(event) {
    const message = {
      type: 'telemetry',
      payload: event,
    };

    this.clients.forEach((client, socket) => {
      if (client.auth?.type !== 'subscriber') return;
      safeSendJson(socket, message);
    });
  }

  getStats() {
    return {
      ...this.stats,
      connectedClients: this.clients.size,
      stream: telemetryStreamService.getStats(),
    };
  }

  async close() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    this.telemetrySubscription?.unsubscribe();
    this.telemetrySubscription = null;
    this.workflowActivitySubscription?.unsubscribe();
    this.workflowActivitySubscription = null;
    this.executionHistorySubscription?.unsubscribe();
    this.executionHistorySubscription = null;

    if (this.httpServer && this.upgradeHandler) {
      this.httpServer.off('upgrade', this.upgradeHandler);
    }

    for (const socket of this.clients.keys()) {
      socket.close(1001, 'Server shutting down');
    }

    this.clients.clear();

    if (this.wss) {
      const wss = this.wss;
      this.wss = null;

      await new Promise((resolve) => {
        wss.close(() => resolve());
      });
    }

    this.httpServer = null;
    this.upgradeHandler = null;

    logger.info('Native WebSocket gateway closed.');
  }
}

let gateway = null;

export const attachWebSocketGateway = (httpServer) => {
  if (gateway) {
    throw new Error('WebSocket gateway is already initialized.');
  }

  gateway = new TelemetryWebSocketGateway();
  gateway.attach(httpServer);

  return gateway;
};

export const getWebSocketGateway = () => gateway;

export const closeWebSocketGateway = async () => {
  if (!gateway) return;

  const currentGateway = gateway;
  gateway = null;

  await currentGateway.close();
};
