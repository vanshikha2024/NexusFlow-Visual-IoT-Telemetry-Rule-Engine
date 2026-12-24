import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

const API_URL = import.meta.env.VITE_SERVER_URL || "http://localhost:5000";

function getAlertEvents(executions) {
  const events = [];

  executions.forEach((execution) => {
    const storedAlerts = execution.results?.alerts || [];

    storedAlerts.forEach((alert, index) => {
      events.push({
        id: `${execution._id}-alert-${index}`,
        title: alert.isMock
          ? "SMS Alert Simulated"
          : "SMS Alert Triggered",
        message:
          alert.config?.message ||
          alert.message ||
          "SMS notification event.",
        workflow: execution.workflowName,
        mode: execution.mode,
        severity: "Warning",
        time: alert.timestamp || execution.executedAt,
      });
    });

    (execution.executionLog || []).forEach((node, index) => {
      const name = (node.nodeName || "").toLowerCase();
      const output = node.output || {};

      let title = "";
      let message = "";
      let severity = "Info";

      if (name.includes("threshold") && node.output === true) {
        title = "Threshold Condition Triggered";
        message = "A workflow threshold condition was met.";
        severity = "Warning";
      } else if (
        name.includes("telegram") &&
        output.delivered === true
      ) {
        title = "Telegram Alert Delivered";
        message = "Telegram notification was delivered successfully.";
      } else if (
        name.includes("webhook") &&
        output.delivered === true
      ) {
        title = "Webhook Delivered";
        message = `Webhook returned HTTP ${output.statusCode ?? "success"}.`;
      } else if (
        ["sms", "telegram", "webhook"].some((type) =>
          name.includes(type)
        ) &&
        node.status === "failed"
      ) {
        title = "Notification Failed";
        message = node.error || "Notification delivery failed.";
        severity = "Critical";
      }

      if (title) {
        events.push({
          id: `${execution._id}-${node.nodeId}-${index}`,
          title,
          message,
          workflow: execution.workflowName,
          mode: execution.mode,
          severity,
          time: execution.executedAt,
        });
      }
    });
  });

  return events.sort(
    (a, b) => new Date(b.time) - new Date(a.time)
  );
}

export default function AlertHistory({ fullPage = false }) {
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const fetchAlerts = async () => {
    try {
      setLoading(true);
      setError("");

      const response = await fetch(
        `${API_URL}/api/execution-history?limit=50`
      );

      if (!response.ok) {
        throw new Error(`Request failed: ${response.status}`);
      }

      const result = await response.json();

      setAlerts(
        getAlertEvents(result.data?.executions || [])
      );
    } catch (err) {
      console.error("Failed to fetch alerts:", err);
      setError("Unable to load alerts. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAlerts();
  }, []);

  return (
    <div className={fullPage ? "alert-history alert-history-full-page" : "alert-history"}>
      <div className="alert-history-header">
        <div>
          <h2>Recent Alerts</h2>
          <p>Recent notification and threshold events</p>
        </div>

        <button
          type="button"
          onClick={fetchAlerts}
          disabled={loading}
        >
          <RefreshCw size={16} />
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {error && <p>{error}</p>}

      {!loading && !error && alerts.length === 0 && (
        <p>No alert events found.</p>
      )}

      <div className="alert-list">
        {(fullPage ? alerts : alerts.slice(0, 5)).map((alert) => (
          <div className="alert-item" key={alert.id}>
            <div>
              <strong>{alert.title}</strong>
              <p>{alert.message}</p>
              <small>
                {new Date(alert.time).toLocaleString()}
                {" · "}
                {alert.workflow}
                {" · "}
                {alert.mode}
              </small>
            </div>

            <span>{alert.severity}</span>
          </div>
        ))}
      </div>
    </div>
  );
}