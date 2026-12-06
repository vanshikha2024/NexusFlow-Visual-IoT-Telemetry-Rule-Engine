
import { Server } from 'socket.io';
import { Subject } from 'rxjs';

let io = null;

// Shared server-side stream for live RxJS workflows.
const telemetrySubject = new Subject();

export const initializeTelemetrySocket = (httpServer) => {
  io = new Server(httpServer, {
    cors: {
      origin: process.env.CLIENT_URL || '*',
      methods: ['GET', 'POST'],
    },
  });

  io.on('connection', (socket) => {
    socket.emit('telemetry:connected', {
      success: true,
      message: 'Connected to NexusFlow telemetry stream',
    });

    socket.on('disconnect', () => {
      // Client disconnected.
    });
  });

  return io;
};

export const broadcastTelemetry = (telemetry) => {
  if (!io) return false;

  // Feed the server-side RxJS pipeline.
  telemetrySubject.next(telemetry);

  // Preserve the existing WebSocket broadcast.
  io.emit('telemetry:new', telemetry);

  return true;
};

export const getTelemetrySocket = () => io;

// Observable used by continuous live telemetry workflows.
export const getTelemetryStream = () =>
  telemetrySubject.asObservable();
