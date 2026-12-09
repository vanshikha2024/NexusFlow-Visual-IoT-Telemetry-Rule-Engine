import { WebSocketServer, WebSocket } from 'ws';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { telemetryStreamService } from '../services/telemetryStream.service.js';

const SUPPORTED_WS_PATHS = new Set([env.WS_PATH, '/ws']);

/**
 * Safely serializes and transmits a JSON frame if the WebSocket connection is open.
 * Never throws if the client disconnected mid-flight.
 *
 * @param {import('ws').WebSocket} ws
 * @param {Object} payload
 * @returns {boolean} True if frame was queued for sending
 */
export const safeSendJson = (ws, payload) => {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    return false;
  }

  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch (err) {
    logger.warn(`Failed to send WebSocket message: ${err.message}`);
    return false;
  }
};

/**
 * Parses and validates the outer WebSocket message envelope.
 * Supports:
 * - { type: 'telemetry', payload: { ... } } or { type: 'telemetry', data: { ... } }
 * - Direct telemetry payload { sensorId: '...', value: 85.5, ... } (when 'type' is omitted)
 * - Control frames: { type: 'ping' }, { type: 'subscribe_workflow', workflowId }, { type: 'unsubscribe_workflow', workflowId }
 *
 * @param {Buffer|string} rawData
 * @returns {{ ok: true, kind: string, payload?: any, workflowId?: string } | { ok: false, code: string, message: string, errors?: Array }}
 */
export const parseWebSocketFrame = (rawData) => {
  let rawText;
  if (typeof rawData === 'string') {
    rawText = rawData;
  } else if (Buffer.isBuffer(rawData)) {
    rawText = rawData.toString('utf8');
  } else if (rawData instanceof ArrayBuffer) {
    rawText = Buffer.from(rawData).toString('utf8');
  } else if (Array.isArray(rawData)) {
    rawText = Buffer.concat(rawData).toString('utf8');
  } else {
    return {
      ok: false,
      code: 'INVALID_MESSAGE_FORMAT',
      message: 'Unsupported WebSocket frame binary representation.',
    };
  }

  if (!rawText || rawText.trim() === '') {
    return {
      ok: false,
      code: 'INVALID_JSON',
      message: 'WebSocket message payload cannot be empty.',
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return {
      ok: false,
      code: 'INVALID_JSON',
      message: `Malformed JSON in WebSocket message: ${err.message}`,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      code: 'INVALID_MESSAGE_FORMAT',
      message: 'WebSocket message must be a non-null JSON object.',
    };
  }

  // Handle explicit message envelope 'type'
  if (parsed.type !== undefined) {
    if (typeof parsed.type !== 'string' || parsed.type.trim() === '') {
      return {
        ok: false,
        code: 'INVALID_MESSAGE_FORMAT',
        message: 'Message field "type" must be a non-empty string.',
      };
    }

    const msgType = parsed.type.trim().toLowerCase();

    if (msgType === 'ping') {
      return { ok: true, kind: 'ping' };
    }

    if (msgType === 'subscribe_workflow' || msgType === 'unsubscribe_workflow') {
      const workflowId = parsed.workflowId ?? parsed.payload?.workflowId;
      if (!workflowId || typeof workflowId !== 'string' || workflowId.trim() === '') {
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: `Message "${msgType}" requires a non-empty string "workflowId".`,
          errors: [{ field: 'workflowId', message: 'workflowId is required and must be a non-empty string.' }],
        };
      }
      return {
        ok: true,
        kind: msgType,
        workflowId: workflowId.trim(),
      };
    }

    if (msgType === 'telemetry') {
      let telemetryPayload;
      if (parsed.payload !== undefined) {
        telemetryPayload = parsed.payload;
      } else if (parsed.data !== undefined) {
        telemetryPayload = parsed.data;
      } else {
        // Support flat { type: 'telemetry', sensorId: '...', value: ... }
        const { type, ...rest } = parsed;
        telemetryPayload = rest;
      }

      return {
        ok: true,
        kind: 'telemetry',
        payload: telemetryPayload,
        ...(typeof parsed.workflowId === 'string' && parsed.workflowId.trim() !== ''
          ? { workflowId: parsed.workflowId.trim() }
          : {}),
      };
    }

    return {
      ok: false,
      code: 'UNSUPPORTED_MESSAGE_TYPE',
      message: `Unsupported WebSocket message type: "${parsed.type}". Supported types: telemetry, ping, subscribe_workflow, unsubscribe_workflow.`,
    };
  }

  // Fallback: raw telemetry object without explicit 'type' wrapper
  return {
    ok: true,
    kind: 'telemetry',
    payload: parsed,
  };
};

