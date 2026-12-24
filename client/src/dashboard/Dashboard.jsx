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

function Dashboard() {
  const [activePage, setActivePage] = useState("Dashboard");
  const [menuOpen, setMenuOpen] = useState(false);

  const navigation = [
    { name: "Dashboard", icon: LayoutDashboard },
    { name: "Devices", icon: Cpu },
    { name: "Workflows", icon: Workflow },
    { name: "Alerts", icon: Bell },
    { name: "Execution History", icon: History },
  ];

  const handleNavigation = (page) => {
    setActivePage(page);
    setMenuOpen(false);
  };

  const pageTitles = {
    Dashboard: "Welcome to NexusFlow",
    Devices: "Device Monitoring",
    Workflows: "Visual Workflow Builder",
    Alerts: "Alert History",
    "Execution History": "Execution History",
  };

  const pageDescriptions = {
    Devices: "Monitor registered IoT sensors and their latest telemetry.",
    Workflows: "Build IoT automation rules using connected nodes.",
  };

  return (
    <div className="app-layout">
      <main className="main-content">

        {/* Common Topbar */}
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

          <div className="header-actions">
            <span className="connection">
              <Wifi size={16} /> Connected
            </span>
          </div>
        </header>

        {/* Dropdown Navigation */}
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
          </nav>
        )}

        {/* Dashboard */}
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

        {/* Devices */}
        {activePage === "Devices" && <DeviceStatus fullPage />}

        {/* Workflows */}
        {activePage === "Workflows" && <WorkflowEditor />}

        {/* Alerts */}
        {activePage === "Alerts" && <AlertHistory fullPage />}

        {/* Execution History */}
        {activePage === "Execution History" && <ExecutionHistory />}

      </main>
    </div>
  );
}

export default Dashboard;