import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Cpu,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ToggleLeft,
  ToggleRight,
  X,
} from "lucide-react";

import {
  getDevices,
  registerDevice,
  updateDevice,
  updateDeviceStatus,
} from "../services/api";

import "./DeviceManagement.css";
import DeviceCredentials from "./DeviceCredentials";

const emptyForm = {
  sensorId: "",
  name: "",
  sensorType: "",
  location: "",
  description: "",
};

function getDeviceStatus(device) {
  if (!device.enabled) return "Disabled";
  if (!device.timestamp) return "Waiting";

  const age = Date.now() - new Date(device.timestamp).getTime();

  return age <= 60_000 ? "Online" : "Offline";
}

function formatLastSeen(timestamp) {
  if (!timestamp) return "No telemetry received";

  const date = new Date(timestamp);

  if (Number.isNaN(date.getTime())) return "Unknown";

  return date.toLocaleString();
}

function DeviceManagement() {
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");

  const loadDevices = useCallback(async (showLoader = false) => {
    if (showLoader) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }

    try {
      const data = await getDevices();
      setDevices(Array.isArray(data) ? data : []);
      setError("");
    } catch (err) {
      setError(err.message || "Unable to load devices.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const initialLoad = setTimeout(() => {
        loadDevices(true);
    }, 0);

    const interval = setInterval(() => {
        loadDevices(false);
    }, 15000);

    return () => {
        clearTimeout(initialLoad);
        clearInterval(interval);
    };
  }, [loadDevices]);

  const deviceCounts = useMemo(() => {
    const counts = {
      total: devices.length,
      online: 0,
      offline: 0,
      waiting: 0,
      disabled: 0,
      registered: 0,
    };

    devices.forEach((device) => {
      const status = getDeviceStatus(device);

      if (status === "Online") counts.online += 1;
      if (status === "Offline") counts.offline += 1;
      if (status === "Waiting") counts.waiting += 1;
      if (status === "Disabled") counts.disabled += 1;
      if (device.registered) counts.registered += 1;
    });

    return counts;
  }, [devices]);

  const filteredDevices = useMemo(() => {
    const query = search.trim().toLowerCase();

    return devices.filter((device) => {
      const matchesSearch =
        !query ||
        [
          device.name,
          device.sensorId,
          device.sensorType,
          device.location,
        ].some((value) => String(value || "").toLowerCase().includes(query));

      const status = getDeviceStatus(device);
      const matchesStatus =
        statusFilter === "All" || status === statusFilter;

      return matchesSearch && matchesStatus;
    });
  }, [devices, search, statusFilter]);

  const openRegister = (device = null) => {
    setEditingDevice(null);
    setActionError("");
    setNotice("");

    if (device) {
      setForm({
        sensorId: device.sensorId || "",
        name: device.name || device.sensorId || "",
        sensorType: device.sensorType || "",
        location: device.location || "",
        description: device.description || "",
      });
    } else {
      setForm(emptyForm);
    }

    setModalOpen(true);
  };

  const openEdit = (device) => {
    setEditingDevice(device);
    setActionError("");
    setNotice("");

    setForm({
      sensorId: device.sensorId || "",
      name: device.name || "",
      sensorType: device.sensorType || "",
      location: device.location || "",
      description: device.description || "",
    });

    setModalOpen(true);
  };

  const closeModal = () => {
    if (saving) return;

    setModalOpen(false);
    setEditingDevice(null);
    setForm(emptyForm);
    setActionError("");
  };

  const handleChange = (event) => {
    const { name, value } = event.target;

    setForm((current) => ({
      ...current,
      [name]: value,
    }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setActionError("");
    setNotice("");

    if (!form.sensorId.trim() || !form.name.trim()) {
      setActionError("Sensor ID and device name are required.");
      return;
    }

    setSaving(true);

    try {
      const payload = {
        sensorId: form.sensorId.trim(),
        name: form.name.trim(),
        sensorType: form.sensorType.trim() || "Sensor",
        location: form.location.trim(),
        description: form.description.trim(),
      };

      if (editingDevice) {
        await updateDevice(editingDevice.sensorId, payload);
        setNotice("Device details updated successfully.");
      } else {
        await registerDevice(payload);
        setNotice("Device registered successfully.");
      }

      setModalOpen(false);
      setEditingDevice(null);
      setForm(emptyForm);
      await loadDevices(false);
    } catch (err) {
      setActionError(err.message || "Unable to save device.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (device) => {
    if (!device.registered) {
      setNotice("Register this discovered device before changing its status.");
      return;
    }

    const nextStatus = !device.enabled;

    try {
      setActionError("");
      setNotice("");

      await updateDeviceStatus(device.sensorId, nextStatus);
      await loadDevices(false);

      setNotice(
        `${device.name} ${nextStatus ? "enabled" : "disabled"} successfully.`
      );
    } catch (err) {
      setActionError(err.message || "Unable to change device status.");
    }
  };

  return (
    <section className="device-management">
      <div className="device-management-heading">
        <div>
          <h1>Device Management</h1>
          <p>
            Register, organize, and monitor your connected IoT devices.
          </p>
        </div>

        <div className="device-management-heading-actions">
          <button
            type="button"
            className="device-management-refresh"
            onClick={() => loadDevices(false)}
            disabled={refreshing}
          >
            <RefreshCw
              size={16}
              className={refreshing ? "device-management-spinning" : ""}
            />
            Refresh
          </button>

          <button
            type="button"
            className="device-management-primary"
            onClick={() => openRegister()}
          >
            <Plus size={17} />
            Add Device
          </button>
        </div>
      </div>

      <div className="device-management-summary">
        <div className="device-management-stat">
          <span className="device-management-stat-icon">
            <Cpu size={19} />
          </span>
          <div>
            <strong>{deviceCounts.total}</strong>
            <span>Total Devices</span>
          </div>
        </div>

        <div className="device-management-stat">
          <span className="device-management-stat-icon online">
            <Activity size={19} />
          </span>
          <div>
            <strong>{deviceCounts.online}</strong>
            <span>Online</span>
          </div>
        </div>

        <div className="device-management-stat">
          <span className="device-management-stat-icon offline">
            <Activity size={19} />
          </span>
          <div>
            <strong>{deviceCounts.offline}</strong>
            <span>Offline</span>
          </div>
        </div>

        <div className="device-management-stat">
          <span className="device-management-stat-icon waiting">
            <Activity size={19} />
          </span>
          <div>
            <strong>{deviceCounts.waiting}</strong>
            <span>Waiting for Data</span>
          </div>
        </div>

        <div className="device-management-stat">
          <span className="device-management-stat-icon registered">
            <Cpu size={19} />
          </span>
          <div>
            <strong>{deviceCounts.registered}</strong>
            <span>Registered</span>
          </div>
        </div>
      </div>

      {error && (
        <div className="device-management-message error">
          {error}
          <button type="button" onClick={() => loadDevices(true)}>
            Try again
          </button>
        </div>
      )}

      {notice && (
        <div className="device-management-message success">
          {notice}
        </div>
      )}

      {actionError && !modalOpen && (
        <div className="device-management-message error">
          {actionError}
        </div>
      )}

      <div className="device-management-toolbar">
        <div className="device-management-search">
          <Search size={17} />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by name, sensor ID, type, or location..."
            aria-label="Search devices"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
          aria-label="Filter devices by status"
          className="device-management-filter"
        >
          <option value="All">All statuses</option>
          <option value="Online">Online</option>
          <option value="Offline">Offline</option>
          <option value="Waiting">Waiting for data</option>
          <option value="Disabled">Disabled</option>
        </select>
      </div>

      <div className="device-management-list-heading">
        <div>
          <h2>Connected Devices</h2>
          <p>
            {filteredDevices.length} device
            {filteredDevices.length === 1 ? "" : "s"} displayed
          </p>
        </div>
        <span>Auto-refresh: 15 seconds</span>
      </div>

      {loading ? (
        <div className="device-management-empty">
          Loading devices...
        </div>
      ) : filteredDevices.length === 0 ? (
        <div className="device-management-empty">
          <Cpu size={30} />
          <strong>No devices found</strong>
          <p>
            {devices.length === 0
              ? "Devices will appear here when telemetry is received or a device is registered."
              : "Try changing your search or status filter."}
          </p>
        </div>
      ) : (
        <div className="device-management-table-wrap">
          <table className="device-management-table">
            <thead>
              <tr>
                <th>Device</th>
                <th>Sensor ID</th>
                <th>Location</th>
                <th>Latest Reading</th>
                <th>Status</th>
                <th>Registration</th>
                <th>Actions</th>
              </tr>
            </thead>

            <tbody>
              {filteredDevices.map((device) => {
                const status = getDeviceStatus(device);

                return (
                  <tr key={device.sensorId}>
                    <td>
                      <div className="device-management-device-name">
                        <span className="device-management-device-icon">
                          <Cpu size={18} />
                        </span>
                        <div>
                          <strong>{device.name}</strong>
                          <small>{device.sensorType || "Sensor"}</small>
                        </div>
                      </div>
                    </td>

                    <td>
                      <span className="device-management-sensor-id">
                        {device.sensorId}
                      </span>
                    </td>

                    <td>
                      <span className="device-management-location">
                        <MapPin size={13} />
                        {device.location || "Not specified"}
                      </span>
                    </td>

                    <td>
                      <strong className="device-management-reading">
                        {device.value === null || device.value === undefined
                          ? "—"
                          : `${device.value} ${device.unit || ""}`}
                      </strong>
                      <small className="device-management-last-seen">
                        {formatLastSeen(device.timestamp)}
                      </small>
                    </td>

                    <td>
                      <span
                        className={`device-management-status ${status.toLowerCase()}`}
                      >
                        <span />
                        {status === "Waiting" ? "Waiting for data" : status}
                      </span>
                    </td>

                    <td>
                      <span
                        className={`device-management-registration ${
                          device.registered ? "registered" : "discovered"
                        }`}
                      >
                        {device.registered ? "Registered" : "Discovered"}
                      </span>
                    </td>

                    <td>
                      <div className="device-management-actions">
                        <DeviceCredentials device={device} />
                        {device.registered ? (
                          <>
                            <button
                              type="button"
                              title="Edit device"
                              aria-label={`Edit ${device.name}`}
                              onClick={() => openEdit(device)}
                            >
                              <Pencil size={16} />
                            </button>

                            <button
                              type="button"
                              title={device.enabled ? "Disable device" : "Enable device"}
                              aria-label={`${device.enabled ? "Disable" : "Enable"} ${device.name}`}
                              onClick={() => handleToggleStatus(device)}
                            >
                              {device.enabled ? (
                                <ToggleRight size={19} />
                              ) : (
                                <ToggleLeft size={19} />
                              )}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="device-management-register-action"
                            onClick={() => openRegister(device)}
                          >
                            <Plus size={14} />
                            Register
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {modalOpen && (
        <div
          className="device-management-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
        >
          <div
            className="device-management-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="device-management-modal-title"
          >
            <div className="device-management-modal-heading">
              <div>
                <h2 id="device-management-modal-title">
                  {editingDevice ? "Edit Device" : "Register Device"}
                </h2>
                <p>
                  {editingDevice
                    ? "Update the registered device information."
                    : "Add a device to your NexusFlow registry."}
                </p>
              </div>

              <button
                type="button"
                onClick={closeModal}
                aria-label="Close dialog"
                disabled={saving}
              >
                <X size={19} />
              </button>
            </div>

            <form
              className="device-management-form"
              onSubmit={handleSubmit}
            >
              <label>
                Sensor ID
                <input
                  name="sensorId"
                  value={form.sensorId}
                  onChange={handleChange}
                  placeholder="e.g. turbine-sensor-01"
                  required
                  disabled={Boolean(editingDevice) || saving}
                />
                {editingDevice && (
                  <small>Sensor ID cannot be changed.</small>
                )}
              </label>

              <label>
                Device Name
                <input
                  name="name"
                  value={form.name}
                  onChange={handleChange}
                  placeholder="e.g. Turbine Temperature Sensor"
                  required
                  disabled={saving}
                />
              </label>

              <label>
                Sensor Type
                <input
                  name="sensorType"
                  value={form.sensorType}
                  onChange={handleChange}
                  placeholder="e.g. Temperature Sensor"
                  disabled={saving}
                />
              </label>

              <label>
                Location
                <input
                  name="location"
                  value={form.location}
                  onChange={handleChange}
                  placeholder="e.g. Production Unit 1"
                  disabled={saving}
                />
              </label>

              <label>
                Description
                <textarea
                  name="description"
                  value={form.description}
                  onChange={handleChange}
                  placeholder="Optional device details..."
                  rows={3}
                  disabled={saving}
                />
              </label>

              {actionError && (
                <div className="device-management-message error">
                  {actionError}
                </div>
              )}

              <div className="device-management-form-actions">
                <button
                  type="button"
                  className="device-management-cancel"
                  onClick={closeModal}
                  disabled={saving}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="device-management-primary"
                  disabled={saving}
                >
                  {saving
                    ? "Saving..."
                    : editingDevice
                      ? "Save Changes"
                      : "Register Device"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}

export default DeviceManagement;