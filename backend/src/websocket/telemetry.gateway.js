
import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { telemetryStreamService } from '../services/telemetryStream.service.js';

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

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: this.maxPayloadBytes,
    });

    this.upgradeHandler = (request, socket, head) => {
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

      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.wss.emit('connection', ws, request);
      });
    };

    httpServer.on('upgrade', this.upgradeHandler);

    this.wss.on('connection', (socket, request) => {
      this.handleConnection(socket, request);
    });

    this.telemetrySubscription =
      telemetryStreamService.getStream().subscribe((event) => {
        this.broadcastTelemetry(event);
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
        socket.ping();
      });
    }, this.heartbeatIntervalMs);

    this.heartbeatTimer.unref?.();

    logger.info('Native WebSocket gateway attached.');
    return this;
  }

  handleConnection(socket, request) {
    const connectionId = randomUUID();

    this.clients.set(socket, {
      connectionId,
      isAlive: true,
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

    try {
      const result = await telemetryStreamService.handleLiveTelemetry(
        frame.payload,
        {
          clientId: this.clients.get(socket)?.connectionId,
          channel: 'websocket',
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
          this.broadcastTelemetry({
            type: 'rule_execution',
            ...alert,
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
