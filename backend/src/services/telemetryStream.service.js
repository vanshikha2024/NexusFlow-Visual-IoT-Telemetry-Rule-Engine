import { Subject } from 'rxjs';
import { validateTelemetryRecord } from '../validators/telemetry.validator.js';
import { normalizeTelemetry } from '../compiler/handlers/dataSource.handler.js';

export class TelemetryStreamService {
  constructor() {
    this.liveTelemetry$ = new Subject();
    this.stats = {
      totalReceived: 0,
      totalAccepted: 0,
      totalRejected: 0,
      lastEventAt: null,
    };
  }

  getStream() {
    return this.liveTelemetry$.asObservable();
  }

  getStats() {
    return { ...this.stats };
  }


  handleLiveTelemetry(rawPayload) {
    this.stats.totalReceived += 1;

    const { isValid, errors } = validateTelemetryRecord(rawPayload);

    if (!isValid) {
      this.stats.totalRejected += 1;
      return { accepted: false, event: null, errors };
    }

    const sensorId =
      rawPayload.metadata?.sensorId ||
      rawPayload.sensorId ||
      rawPayload.deviceId ||
      rawPayload.id;

    const timestamp =
      rawPayload.timestamp ??
      rawPayload.time ??
      rawPayload.createdAt ??
      Date.now();

    const event = normalizeTelemetry(
      {
        ...rawPayload,
        sensorId,
        value: rawPayload.value ?? rawPayload.reading,
        timestamp,
        metadata: {
          ...(rawPayload.metadata || {}),
          sensorId,
        },
      },
      sensorId
    );

    this.stats.totalAccepted += 1;
    this.stats.lastEventAt = event.timestamp;

    this.liveTelemetry$.next(event);

    return { accepted: true, event, errors: [] };
  }
}

export const telemetryStreamService = new TelemetryStreamService();
