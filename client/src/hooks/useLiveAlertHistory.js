import { useCallback, useEffect, useRef, useState } from "react";
import { authenticatedFetch } from "../services/authenticatedFetch";
import { getAlertEvents } from "../alerts/alertEvents";

const API_URL = import.meta.env.VITE_SERVER_URL || "http://localhost:5000";
const WS_URL = import.meta.env.VITE_WS_URL || "ws://localhost:5000/ws";

export default function useLiveAlertHistory() {
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const refreshRef = useRef(null);

  const refreshAlerts = useCallback((options = {}) => {
    if (options.manual) setLoading(true);
    refreshRef.current?.(options);
  }, []);

  useEffect(() => {
    let disposed = false;
    let socket;
    let refreshTimer;
    let reconnectTimer;
    let controller;
    let inFlight = false;
    let pending = false;
    let revision = 0;
    let reconnectDelay = 1000;

    // Coalesce bursts and never overlap history requests. An update that
    // arrives during a request queues one subsequent request.
    function requestRefresh({ manual = false, invalidate = false } = {}) {
      if (disposed) return;
      pending = true;
      if (invalidate) revision += 1;
      if (inFlight || refreshTimer !== undefined) return;

      refreshTimer = setTimeout(async () => {
        refreshTimer = undefined;
        if (disposed) return;

        inFlight = true;
        pending = false;
        const requestRevision = revision;
        controller = new AbortController();

        try {
          const response = await authenticatedFetch(
            `${API_URL}/api/execution-history?limit=50`,
            { signal: controller.signal }
          );

          if (!response.ok) {
            throw new Error(`Request failed: ${response.status}`);
          }

          const result = await response.json();

          if (!disposed && requestRevision === revision) {
            setAlerts(getAlertEvents(result.data?.executions || []));
            setError("");
          }
        } catch (err) {
          if (!disposed && requestRevision === revision && err.name !== "AbortError") {
            console.error("Failed to fetch alerts:", err);
            setError("Unable to load alerts. Please try again.");
          }
        } finally {
          controller = undefined;
          inFlight = false;

          if (!disposed) {
            setLoading(false);
            if (pending) requestRefresh();
          }
        }
      }, manual ? 0 : 250);
    }

    function connect() {
      if (disposed) return;

      try {
        socket = new WebSocket(WS_URL);
      } catch (err) {
        console.error("Unable to open alert WebSocket:", err);
        return;
      }

      socket.onopen = () => {
        reconnectDelay = 1000;
        // Catch up on history written while the socket was disconnected.
        requestRefresh();
      };

      socket.onmessage = (message) => {
        try {
          const frame = JSON.parse(message.data);

          if (frame.type === "execution_history_changed") {
            requestRefresh();
          }
        } catch (err) {
          console.error("Invalid WebSocket frame:", err);
        }
      };

      socket.onclose = () => {
        if (disposed) return;
        reconnectTimer = setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 15000);
      };
    }

    refreshRef.current = requestRefresh;
    requestRefresh();
    connect();

    // Fall back to REST only while the authenticated socket is unavailable.
    const fallbackTimer = setInterval(() => {
      if (socket?.readyState !== WebSocket.OPEN) requestRefresh();
    }, 10000);

    return () => {
      disposed = true;
      refreshRef.current = null;
      clearTimeout(refreshTimer);
      clearTimeout(reconnectTimer);
      clearInterval(fallbackTimer);
      controller?.abort();

      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onclose = null;
        socket.close();
      }
    };
  }, []);

  return { alerts, setAlerts, loading, error, setError, refreshAlerts };
}
