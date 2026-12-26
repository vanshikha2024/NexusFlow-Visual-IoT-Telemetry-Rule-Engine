# NexusFlow — Visual IoT Telemetry & Rule Engine

NexusFlow lets a factory floor manager build and run IoT rules visually, without writing application code. A React Flow graph is validated, compiled into RxJS observables and evaluated against incoming telemetry. MongoDB native time-series collections store readings; alerts and execution history show the results.

## Features

- Drag-and-drop workflow editor with saved graphs, validation, simulation and live start/stop controls.
- Sensor sources (temperature, humidity, turbine), moving averages, threshold conditions, mock SMS, Telegram and HTTPS webhook actions.
- Single and bulk telemetry ingestion over authenticated REST; authenticated WebSocket producers and browser subscribers.
- Native MongoDB time-series storage, live dashboards, workflow activity highlighting and execution history.
- Login, registration, administrator user management, revocable sessions, device credentials and alert status management.
- Live alert refresh after execution-history persistence, with automatic reconnect and correct notification labels.

## Architecture

```text
Devices / mock telemetry
    -> authenticated REST or WebSocket ingestion
    -> MongoDB time-series collection + shared telemetry stream
    -> sensor-indexed, compiled RxJS workflow
    -> threshold / processing / notification actions
    -> MongoDB execution history
    -> authenticated WebSocket notification -> dashboard / Alerts page
```

## Local setup (Windows PowerShell)

Prerequisites: Node.js 24 (the locally tested runtime), npm, Git and a running MongoDB server supporting native time-series collections.

From the repository root:

```powershell
Push-Location backend
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
Pop-Location

Push-Location client
npm ci
Pop-Location
```

For a **new installation**, edit `backend/.env`. Set the MongoDB URI, ensure its database name matches `DB_NAME`, and use a collection name that does not conflict with an existing non-time-series collection. Set `FRONTEND_URL=http://localhost:5173` and generate a unique JWT secret:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Copy the generated value into `JWT_SECRET` in your private `backend/.env`. Do not publish the generated value. If the project is already configured, preserve its existing environment file, database, collection and JWT secret. Changing the secret invalidates existing sessions.

The frontend defaults to `http://localhost:5000` and `ws://localhost:5000/ws`. If custom local ports are needed, set `VITE_SERVER_URL` and `VITE_WS_URL` in a private `client/.env` and align the backend origin/path settings. Open the frontend at `http://localhost:5173` to keep local cookie authentication consistent.

### Create the first administrator (new installation only)

Run from the repository root in PowerShell 7. The script refuses to replace existing accounts.

```powershell
Push-Location backend
try {
    $env:ADMIN_NAME = Read-Host "Administrator name"
    $env:ADMIN_EMAIL = Read-Host "Administrator email"
    $env:ADMIN_PASSWORD = Read-Host "Password (at least 12 characters)" -MaskInput
    node scripts/createAdmin.js
} finally {
    Remove-Item Env:ADMIN_NAME,Env:ADMIN_EMAIL,Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
    Pop-Location
}
```

### Start the application

Terminal 1 (repository root):

```powershell
Set-Location backend
npm run dev
```

Terminal 2 (repository root):

```powershell
Set-Location client
npm run dev
```

Open `http://localhost:5173`, sign in with an existing account, and check `http://localhost:5000/api/health`. Confirm that the backend logs a MongoDB connection and a verified time-series collection.

## Demonstration

1. Sign in as administrator. Register a demonstration device (or use an existing enabled device).
2. Issue a credential only for a device that has no credential; store the displayed key securely. Do not rotate an existing device's key unnecessarily.
3. Create a workflow: Turbine Sensor → Moving Average → Threshold Condition → SMS Alert. Set the source sensor ID, window size 3, threshold operator `>`, threshold value 85 and a mock SMS message; connect the nodes, save, validate and start.
4. Use an existing registered sensor ID and its device API key. For a new test device only, send three or more readings below/above threshold from the project root in PowerShell 7:

```powershell
$sensorId = Read-Host "Registered demonstration sensor ID"
$deviceKey = Read-Host "Device API key" -MaskInput
try {
    foreach ($value in @(60, 65, 70, 95, 96, 97)) {
        $body = @{
            sensorId = $sensorId
            value = $value
            unit = "C"
            timestamp = [DateTime]::UtcNow.ToString("o")
        } | ConvertTo-Json
        Invoke-RestMethod -Uri "http://localhost:5000/api/telemetry" `
            -Method POST -ContentType "application/json" `
            -Headers @{ "X-Device-Key" = $deviceKey } -Body $body
        Start-Sleep -Seconds 1
    }
} finally {
    Remove-Variable deviceKey -ErrorAction SilentlyContinue
}
```

5. Inspect live charts, workflow node activity and execution history. Open Alerts and observe automatic updates. Acknowledge, resolve and reopen an alert.
6. SMS is intentionally mocked. For real webhook delivery, use an approved HTTPS endpoint configured in `WEBHOOK_ALLOWED_HOSTS`; Telegram sends only if valid private bot credentials/chat ID are configured. Use controlled test destinations to avoid unwanted notifications.

The Alerts page currently displays events from the latest 50 executions; the dashboard displays the latest five alert rows. Historical records remain in the database.

## API overview

| Path | Purpose |
|---|---|
| `GET /api/health` | Public service health |
| `POST /api/auth/login`, `POST /api/auth/logout` | Cookie/session authentication |
| `GET /api/auth/me` | Authenticated user profile |
| `GET /api/auth/users` | Administrator user management |
| `POST /api/telemetry`, `POST /api/telemetry/bulk` | Device-authenticated ingestion (each bulk request belongs to one sensor) |
| `GET /api/telemetry/:sensorId`, `GET /api/telemetry/:sensorId/latest` | Authenticated telemetry queries |
| `GET /api/telemetry/metrics` | Runtime metrics |
| `/api/devices` | Device management and administrator-only credentials |
| `/api/workflows` | Workflow CRUD, validation, execution and runtime controls |
| `GET /api/execution-history` | Recent authenticated execution history |
| `PATCH /api/execution-history/:id/alerts/:alertKey/status` | Alert status update |
| `/ws` | WebSocket device producers and browser subscribers |

## Tests and performance

```powershell
Push-Location backend
npm test -- --test-timeout=5000
Pop-Location

Push-Location client
npm test
npm run lint
npm run build
Pop-Location
```

For the disposable in-memory ingestion benchmark:

```powershell
Push-Location backend
$env:BENCHMARK_DB = "mock"
try { npm run benchmark } finally {
    Remove-Item Env:BENCHMARK_DB -ErrorAction SilentlyContinue
    Pop-Location
}
```

The MongoDB benchmark uses real device authentication and writes records and benchmark devices. Before running `BENCHMARK_DB=mongodb`, configure a **separate test database URI and consistent DB_NAME**, not your existing demonstration database. The script checks record accounting and reports latency, memory and records/second; a bulk record rate is not an individual database operation rate. Do not drop any existing data.

## Configuration and security

- Never commit real `backend/.env`, `client/.env`, JWT secrets, device keys or Telegram tokens.
- Leave live deployment disabled unless explicitly configured and tested. Local development uses plain localhost HTTP/WS; a future deployment requires HTTPS/WSS and compatible cookie/origin configuration.
- Live alerts use a lightweight `execution_history_changed` frame after successful persistence. The browser fetches the authorized saved history, including acknowledgment and resolution state, rather than trusting transient or duplicate alert payloads.