/**
 * WebSocket Telemetry Gateway
 *
 * Attaches a single WebSocketServer instance to the existing Express HTTP server
 * using noServer upgrade routing (zero duplicate HTTP or WebSocket servers).
 */
export class TelemetryWebSocketGateway {
  /**
   * @param {Object} [options={}]
   * @param {import('../services/telemetryStream.service.js').TelemetryStreamService} [options.streamService]
   * @param {string} [options.path]
   * @param {Array<string>} [options.allowedPaths]
   * @param {number} [options.heartbeatIntervalMs]
   * @param {number} [options.maxPayloadBytes]
   */
  constructor(options = {}) {
    this.streamService = options.streamService || telemetryStreamService;
    this.primaryPath = options.path || env.WS_PATH;
    this.allowedPaths = new Set(options.allowedPaths || [this.primaryPath, ...SUPPORTED_WS_PATHS]);
    this.heartbeatIntervalMs =
      options.heartbeatIntervalMs !== undefined
        ? options.heartbeatIntervalMs
        : env.WS_HEARTBEAT_INTERVAL_MS;
    this.maxPayloadBytes = options.maxPayloadBytes || env.WS_MAX_PAYLOAD_BYTES;

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: this.maxPayloadBytes,
    });

    this.httpServer = null;
    this.upgradeListener = null;
    this.heartbeatTimer = null;
    this.clients = new Map(); // connectionId -> { id, ws, connectedAt, remoteAddress, isAlive, subscribedWorkflows }

    this.stats = {
      totalConnections: 0,
      totalMessagesReceived: 0,
      totalTelemetryAccepted: 0,
      totalValidationErrors: 0,
      totalSocketErrors: 0,
    };

    this._setupWssHandlers();
  }

  /**
   * Wires WebSocketServer connection and error events.
   */
  _setupWssHandlers() {
    this.wss.on('connection', (ws, req) => {
      const connectionId = `ws_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
      const remoteAddress = req?.socket?.remoteAddress || 'unknown';
      const requestPath = req?.url || this.primaryPath;

      const clientState = {
        id: connectionId,
        ws,
        connectedAt: new Date().toISOString(),
        remoteAddress,
        isAlive: true,
        subscribedWorkflows: new Set(),
        messageQueue: Promise.resolve(),
      };

      this.clients.set(connectionId, clientState);
      this.stats.totalConnections += 1;

      logger.info(
        `WebSocket client connected: ${connectionId} (${remoteAddress}) on ${requestPath} [active=${this.clients.size}]`
      );

      // Acknowledge connection per Day 1 protocol
      safeSendJson(ws, {
        type: 'connected',
        connectionId,
        path: requestPath,
        serverTime: new Date().toISOString(),
      });

      ws.on('pong', () => {
        clientState.isAlive = true;
      });

      ws.on('message', (rawData) => {
        clientState.messageQueue = clientState.messageQueue
          .then(() => this._handleIncomingMessage(clientState, rawData))
          .catch((err) => {
            logger.error(`Unexpected WebSocket handler error for ${connectionId}: ${err.message}`);
            safeSendJson(ws, {
              type: 'error',
              code: 'INTERNAL_ERROR',
              message: 'Internal error processing WebSocket message.',
            });
          });
      });

      ws.on('close', (code, reasonBuffer) => {
        this.clients.delete(connectionId);
        const reason = reasonBuffer ? reasonBuffer.toString('utf8') : '';
        logger.info(
          `WebSocket client disconnected: ${connectionId} (code=${code}${reason ? `, reason="${reason}"` : ''}) [active=${this.clients.size}]`
        );
      });

      ws.on('error', (err) => {
        this.stats.totalSocketErrors += 1;
        logger.error(`WebSocket socket error on client ${connectionId}: ${err.message}`);
      });
    });

    this.wss.on('error', (err) => {
      this.stats.totalSocketErrors += 1;
      logger.error(`WebSocketServer error: ${err.message}`);
    });
  }

  /**
   * Handles, validates, and routes an incoming WebSocket message.
   *
   * @param {Object} clientState
   * @param {Buffer|string} rawData
   */
  async _handleIncomingMessage(clientState, rawData) {
    this.stats.totalMessagesReceived += 1;
    const { id: connectionId, ws } = clientState;

    const frame = parseWebSocketFrame(rawData);
    if (!frame.ok) {
      this.stats.totalValidationErrors += 1;
      logger.warn(
        `WebSocket validation failure from ${connectionId} [${frame.code}]: ${frame.message}`
      );
      safeSendJson(ws, {
        type: 'error',
        code: frame.code,
        message: frame.message,
        ...(frame.errors ? { errors: frame.errors } : {}),
      });
      return;
    }

    if (frame.kind === 'ping') {
      safeSendJson(ws, {
        type: 'pong',
        serverTime: new Date().toISOString(),
      });
      return;
    }

    if (frame.kind === 'subscribe_workflow') {
      clientState.subscribedWorkflows.add(frame.workflowId);
      logger.debug(`Client ${connectionId} subscribed to workflow ${frame.workflowId}`);
      safeSendJson(ws, {
        type: 'subscribed',
        workflowId: frame.workflowId,
        serverTime: new Date().toISOString(),
      });
      return;
    }

    if (frame.kind === 'unsubscribe_workflow') {
      clientState.subscribedWorkflows.delete(frame.workflowId);
      logger.debug(`Client ${connectionId} unsubscribed from workflow ${frame.workflowId}`);
      safeSendJson(ws, {
        type: 'unsubscribed',
        workflowId: frame.workflowId,
        serverTime: new Date().toISOString(),
      });
      return;
    }

    if (frame.kind === 'telemetry') {
      const result = await this.streamService.handleLiveTelemetry(frame.payload, {
        clientId: connectionId,
        remoteAddress: clientState.remoteAddress,
        channel: 'websocket',
        ...(frame.workflowId ? { workflowId: frame.workflowId } : {}),
      });

      if (!result.accepted) {
        this.stats.totalValidationErrors += 1;
        safeSendJson(ws, {
          type: 'error',
          code: 'VALIDATION_ERROR',
          message: 'Telemetry validation failed.',
          errors: result.errors,
        });
        return;
      }

      this.stats.totalTelemetryAccepted += 1;

      // Send ack only if client is still open
      safeSendJson(ws, {
        type: 'telemetry_ack',
        sensorId: result.event.sensorId,
        timestamp: result.event.timestamp,
        matchedWorkflows: result.matchedWorkflows,
      });

      // Broadcast any triggered rule execution results (populated once Day 3 runtime is wired)
      if (Array.isArray(result.alerts) && result.alerts.length > 0) {
        for (const alert of result.alerts) {
          this.broadcastRuleExecution(alert);
        }
      }
    }
  }

  /**
   * Attaches this gateway to the shared Node.js HTTP server instance.
   * Ensures a single server handles both Express REST routes and WebSocket upgrades.
   *
   * @param {import('http').Server} httpServer
   * @returns {TelemetryWebSocketGateway}
   */
  attach(httpServer) {
    if (!httpServer || typeof httpServer.on !== 'function') {
      throw new Error('A valid HTTP server instance is required to attach WebSocket gateway.');
    }

    if (this.httpServer === httpServer) {
      return this;
    }

    if (this.httpServer) {
      throw new Error('WebSocket gateway is already attached to an HTTP server instance.');
    }

    this.httpServer = httpServer;
    this.upgradeListener = (request, socket, head) => {
      let pathname = '/';
      try {
        const parsedUrl = new URL(request.url || '/', 'http://localhost');
        pathname = parsedUrl.pathname;
      } catch {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        socket.destroy();
        return;
      }

      if (!this.allowedPaths.has(pathname)) {
        logger.warn(`Rejected WebSocket upgrade on unsupported path: ${pathname}`);
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.wss.emit('connection', ws, request);
      });
    };

    this.httpServer.on('upgrade', this.upgradeListener);

    if (this.heartbeatIntervalMs > 0) {
      this.heartbeatTimer = setInterval(() => {
        for (const [id, client] of this.clients.entries()) {
          if (!client.isAlive) {
            logger.warn(`Terminating unresponsive WebSocket client: ${id}`);
            this.clients.delete(id);
            client.ws.terminate();
            continue;
          }
          client.isAlive = false;
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        }
      }, this.heartbeatIntervalMs);
      this.heartbeatTimer.unref?.();
    }

    logger.info(`WebSocket telemetry gateway attached at paths: ${Array.from(this.allowedPaths).join(', ')}`);
    return this;
  }

  /**
   * Broadcasts a RuleExecutionResult frame to open subscribed clients.
   * Safe against disconnected or closing sockets.
   *
   * @param {Object} ruleResult
   * @returns {number} Number of clients sent the broadcast
   */
  broadcastRuleExecution(ruleResult) {
    if (!ruleResult || typeof ruleResult !== 'object') return 0;

    let sentCount = 0;
    const frame = {
      type: 'rule_execution',
      ...ruleResult,
    };

    for (const client of this.clients.values()) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      const hasSubscriptions = client.subscribedWorkflows.size > 0;
      if (
        !hasSubscriptions ||
        !ruleResult.workflowId ||
        client.subscribedWorkflows.has(ruleResult.workflowId)
      ) {
        if (safeSendJson(client.ws, frame)) {
          sentCount += 1;
        }
      }
    }

    return sentCount;
  }

  /**
   * Removes stale workflow subscription references across connected clients
   * (e.g. when a workflow is deleted).
   *
   * @param {string} workflowId
   * @returns {number} Number of client subscriptions removed
   */
  pruneWorkflowSubscriptions(workflowId) {
    if (!workflowId) return 0;
    let removed = 0;
    for (const client of this.clients.values()) {
      if (client.subscribedWorkflows.delete(workflowId)) {
        removed += 1;
      }
    }
    return removed;
  }

  /**
   * Returns current gateway connection & throughput statistics.
   */
  getStats() {
    return {
      activeConnections: this.clients.size,
      primaryPath: this.primaryPath,
      ...this.stats,
    };
  }

  /**
   * Gracefully shuts down the WebSocket gateway, closing client sockets and detaching listeners.
   *
   * @returns {Promise<void>}
   */
  async close() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.httpServer && this.upgradeListener) {
      this.httpServer.off('upgrade', this.upgradeListener);
      this.upgradeListener = null;
      this.httpServer = null;
    }

    for (const client of this.clients.values()) {
      try {
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.close(1001, 'Server shutting down');
        } else {
          client.ws.terminate();
        }
      } catch {
        // Safe cleanup
      }
    }
    this.clients.clear();

    await new Promise((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}

let defaultGateway = null;

/**
 * Attaches the singleton WebSocket telemetry gateway to the HTTP server.
 * Prevents creating duplicate WebSocket servers.
 *
 * @param {import('http').Server} httpServer
 * @param {Object} [options={}]
 * @returns {TelemetryWebSocketGateway}
 */
export const attachWebSocketGateway = (httpServer, options = {}) => {
  if (!defaultGateway) {
    defaultGateway = new TelemetryWebSocketGateway(options);
  }
  return defaultGateway.attach(httpServer);
};

/**
 * Returns the active singleton WebSocket gateway instance, if initialized.
 */
export const getWebSocketGateway = () => defaultGateway;

/**
 * Closes and resets the active singleton WebSocket gateway.
 */
export const closeWebSocketGateway = async () => {
  if (defaultGateway) {
    await defaultGateway.close();
    defaultGateway = null;
  }
};
