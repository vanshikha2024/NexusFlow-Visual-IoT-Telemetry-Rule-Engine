// Demo data source: generates believable readings so the canvas can be
// developed and demonstrated without a running backend.
const PROFILES = {
  turbineSensor: { min: 1400, max: 2000, step: 70 },
  temperatureSensor: { min: 55, max: 100, step: 4 },
  humiditySensor: { min: 35, max: 85, step: 3 },
};

export function startSimulator(sensors, onEvent, intervalMs = 1000) {
  const values = {};
  sensors.forEach(({ sensorId, type }) => {
    const p = PROFILES[type] ?? PROFILES.temperatureSensor;
    values[sensorId] = p.min + Math.random() * (p.max - p.min);
  });

  const timer = setInterval(() => {
    sensors.forEach(({ sensorId, type }) => {
      const p = PROFILES[type] ?? PROFILES.temperatureSensor;
      const next = values[sensorId] + (Math.random() - 0.5) * 2 * p.step;
      values[sensorId] = Math.min(p.max, Math.max(p.min, next));
      onEvent({
        type: 'telemetry',
        sensorId,
        value: Number(values[sensorId].toFixed(1)),
        timestamp: new Date().toISOString(),
        simulated: true,
      });
    });
  }, intervalMs);

  return () => clearInterval(timer);
}