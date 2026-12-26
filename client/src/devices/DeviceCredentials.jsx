import { useState } from "react";
import { createPortal } from "react-dom";
import {
  KeyRound,
  X,
  Copy,
  ShieldCheck,
  RefreshCw,
} from "lucide-react";

import { useAuth } from "../auth/useAuth";
import { authenticatedFetch } from "../services/authenticatedFetch";
import "./DeviceCredentials.css";

const API_URL =
  import.meta.env.VITE_SERVER_URL ||
  "http://localhost:5000";

function DeviceCredentials({ device }) {
  const { user } = useAuth();

  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  if (user?.role !== "admin" || !device.registered) {
    return null;
  }

  const endpoint =
    `${API_URL}/api/devices/` +
    `${encodeURIComponent(device.sensorId)}/credentials`;

  async function request(method = "GET") {
    const response = await authenticatedFetch(
      endpoint,
      {
        method,
        cache: "no-store",
      }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(
        result.message || "Credential request failed"
      );
    }

    return result.data;
  }

  async function loadStatus() {
    setStatus(await request());
  }

  async function openDialog() {
    setOpen(true);
    setBusy(true);
    setStatus(null);
    setApiKey("");
    setError("");
    setNotice("");

    try {
      await loadStatus();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function closeDialog() {
    if (busy) return;

    setOpen(false);
    setApiKey("");
    setStatus(null);
    setError("");
    setNotice("");
  }

  async function generateKey() {
    if (busy || !device.enabled || !status) return;

    if (
      status.credentialActive &&
      !window.confirm(
        "Rotate this API key? The previous key will stop working once device authentication is enforced."
      )
    ) {
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    setApiKey("");

    try {
      const result = await request("POST");

      setApiKey(result.apiKey);
      setNotice(
        "API key generated. Copy and store it securely."
      );

      await loadStatus();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function revokeKey() {
    if (busy || !status?.credentialActive) return;

    if (
      !window.confirm(
        "Revoke this device API key?"
      )
    ) {
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    setApiKey("");

    try {
      await request("DELETE");
      setNotice("API key revoked successfully.");
      await loadStatus();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(apiKey);
      setNotice("API key copied.");
    } catch {
      setError(
        "Unable to copy automatically. Copy the key manually."
      );
    }
  }

  const credentialStatus = !status
    ? "Unknown"
    : !status.hasCredential
      ? "Not configured"
      : status.credentialActive
        ? "Active"
        : "Revoked";

  return (
    <>
      <button
        type="button"
        title="Manage API key"
        aria-label={`Manage API key for ${device.name}`}
        onClick={openDialog}
      >
        <KeyRound size={16} />
      </button>

      {open &&
        createPortal(
          <div className="nf-credential-backdrop">
            <div
              className="nf-credential-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Device API key management"
            >
              <div className="nf-credential-heading">
                <div>
                  <h2>
                    <ShieldCheck size={21} />
                    Device API Key
                  </h2>

                  <p>{device.name}</p>
                </div>

                <button
                  type="button"
                  onClick={closeDialog}
                  disabled={busy}
                  aria-label="Close dialog"
                >
                  <X size={19} />
                </button>
              </div>

              <div className="nf-credential-details">
                <div>
                  <span>Sensor ID</span>
                  <strong>{device.sensorId}</strong>
                </div>

                <div>
                  <span>Device status</span>
                  <strong>
                    {device.enabled
                      ? "Enabled"
                      : "Disabled"}
                  </strong>
                </div>

                <div>
                  <span>Credential status</span>

                  <strong
                    className={
                      status?.credentialActive
                        ? "nf-credential-active"
                        : "nf-credential-inactive"
                    }
                  >
                    {credentialStatus}
                  </strong>
                </div>

                <div>
                  <span>Last generated</span>
                  <strong>
                    {status?.rotatedAt
                      ? new Date(
                          status.rotatedAt
                        ).toLocaleString()
                      : "Never"}
                  </strong>
                </div>
              </div>

              {busy && (
                <p className="nf-credential-info">
                  Processing request...
                </p>
              )}

              {error && (
                <div
                  className="nf-credential-error"
                  role="alert"
                >
                  {error}
                </div>
              )}

              {notice && (
                <div className="nf-credential-success">
                  {notice}
                </div>
              )}

              {apiKey && (
                <div className="nf-credential-key">
                  <label>New API key</label>

                  <textarea
                    value={apiKey}
                    readOnly
                    rows={3}
                    spellCheck={false}
                    aria-label="Generated API key"
                  />

                  <button
                    type="button"
                    onClick={copyKey}
                    disabled={busy}
                  >
                    <Copy size={15} />
                    Copy API Key
                  </button>

                  <small>
                    Save this key securely. It cannot
                    be retrieved after closing this
                    dialog.
                  </small>
                </div>
              )}

              <div className="nf-credential-actions">
                <button
                  type="button"
                  className="nf-credential-primary"
                  disabled={
                    busy || !status || !device.enabled
                  }
                  onClick={generateKey}
                >
                  {status?.credentialActive ? (
                    <RefreshCw size={15} />
                  ) : (
                    <KeyRound size={15} />
                  )}

                  {status?.credentialActive
                    ? "Rotate Key"
                    : "Generate Key"}
                </button>

                <button
                  type="button"
                  className="nf-credential-danger"
                  disabled={
                    busy || !status?.credentialActive
                  }
                  onClick={revokeKey}
                >
                  Revoke Key
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={closeDialog}
                >
                  Close
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

export default DeviceCredentials;