
import { useCallback, useEffect, useState } from "react";
import { Workflow, Clock, RefreshCw } from "lucide-react";
import { getWorkflows } from "../services/api";

function ExecutionStatus() {
  const [workflows, setWorkflows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const fetchWorkflows = useCallback(async () => {
    try {
      setError("");
      const result = await getWorkflows();

      const workflowList = Array.isArray(result)
        ? result
        : result?.workflows || [];

      setWorkflows(
        [...workflowList]
          .sort(
            (a, b) =>
              new Date(b.updatedAt || b.createdAt || 0) -
              new Date(a.updatedAt || a.createdAt || 0)
          )
          .slice(0, 5)
      );
    } catch (err) {
      console.error("Workflow status fetch failed:", err);
      setError(err.message || "Unable to load workflows");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const initialLoad = async () => {
      try {
        const result = await getWorkflows();

        const workflowList = Array.isArray(result)
          ? result
          : result?.workflows || [];

        if (!cancelled) {
          setWorkflows(
            [...workflowList]
              .sort(
                (a, b) =>
                  new Date(b.updatedAt || b.createdAt || 0) -
                  new Date(a.updatedAt || a.createdAt || 0)
              )
              .slice(0, 5)
          );
          setError("");
        }
      } catch (err) {
        console.error("Workflow status fetch failed:", err);

        if (!cancelled) {
          setError(err.message || "Unable to load workflows");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void initialLoad();

    const intervalId = setInterval(fetchWorkflows, 10000);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [fetchWorkflows]);

  const formatTime = (date) => {
    if (!date) return "Time unavailable";

    const parsedDate = new Date(date);

    if (Number.isNaN(parsedDate.getTime())) {
      return "Time unavailable";
    }

    return parsedDate.toLocaleString();
  };

  return (
    <div className="panel-card workflow-panel">
      <div className="panel-heading">
        <div>
          <h3>Workflow Execution Status</h3>
          <p className="panel-subtitle">
            Latest saved workflow lifecycle statuses
          </p>
        </div>

        <button
          type="button"
          onClick={fetchWorkflows}
          title="Refresh workflows"
          className="refresh-button"
        >
          <RefreshCw size={18} />
        </button>
      </div>

      {loading ? (
        <p>Loading workflows...</p>
      ) : error ? (
        <p>{error}</p>
      ) : workflows.length === 0 ? (
        <p>No workflows found.</p>
      ) : (
        workflows.map((workflow) => {
          const status = (
            workflow.status || "draft"
          ).toLowerCase();

          return (
            <div
              className="workflow-row"
              key={workflow.id || workflow._id}
            >
              <div className="workflow-icon">
                <Workflow size={18} />
              </div>

              <div className="workflow-info">
                <strong>{workflow.name || "Unnamed Workflow"}</strong>

                <p>
                  {workflow.description || "No description"}
                </p>

                <small>
                  <Clock size={12} />
                  {" "}
                  {formatTime(
                    workflow.updatedAt || workflow.createdAt
                  )}
                </small>
              </div>

              <span
                className={`workflow-badge ${status}`}
              >
                {status.charAt(0).toUpperCase() + status.slice(1)}
              </span>
            </div>
          );
        })
      )}
    </div>
  );
}

export default ExecutionStatus;
