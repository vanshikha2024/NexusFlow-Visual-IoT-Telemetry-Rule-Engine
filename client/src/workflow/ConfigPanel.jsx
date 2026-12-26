import { CONFIG_FIELDS } from "./nodeTypes";

export default function ConfigPanel({ node, onChange }) {
  if (!node) {
    return (
      <aside className="config-panel">
        <h3>Node Settings</h3>
        <p>Select a node on the canvas to configure it.</p>
      </aside>
    );
  }

  const config = node.data?.config || {};

  const labelAliases = {
    "WebSocket Test Sensor": "Temperature Sensor",
    "Temperature Threshold": "Threshold Condition",
  };

  const configLabel =
    labelAliases[node.data?.label] || node.data?.label;

  const fields =
    CONFIG_FIELDS[configLabel] ||
    Object.entries(config).map(([key, value]) => ({
      key,
      label: key
        .replace(/([A-Z])/g, " $1")
        .replace(/^./, (char) => char.toUpperCase()),
      input:
        typeof value === "number"
          ? "number"
          : key === "message"
            ? "textarea"
            : "text",
    }));

  return (
    <aside className="config-panel">
      <h3>Node Settings</h3>
      <h4>{node.data.label}</h4>
      <p>{node.data.description}</p>

      {fields.map((field) => (
        <label className="cfg-field" key={field.key}>
          <span>{field.label}</span>

          {field.input === "select" ? (
            <select
              value={config[field.key] ?? ""}
              onChange={(event) =>
                onChange(field.key, event.target.value)
              }
            >
              <option value="">Select an option</option>
              {field.options.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          ) : field.input === "textarea" ? (
            <textarea
              rows={3}
              value={config[field.key] ?? ""}
              onChange={(event) =>
                onChange(field.key, event.target.value)
              }
            />
          ) : (
            <input
              type={field.input}
              min={field.input === "number" ? 1 : undefined}
              value={config[field.key] ?? ""}
              onChange={(event) =>
                onChange(
                  field.key,
                  field.input === "number" &&
                    event.target.value !== ""
                    ? Number(event.target.value)
                    : event.target.value
                )
              }
            />
          )}
        </label>
      ))}
    </aside>
  );
}
