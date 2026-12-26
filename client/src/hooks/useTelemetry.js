
import { useCallback, useEffect, useState } from "react";
import {
  getSensorTelemetry,
  getTelemetryDevices,
} from "../services/api";

const WS_URL =
  import.meta.env.VITE_WS_URL || "ws://localhost:5000/ws";

export default function useTelemetry() {
  const [sensors, setSensors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [liveConnected, setLiveConnected] = useState(false);

  
const fetchTelemetry = useCallback(async () => {
  try {
    setError(null);

    const devices = await getTelemetryDevices();

    const results = await Promise.all(
      devices.map(async (device) => {
        const sensorId = device.sensorId;

        const records = await getSensorTelemetry(sensorId, {
          limit: 100,
        });

        const sortedRecords = Array.isArray(records)
          ? [...records].sort(
              (a, b) =>
                new Date(b.timestamp).getTime() -
                new Date(a.timestamp).getTime()
            )
          : [];

        return { sensorId, records: sortedRecords };
      })
    );

    setSensors(results);
  } catch (err) {
    console.error("Telemetry fetch failed:", err);
    setError(err.message || "Unable to load telemetry");
  } finally {
    setLoading(false);
  }
}, []);

  // Initial REST loading and periodic refresh.
  useEffect(() => {
    let cancelled = false;

    const initialLoad = async () => {
      await fetchTelemetry();
    };

    if (!cancelled) {
      void initialLoad();
    }

    const intervalId = setInterval(fetchTelemetry, 5000);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [fetchTelemetry]);
  // Native WebSocket connection.
  useEffect(() => {
    let socket;
    let reconnectTimer;
    let reconnectDelay = 1000;
    let disposed = false;

    const connect = () => {
      if (disposed) return;

      socket = new WebSocket(WS_URL);

      socket.onopen = () => {
        console.log("Native telemetry WebSocket connected");
        setLiveConnected(true);
        reconnectDelay = 1000;
      };

      socket.onmessage = (message) => {
        try {
          const frame = JSON.parse(message.data);

          if (frame.type !== "telemetry") return;

          const record = frame.payload;

          const sensorId =
            record?.metadata?.sensorId || record?.sensorId;

          if (!sensorId) return;

          setSensors((currentSensors) => {
            const existingSensor = currentSensors.find(
              (sensor) => sensor.sensorId === sensorId
            );

            if (!existingSensor) {
              return [
                ...currentSensors,
                { sensorId, records: [record] },
              ];
            }

            return currentSensors.map((sensor) => {
              if (sensor.sensorId !== sensorId) return sensor;

              const updatedRecords = [
                record,
                ...sensor.records.filter((existing) => {
                  if (record._id && existing._id) {
                    return existing._id !== record._id;
                  }

                  return !(
                    existing.timestamp === record.timestamp &&
                    existing.value === record.value
                  );
                }),
              ]
                .sort(
                  (a, b) =>
                    new Date(b.timestamp).getTime() -
                    new Date(a.timestamp).getTime()
                )
                .slice(0, 100);

              return {
                ...sensor,
                records: updatedRecords,
              };
            });
          });
        } catch (err) {
          console.error("Invalid telemetry WebSocket message:", err);
        }
      };

      socket.onerror = (err) => {
        console.error("Telemetry WebSocket error:", err);
        setLiveConnected(false);
      };

      socket.onclose = () => {
        setLiveConnected(false);

        if (disposed) return;

        reconnectTimer = setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 10000);
      };
    };

    connect();

    return () => {
      disposed = true;
      clearTimeout(reconnectTimer);

      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.close();
      }
    };
  }, []);

  return {
    sensors,
    loading,
    error,
    liveConnected,
    refreshTelemetry: fetchTelemetry,
  };
}
