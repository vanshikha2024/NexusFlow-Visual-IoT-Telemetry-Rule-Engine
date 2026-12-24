
import { createServer } from 'node:http';
import app from './app.js';
import {
  attachWebSocketGateway,
  closeWebSocketGateway,
} from './websocket/index.js';
import { env } from './config/env.js';
import {
  connectDB,
  disconnectDB,
  ensureTelemetryTimeSeriesCollection,
} from './config/db.js';
import { logger } from './utils/logger.js';
import { ruleExecutionService } from './services/ruleExecution.service.js';

let server;

const startServer = async () => {
  try {
    // Connect to MongoDB before starting the HTTP listener.
    const conn = await connectDB();

    if (conn) {
      // Create or verify native Time-Series collection.
      await ensureTelemetryTimeSeriesCollection();

      // Load active workflows after database initialization.
      const result = await ruleExecutionService.loadActiveWorkflows();
      logger.info('Active workflows loaded:', result);
    } else {
      logger.warn(
        'MongoDB unavailable. Starting backend in development fallback mode.'
      );
    }

    // Start Express HTTP listener.
    server = createServer(app);
    attachWebSocketGateway(server);

    server.listen(env.PORT, () => {
      logger.info(
        `NexusFlow backend listening on port ${env.PORT} in ${env.NODE_ENV} mode`
      );
      logger.info(
        `Health check available at http://localhost:${env.PORT}/api/health`
      );
    });
  } catch (error) {
    logger.error('Failed to start server:', error);
    await disconnectDB();
    process.exit(1);
  }
};

// Graceful shutdown handling.
const gracefulShutdown = async (signal) => {
  logger.info(`Received ${signal}. Shutting down gracefully...`);

  ruleExecutionService.stop();
  await closeWebSocketGateway();

  if (server) {
    server.close(async () => {
      logger.info('HTTP server closed.');
      await disconnectDB();
      process.exit(0);
    });

    setTimeout(() => {
      logger.error(
        'Could not close connections in time, forcefully shutting down'
      );
      process.exit(1);
    }, 10000);
  } else {
    await disconnectDB();
    process.exit(0);
  }
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Promise Rejection:', reason);
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  process.exit(1);
});

startServer();
