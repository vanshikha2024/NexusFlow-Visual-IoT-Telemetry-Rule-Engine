
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

import useTelemetry from "../hooks/useTelemetry";

function TemperatureChart() {
  const { sensors, loading, error, liveConnected } = useTelemetry();

  const temperatureSensor = sensors
    .map((sensor) => ({
      ...sensor,
      records: sensor.records
        .filter((record) =>
          ["°C", "C", "Celsius"].includes(record.unit)
        )
        .sort(
          (a, b) =>
            new Date(b.timestamp) - new Date(a.timestamp)
        ),
    }))
    .filter((sensor) => sensor.records.length > 0)
    .sort(
      (a, b) =>
        new Date(b.records[0].timestamp) -
        new Date(a.records[0].timestamp)
    )[0];

  const records = temperatureSensor?.records || [];

  const chartData = records
    .filter((record) =>
      ["°C", "C", "Celsius"].includes(record.unit)
    )
    .slice(0, 30)
    .reverse()
    .map((record) => ({
      time: new Date(record.timestamp).toLocaleTimeString(),
      temperature: Number(record.value),
    }))
    .filter((record) => Number.isFinite(record.temperature));

  const currentValue = chartData.length
    ? chartData[chartData.length - 1].temperature
    : null;

  return (
    <div className="panel-card chart-card">
      <div className="chart-header">
        <div>
          <h3>Temperature Monitoring</h3>
          <p>
            {liveConnected ? "WebSocket connected" : "Waiting for live connection"}
          </p>
        </div>
        <span className="chart-unit">°C</span>
      </div>

      <div className="chart-current-value">
        {currentValue !== null ? currentValue.toFixed(1) : "--"}
        <span> °C</span>
      </div>

      {loading ? (
        <p>Loading temperature telemetry...</p>
      ) : error ? (
        <p>{error}</p>
      ) : chartData.length === 0 ? (
        <p>No temperature telemetry available.</p>
      ) : (
        <ResponsiveContainer width="100%" height={260}>
          <LineChart
            data={chartData}
            margin={{ top: 15, right: 10, left: -15, bottom: 5 }}
          >
            <CartesianGrid stroke="#263244" strokeDasharray="4 4" />
            <XAxis dataKey="time" stroke="#94a3b8" tick={{ fontSize: 11 }} />
            <YAxis stroke="#94a3b8" tick={{ fontSize: 11 }} />
            <Tooltip
              contentStyle={{
                background: "#1e293b",
                border: "1px solid #334155",
                borderRadius: "8px",
                color: "#fff",
              }}
              formatter={(value) => [`${value} °C`, "Temperature"]}
            />
            <Line
              type="monotone"
              dataKey="temperature"
              stroke="#38bdf8"
              strokeWidth={3}
              dot={{ fill: "#38bdf8", r: 4 }}
              activeDot={{ r: 7 }}
            />
          </LineChart>
        </ResponsiveContainer>
      )}

      <p className="chart-note">
        Source: MongoDB telemetry and live WebSocket updates
      </p>
    </div>
  );
}

export default TemperatureChart;
