
import {
  Thermometer,
  Droplets,
  Cpu,
  TrendingUp,
} from "lucide-react";

import useTelemetry from "../hooks/useTelemetry";

function SensorCards() {
  const { sensors, loading, error } = useTelemetry();

  // Collect latest readings from all sensors.
  const latestRecords = sensors
    .map((sensor) => sensor.records[0])
    .filter(Boolean);

  // Find latest temperature reading.
  const temperatureRecord = latestRecords
    .filter((record) =>
      ["°C", "C", "Celsius"].includes(record.unit)
    )
    .sort(
      (a, b) =>
        new Date(b.timestamp) - new Date(a.timestamp)
    )[0];

  // Find latest humidity reading.
  const humidityRecord = latestRecords
    .filter((record) =>
      ["%", "percent", "RH"].includes(record.unit)
    )
    .sort(
      (a, b) =>
        new Date(b.timestamp) - new Date(a.timestamp)
    )[0];

  const temperature = temperatureRecord?.value;
  const humidity = humidityRecord?.value;

  const cards = [
    {
      title: "Temperature",
      value: temperature ?? "--",
      unit: temperature !== undefined ? "°C" : "",
      status:
        temperature === undefined
          ? "No data"
          : Number(temperature) > 80
            ? "Above normal"
            : "Normal range",
      icon: Thermometer,
      color: "orange",
      trend: temperatureRecord
        ? `Sensor: ${temperatureRecord.metadata?.sensorId || "Unknown"}`
        : "Waiting for telemetry",
    },
    {
      title: "Humidity",
      value: humidity ?? "--",
      unit: humidity !== undefined ? "%" : "",
      status:
        humidity === undefined
          ? "No data"
          : Number(humidity) > 70
            ? "High humidity"
            : "Normal range",
      icon: Droplets,
      color: "blue",
      trend: humidityRecord
        ? `Sensor: ${humidityRecord.metadata?.sensorId || "Unknown"}`
        : "Waiting for humidity telemetry",
    },
    {
      title: "Registered Devices",
      value: sensors.length,
      unit: "",
      status: "MongoDB registered sensors",
      icon: Cpu,
      color: "green",
      trend: `${latestRecords.length} with recorded telemetry`,
    },
  ];

  if (loading && sensors.length === 0) {
    return <p>Loading sensor information...</p>;
  }

  if (error && sensors.length === 0) {
    return <p style={{ color: "#f87171" }}>{error}</p>;
  }

  return (
    <section className="sensor-grid">
      {cards.map((sensor) => {
        const Icon = sensor.icon;

        return (
          <div className="sensor-card" key={sensor.title}>
            <div className="sensor-card-top">
              <div>
                <p className="sensor-title">{sensor.title}</p>

                <div className="sensor-value">
                  {sensor.value}
                  <span>{sensor.unit}</span>
                </div>
              </div>

              <div className={`sensor-icon ${sensor.color}`}>
                <Icon size={23} />
              </div>
            </div>

            <div className="sensor-card-bottom">
              <span className={`sensor-status ${sensor.color}`}>
                <span className="status-dot"></span>
                {sensor.status}
              </span>

              <span className="sensor-change">
                <TrendingUp size={14} />
                Live data
              </span>
            </div>

            <p className="sensor-trend">{sensor.trend}</p>
          </div>
        );
      })}
    </section>
  );
}

export default SensorCards;
