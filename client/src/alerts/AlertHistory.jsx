import { authenticatedFetch } from "../services/authenticatedFetch";

import { useState } from "react";
import useLiveAlertHistory from "../hooks/useLiveAlertHistory";
import { RefreshCw } from "lucide-react";

const API_URL = import.meta.env.VITE_SERVER_URL || "http://localhost:5000";

export default function AlertHistory({ fullPage = false }) {
  const { alerts, setAlerts, loading, error, setError, refreshAlerts } =
    useLiveAlertHistory();
  const [search, setSearch] = useState("");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [updatingId, setUpdatingId] = useState("");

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

      // Invalidate an older GET that may still be in flight.
      refreshAlerts({ invalidate: true });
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
          onClick={() => refreshAlerts({ manual: true })}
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
