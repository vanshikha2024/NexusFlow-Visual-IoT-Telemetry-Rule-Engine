
import { Settings as SettingsIcon, Monitor, Wifi } from "lucide-react";

const landingPages = [
  "Dashboard",
  "Devices",
  "Workflows",
  "Alerts",
  "Execution History",
];

function Settings({ preferences, onPreferenceChange }) {
  return (
    <section className="settings-page">
      <div className="settings-heading">
        <div>
          <h1>Settings</h1>
          <p>Manage your NexusFlow workspace preferences.</p>
        </div>
        <SettingsIcon size={25} />
      </div>

      <div className="settings-card">
        <div className="settings-card-heading">
          <Monitor size={20} />
          <div>
            <h2>Display preferences</h2>
            <p>Choose how NexusFlow opens and displays information.</p>
          </div>
        </div>

        <div className="settings-field">
          <div>
            <strong>Default landing page</strong>
            <p>Page opened when you start NexusFlow.</p>
          </div>
          <select
            value={preferences.defaultPage}
            onChange={(event) =>
              onPreferenceChange("defaultPage", event.target.value)
            }
          >
            {landingPages.map((page) => (
              <option key={page} value={page}>{page}</option>
            ))}
          </select>
        </div>

        <div className="settings-field">
          <div>
            <strong>Connection indicator</strong>
            <p>Show the connection indicator in the top navigation.</p>
          </div>
          <label className="settings-switch">
            <input
              type="checkbox"
              checked={preferences.showConnection}
              onChange={(event) =>
                onPreferenceChange("showConnection", event.target.checked)
              }
            />
            <span>Show</span>
          </label>
        </div>
      </div>

      <div className="settings-card">
        <div className="settings-card-heading">
          <Wifi size={20} />
          <div>
            <h2>System information</h2>
            <p>Current application configuration.</p>
          </div>
        </div>

        <div className="settings-info-row">
          <span>Application</span>
          <strong>NexusFlow</strong>
        </div>
        <div className="settings-info-row">
          <span>Backend API</span>
          <strong>http://localhost:5000</strong>
        </div>
        <div className="settings-info-row">
          <span>Telemetry transport</span>
          <strong>WebSocket</strong>
        </div>
      </div>

      <p className="settings-note">
        Display preferences are saved in this browser. System information is
        read-only; this page does not change backend or device configuration.
      </p>
    </section>
  );
}

export default Settings;
