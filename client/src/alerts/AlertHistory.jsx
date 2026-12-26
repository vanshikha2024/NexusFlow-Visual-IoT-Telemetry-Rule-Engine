import { authenticatedFetch } from "../services/authenticatedFetch";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

const API_URL = import.meta.env.VITE_SERVER_URL || "http://localhost:5000";

function getAlertEvents(executions) {
  const events = [];

  executions.forEach((execution) => {
    const executionId = execution._id || execution.id;
    const alertStatuses = execution.alertStatuses || {};

    (execution.results?.alerts || []).forEach((alert, index) => {
      const alertKey = `alert-${index}`;

      events.push({
        id: `${executionId}-${alertKey}`,
        executionId,
        alertKey,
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
        status: alertStatuses[alertKey] || "new",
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
      } else if (name.includes("telegram") && output.delivered === true) {
        title = "Telegram Alert Delivered";
        message = "Telegram notification was delivered successfully.";
      } else if (name.includes("webhook") && output.delivered === true) {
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
        const alertKey = `log-${index}`;

        events.push({
          id: `${executionId}-${alertKey}`,
          executionId,
          alertKey,
          title,
          message,
          workflow: execution.workflowName,
          mode: execution.mode,
          severity,
          time: execution.executedAt,
          status: alertStatuses[alertKey] || "new",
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
  const [search, setSearch] = useState("");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [updatingId, setUpdatingId] = useState("");

  const fetchAlerts = async () => {
    try {
      setLoading(true);
      setError("");

      const response = await authenticatedFetch(
        `${API_URL}/api/execution-history?limit=50`
      );

      if (!response.ok) {
        throw new Error(`Request failed: ${response.status}`);
      }

      const result = await response.json();
      setAlerts(getAlertEvents(result.data?.executions || []));
    } catch (err) {
      console.error("Failed to fetch alerts:", err);
      setError("Unable to load alerts. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    const loadAlerts = async () => {
      try {
        setLoading(true);

        const response = await authenticatedFetch(
          `${API_URL}/api/execution-history?limit=50`
        );

        if (!response.ok) {
          throw new Error(`Request failed: ${response.status}`);
        }

        const result = await response.json();

        if (!cancelled) {
          setAlerts(getAlertEvents(result.data?.executions || []));
          setError("");
        }
      } catch (err) {
        console.error("Failed to fetch alerts:", err);

        if (!cancelled) {
          setError("Unable to load alerts. Please try again.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadAlerts();

    return () => {
      cancelled = true;
    };
  }, []);

  const updateStatus = async (alert, nextStatus) => {
    try {
      setUpdatingId(alert.id);
      setError("");

      const response = await authenticatedFetch(
        `${API_URL}/api/execution-history/${encodeURIComponent(
          alert.executionId
        )}/alerts/${encodeURIComponent(alert.alertKey)}/status`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ status: nextStatus }),
        }
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.message || "Unable to update alert status.");
      }

      setAlerts((currentAlerts) =>
        currentAlerts.map((item) =>
          item.id === alert.id
            ? { ...item, status: nextStatus }
            : item
        )
      );
    } catch (err) {
      console.error("Failed to update alert status:", err);
      setError(err.message || "Unable to update alert status.");
    } finally {
      setUpdatingId("");
    }
  };

  const filteredAlerts = alerts.filter((alert) => {
    const searchText = search.trim().toLowerCase();

    const matchesSearch =
      !searchText ||
      [
        alert.title,
        alert.message,
        alert.workflow,
        alert.severity,
      ].some((value) =>
        String(value || "").toLowerCase().includes(searchText)
      );

    const matchesSeverity =
      severityFilter === "all" ||
      alert.severity.toLowerCase() === severityFilter;

    const matchesStatus =
      statusFilter === "all" || alert.status === statusFilter;

    return matchesSearch && matchesSeverity && matchesStatus;
  });

  const visibleAlerts = fullPage
    ? filteredAlerts
    : alerts.slice(0, 5);

  return (
    <div
      className={
        fullPage
          ? "alert-history alert-history-full-page"
          : "alert-history"
      }
    >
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

      {fullPage && (
        <div className="alert-management-toolbar">
          <input
            type="search"
            placeholder="Search alerts, messages or workflows..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Search alerts"
          />

          <select
            value={severityFilter}
            onChange={(event) => setSeverityFilter(event.target.value)}
            aria-label="Filter by severity"
          >
            <option value="all">All severities</option>
            <option value="critical">Critical</option>
            <option value="warning">Warning</option>
            <option value="info">Info</option>
          </select>

          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            <option value="new">New</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="resolved">Resolved</option>
          </select>
        </div>
      )}

      {error && <p className="alert-management-error">{error}</p>}

      {!loading && !error && alerts.length === 0 && (
        <p>No alert events found.</p>
      )}

      {fullPage && !loading && alerts.length > 0 &&
        filteredAlerts.length === 0 && (
          <p className="alert-management-empty">
            No alerts match your search or filters.
          </p>
        )}

      <div className="alert-list">
        {visibleAlerts.map((alert) => (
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

            {fullPage && (
              <div className="alert-management-actions">
                <span className={`alert-status status-${alert.status}`}>
                  {alert.status}
                </span>

                {alert.status === "new" && (
                  <button
                    type="button"
                    disabled={updatingId === alert.id}
                    onClick={() => updateStatus(alert, "acknowledged")}
                  >
                    {updatingId === alert.id
                      ? "Saving..."
                      : "Acknowledge"}
                  </button>
                )}

                {alert.status === "acknowledged" && (
                  <button
                    type="button"
                    disabled={updatingId === alert.id}
                    onClick={() => updateStatus(alert, "resolved")}
                  >
                    {updatingId === alert.id
                      ? "Saving..."
                      : "Resolve"}
                  </button>
                )}

                {alert.status === "resolved" && (
                  <button
                    type="button"
                    disabled={updatingId === alert.id}
                    onClick={() => updateStatus(alert, "new")}
                  >
                    {updatingId === alert.id
                      ? "Saving..."
                      : "Reopen"}
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
