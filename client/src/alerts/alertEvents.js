// Convert persisted history into stable, actionable alert rows.
// Preserve existing alert-N and log-N identifiers used by the status API.
function getChannel(...values) {
  for (const value of values) {
    const label = String(value || "").toLowerCase();
    if (label.includes("telegram")) return "telegram";
    if (label.includes("webhook") || label === "http") return "webhook";
    if (label.includes("sms")) return "sms";
  }

  return "notification";
}

function actionChannel(alert, node) {
  const channel = getChannel(
    alert.type,
    alert.nodeType,
    node?.nodeName,
    alert.alertId,
    alert.config?.channel
  );

  return channel === "notification" && alert.config?.url
    ? "webhook"
    : channel;
}

function describeAction(alert, channel) {
  const label = {
    sms: "SMS Alert",
    telegram: "Telegram Alert",
    webhook: "Webhook",
    notification: "Notification",
  }[channel];

  if (alert.skipped === true || alert.triggered === false) return null;

  const status = String(alert.status || "").toUpperCase();
  const failed =
    status.includes("FAILED") ||
    status.includes("ERROR") ||
    (alert.delivered === false && !alert.isMock);

  if (failed) {
    return {
      title: `${label} Failed`,
      message: alert.error || alert.message || "Notification delivery failed.",
      severity: "Critical",
    };
  }

  const simulated =
    alert.isMock === true ||
    alert.simulated === true ||
    status === "DISPATCHED_MOCK";

  const title = simulated
    ? `${label} Simulated`
    : alert.delivered === true
      ? `${label} Delivered`
      : `${label} Triggered`;

  return {
    title,
    message:
      alert.message ||
      alert.config?.message ||
      (channel === "webhook" && alert.statusCode
        ? `Webhook returned HTTP ${alert.statusCode}.`
        : title + "."),
    severity: simulated ? "Warning" : alert.delivered === true ? "Info" : "Warning",
  };
}

export function getAlertEvents(executions) {
  const events = [];

  for (const execution of executions || []) {
    const executionId = execution._id || execution.id;
    if (!executionId) continue;

    const statuses = execution.alertStatuses || {};
    const logs = Array.isArray(execution.executionLog)
      ? execution.executionLog
      : [];
    const savedAlerts = Array.isArray(execution.results?.alerts)
      ? execution.results.alerts
      : [];

    const represented = new Map();

    const add = (key, details, time, fallbackStatus) => {
      events.push({
        id: `${executionId}-${key}`,
        executionId,
        alertKey: key,
        ...details,
        workflow: execution.workflowName,
        mode: execution.mode,
        time: time || execution.executedAt,
        status: statuses[key] ?? fallbackStatus ?? "new",
      });
    };

    // Result alerts are canonical. The execution log often records the
    // same webhook/Telegram delivery a second time.
    savedAlerts.forEach((alert, index) => {
      if (!alert || typeof alert !== "object") return;
      const logIndex = logs.findIndex(
        (node) => alert.nodeId && node.nodeId === alert.nodeId
      );
      const node = logs[logIndex];
      const channel = actionChannel(alert, node);
      const details = describeAction(alert, channel);
      if (!details) return;

      const group = alert.nodeId
        ? `${alert.nodeId}:${channel}`
        : null;

      if (group) {
        const outcomes = represented.get(group) || new Set();
        outcomes.add(details.severity === "Critical" ? "failed" : "success");
        represented.set(group, outcomes);
      }

      // A single historical duplicate can have its status stored under
      // log-N. Preserve it if the canonical alert has no explicit status.
      const singleAlertForNode =
        alert.nodeId &&
        savedAlerts.filter((item) => item?.nodeId === alert.nodeId).length === 1;
      const legacyStatus =
        logIndex >= 0 && singleAlertForNode && node.status !== "failed"
          ? statuses[`log-${logIndex}`]
          : undefined;

      add(`alert-${index}`, details, alert.timestamp, legacyStatus);
    });

    logs.forEach((node, index) => {
      const name = String(node.nodeName || "").toLowerCase();
      const output = node.output || {};
      const key = `log-${index}`;

      if (
        name.includes("threshold") &&
        (node.output === true || output.thresholdPassed === true)
      ) {
        add(key, {
          title: "Threshold Condition Triggered",
          message: "A workflow threshold condition was met.",
          severity: "Warning",
        });
        return;
      }

      const channel = getChannel(name, output.type, output.nodeType);
      if (channel === "notification") return;

      const group = node.nodeId ? `${node.nodeId}:${channel}` : null;

      if (
        node.status === "failed" &&
        (node.error || execution.status === "failed")
      ) {
        // Keep a real failure visible even if another emission succeeded.
        if (group && represented.get(group)?.has("failed")) return;
        add(key, {
          title: "Notification Failed",
          message: node.error || execution.error || "Notification delivery failed.",
          severity: "Critical",
        });
        return;
      }

      if (group && represented.has(group)) return;

      // Older/simulation executions may have only a log, not results.alerts.
      if (
        output.skipped !== true &&
        output.triggered !== false &&
        (output.delivered === true ||
          output.triggered === true ||
          output.isMock === true ||
          output.status === "DISPATCHED_MOCK")
      ) {
        const details = describeAction(output, channel);
        if (details) add(key, details, output.timestamp);
      }
    });
  }

  return events.sort((a, b) => new Date(b.time) - new Date(a.time));
}
