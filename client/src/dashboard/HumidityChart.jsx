
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer
} from "recharts";

import useTelemetry from "../hooks/useTelemetry";

function HumidityChart() {
  const { sensors, loading, error } = useTelemetry();

  const humidityRecords = sensors
    .flatMap((sensor) =>
      sensor.records.map((record) => ({
        ...record,
        sensorId: sensor.sensorId
      }))
    )
    .filter((record) =>
      ["%", "percent", "RH"].includes(record.unit)
    )
    .sort(
      (a, b) =>
        new Date(a.timestamp) - new Date(b.timestamp)
    )
    .slice(-30);

  const humidityData = humidityRecords.map((record) => ({
    time: new Date(record.timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit"
    }),
    humidity: Number(record.value)
  }));

  const currentValue =
    humidityRecords.length > 0
      ? Number(humidityRecords[humidityRecords.length - 1].value)
      : null;

  return (
    <div className="panel-card chart-card">
      <div className="chart-header">
        <div>
          <h3>Humidity Monitoring</h3>
          <p>Live environmental humidity readings</p>
        </div>

        <span className="chart-unit">%</span>
      </div>

      <div className="chart-current-value">
        {currentValue !== null ? currentValue : "--"}
        <span> %</span>
      </div>

      {loading ? (
        <p>Loading humidity telemetry...</p>
      ) : error ? (
        <p>Unable to load humidity data: {error}</p>
      ) : humidityData.length === 0 ? (
        <div style={{ height: 260, display: "grid", placeItems: "center" }}>
          <p>No humidity telemetry available.</p>
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={260}>
          <LineChart
            data={humidityData}
            margin={{ top: 15, right: 10, left: -15, bottom: 5 }}
          >
            <CartesianGrid
              stroke="#263244"
              strokeDasharray="4 4"
            />

            <XAxis
              dataKey="time"
              stroke="#94a3b8"
              tick={{ fontSize: 11 }}
            />

            <YAxis
              stroke="#94a3b8"
              tick={{ fontSize: 11 }}
              domain={[0, 100]}
            />

            <Tooltip
              contentStyle={{
                background: "#1e293b",
                border: "1px solid #334155",
                borderRadius: "8px",
                color: "#fff"
              }}
              formatter={(value) => [`${value}%`, "Humidity"]}
            />

            <Line
              type="monotone"
              dataKey="humidity"
              stroke="#2dd4bf"
              strokeWidth={3}
              dot={{ fill: "#2dd4bf", r: 4 }}
              activeDot={{ r: 7 }}
            />
          </LineChart>
        </ResponsiveContainer>
      )}

      <p className="chart-note">
        {humidityRecords.length > 0
          ? "Live telemetry · Environmental monitoring"
          : "Waiting for humidity sensor readings"}
      </p>
    </div>
  );
}

export default HumidityChart;
