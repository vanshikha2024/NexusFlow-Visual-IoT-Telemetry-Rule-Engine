import { useCallback, useEffect, useState } from "react";
import {
  Wifi,
  WifiOff,
  Clock,
  Activity,
  RefreshCw,
} from "lucide-react";
import { getTelemetryDevices } from "../services/api";

function formatLastSeen(timestamp) {
  if (!timestamp) return "Unknown";

  const date = new Date(timestamp);

  if (Number.isNaN(date.getTime())) return "Unknown";

  return date.toLocaleString();
}

function getDeviceStatus(timestamp) {
  if (!timestamp) return "Offline";

  const elapsed = Date.now() - new Date(timestamp).getTime();

  // Consider a device online only if telemetry arrived
  // within the last 60 seconds.
  return elapsed >= 0 && elapsed <= 60000 ? "Online" : "Offline";
}

function DeviceStatus({ fullPage = false }) {
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  
  const loadDevices = useCallback(async () => {
    setLoading(true);

    try {
      setError("");
      const data = await getTelemetryDevices();
      setDevices(data);
    } catch (err) {
      setError(err.message || "Unable to load devices");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const initialLoad = async () => {
      try {
        const data = await getTelemetryDevices();

        if (!cancelled) {
          setDevices(data);
          setError("");
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || "Unable to load devices");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void initialLoad();

    const interval = setInterval(loadDevices, 15000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [loadDevices]);

  const onlineCount = devices.filter(
    (device) => getDeviceStatus(device.timestamp) === "Online"
  ).length;

  const offlineCount = devices.length - onlineCount;

  return (
    <div className={`panel-card device-panel ${fullPage ? "device-page" : ""}`}>
      <div className="panel-heading">
        <div>
          <h3>{fullPage ? "Devices" : "Device Monitoring"}</h3>
          <p className="panel-subtitle">
            Live sensor data from MongoDB
          </p>
        </div>

        <button
          type="button"
          onClick={loadDevices}
          title="Refresh devices"
          disabled={loading}
          style={{
            background: "transparent",
            border: "none",
            color: "#38bdf8",
            cursor: "pointer",
          }}
        >
          <RefreshCw
            size={19}
            className={loading ? "refresh-spinning" : ""}
          />
        </button>
      </div>

      <div className="device-summary">
        <div>
          <span className="summary-number online-text">
            {onlineCount}
          </span>
          <span className="summary-label">Online</span>
        </div>

        <div>
          <span className="summary-number offline-text">
            {offlineCount}
          </span>
          <span className="summary-label">Offline</span>
        </div>

        <div>
          <span className="summary-number">{devices.length}</span>
          <span className="summary-label">Total</span>
        </div>
      </div>

      {loading && (
        <p className="panel-subtitle">Loading devices...</p>
      )}

      {error && (
        <p style={{ color: "#f87171" }}>
          {error}
        </p>
      )}

      {!loading && !error && devices.length === 0 && (
        <p className="panel-subtitle">
          No telemetry devices found.
        </p>
      )}

      <div className="device-list">
        {devices.map((device) => {
          const status = getDeviceStatus(device.timestamp);
          const sensorType =
            device.metadata?.sensorType || device.unit || "Sensor";
          const location = device.metadata?.location;

          return (
            <div className="device-row" key={device.sensorId}>
              <div className="device-icon">
                <Activity size={19} />
              </div>

              <div className="device-info">
                <strong>{device.sensorId}</strong>
                <span>
                  {sensorType}
                  {location ? ` · ${location}` : ""}
                </span>
                <span>
                  Latest reading: {device.value ?? "N/A"}{" "}
                  {device.unit || ""}
                </span>
              </div>

              <div className="device-status-info">
                <span
                  className={`device-badge ${
                    status === "Online"
                      ? "device-online"
                      : "device-offline"
                  }`}
                >
                  {status === "Online" ? (
                    <Wifi size={12} />
                  ) : (
                    <WifiOff size={12} />
                  )}
                  {status}
                </span>

                <small>
                  <Clock size={11} />
                  {formatLastSeen(device.timestamp)}
                </small>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default DeviceStatus;
