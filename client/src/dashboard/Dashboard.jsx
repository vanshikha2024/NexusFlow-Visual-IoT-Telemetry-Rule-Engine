
import { useState } from "react";

import {
  LayoutDashboard,
  Cpu,
  Bell,
  Workflow,
  Wifi,
  History,
  Menu,
  X,
  Settings as SettingsIcon,
  LogOut,
  Users,
} from "lucide-react";

import SensorCards from "./SensorCards";
import TemperatureChart from "./TemperatureChart";
import HumidityChart from "./HumidityChart";
import DeviceStatus from "./DeviceStatus";
import AlertPanel from "../alerts/AlertPanel";
import AlertHistory from "../alerts/AlertHistory";
import ExecutionStatus from "./ExecutionStatus";
import WorkflowEditor from "../workflow/WorkflowEditor";
import TurbineMonitoring from "./TurbineMonitoring";
import TelemetryMetrics from "./TelemetryMetrics";
import ExecutionHistory from "./ExecutionHistory";
import Settings from "../settings/Settings";
import DeviceManagement from "../devices/DeviceManagement";
import { useAuth } from "../auth/useAuth";
import "./DashboardAuth.css";
import UserManagement from "../users/UserManagement";

const preferenceKey = "nexusflow-display-preferences";

const defaultPreferences = {
  defaultPage: "Dashboard",
  showConnection: true,
};

function loadPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey));
    return { ...defaultPreferences, ...saved };
  } catch {
    return defaultPreferences;
  }
}

function Dashboard() {
  const { user, logout } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [preferences, setPreferences] = useState(loadPreferences);
  const [activePage, setActivePage] = useState(
    () => preferences.defaultPage
  );
  const [menuOpen, setMenuOpen] = useState(false);

  const navigation = [
    { name: "Dashboard", icon: LayoutDashboard },
    { name: "Devices", icon: Cpu },
    { name: "Workflows", icon: Workflow },
    { name: "Alerts", icon: Bell },
    { name: "Execution History", icon: History },
    { name: "Settings", icon: SettingsIcon },
    ...(user?.role === "admin"
      ? [{ name: "User Management", icon: Users }]
      : []),
  ];

  const handleNavigation = (page) => {
    setActivePage(page);
    setMenuOpen(false);
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    setLogoutError("");

    try {
      await logout();
    } catch (error) {
      setLogoutError(
        error.message || "Unable to sign out. Please try again."
      );
    } finally {
      setLoggingOut(false);
    }
  };

  const handlePreferenceChange = (key, value) => {
    setPreferences((current) => {
      const updated = { ...current, [key]: value };
      localStorage.setItem(preferenceKey, JSON.stringify(updated));
      return updated;
    });
  };

  const pageTitles = {
    Dashboard: "Welcome to NexusFlow",
    Devices: "Device Monitoring",
    Workflows: "Visual Workflow Builder",
    Alerts: "Alert History",
    "Execution History": "Execution History",
    Settings: "Application Settings",
    "User Management": "User Management",
  };

  const pageDescriptions = {
    Devices: "Monitor registered IoT sensors and their latest telemetry.",
    Workflows: "Build IoT automation rules using connected nodes.",
    Settings: "Manage your application preferences.",
  };

  return (
    <div className="app-layout">
      <main className="main-content">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="menu-toggle"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              aria-expanded={menuOpen}
            >
              {menuOpen ? <X size={22} /> : <Menu size={22} />}
            </button>

            <div className="topbar-title">
              <h2>{pageTitles[activePage]}</h2>
              {pageDescriptions[activePage] && (
                <p>{pageDescriptions[activePage]}</p>
              )}
            </div>
          </div>

          {preferences.showConnection && (
            <div className="header-actions">
              <span className="connection">
                <Wifi size={16} /> Connected
              </span>
            </div>
          )}
        </header>

        {menuOpen && (
          <nav className="menu-dropdown">
            {navigation.map(({ name, icon: Icon }) => (
              <button
                key={name}
                type="button"
                className={`menu-dropdown-item ${
                  activePage === name ? "active" : ""
                }`}
                onClick={() => handleNavigation(name)}
              >
                <Icon size={18} />
                <span>{name}</span>
              </button>
                       ))}

            <div className="nf-menu-account">
              <div className="nf-menu-profile">
                <div className="nf-menu-avatar">
                  {user?.name?.charAt(0).toUpperCase() || "U"}
                </div>

                <div className="nf-menu-user-details">
                  <strong>{user?.name || "User"}</strong>

                  <span>
                    {user?.role === "admin"
                      ? "Administrator"
                      : "User"}
                  </span>
                </div>
              </div>

              {logoutError && (
                <p className="nf-menu-logout-error" role="alert">
                  {logoutError}
                </p>
              )}

              <button
                type="button"
                className="nf-menu-logout"
                onClick={handleLogout}
                disabled={loggingOut}
              >
                <LogOut size={18} />

                <span>
                  {loggingOut ? "Signing out..." : "Sign out"}
                </span>
              </button>
            </div>
          </nav>
        )}

        {activePage === "Dashboard" && (
          <>
            <section className="welcome-section">
              <div>
                <h1>IoT Overview</h1>
                <p>
                  Monitor your connected devices, real-time telemetry,
                  and workflow activity from one centralized dashboard.
                </p>
              </div>
            </section>

            <SensorCards />

            <section className="charts-grid">
              <TemperatureChart />
              <HumidityChart />
            </section>

            <section className="bottom-grid">
              <DeviceStatus />
              <AlertPanel />
            </section>

            <TurbineMonitoring />
            <TelemetryMetrics />
            <ExecutionStatus />

            <footer className="dashboard-footer">
              NexusFlow · Visual IoT Telemetry & Rule Engine
            </footer>
          </>
        )}

        {activePage === "Devices" && <DeviceManagement />}
        {activePage === "Workflows" && <WorkflowEditor />}
        {activePage === "Alerts" && <AlertHistory fullPage />}
        {activePage === "Execution History" && <ExecutionHistory />}
        {activePage === "User Management" &&
          user?.role === "admin" && (
            <UserManagement />
          )}
        {activePage === "Settings" && (
          <Settings
            preferences={preferences}
            onPreferenceChange={handlePreferenceChange}
          />
        )}
      </main>
    </div>
  );
}

export default Dashboard;
