import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';

export default function SensorChart({ sensorId, unit, points }) {
  return (
    <div className="sensor-chart">
      <div className="sensor-chart-head">
        <strong>{sensorId || 'Sensor'}</strong>
        <span>last {points.length} readings{unit ? ` · ${unit}` : ''}</span>
      </div>
      {points.length === 0 ? (
        <p className="hint">Waiting for readings…</p>
      ) : (
        <ResponsiveContainer width="100%" height={140}>
          <LineChart data={points} margin={{ top: 6, right: 8, bottom: 0, left: -12 }}>
            <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" />
            <XAxis dataKey="time" hide />
            <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10 }} />
            <Tooltip />
            <Line type="monotone" dataKey="value" stroke="#0ea5e9" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}