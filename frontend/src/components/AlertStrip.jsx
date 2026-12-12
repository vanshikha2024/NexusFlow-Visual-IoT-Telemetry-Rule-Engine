export default function AlertStrip({ alerts }) {
  if (alerts.length === 0) return null;
  return (
    <div className="alert-strip">
      <strong>Recent alerts</strong>
      <ul>
        {alerts.map((a) => (
          <li key={a.key}><span>{a.time}</span> {a.text}</li>
        ))}
      </ul>
    </div>
  );
}