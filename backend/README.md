# NexusFlow Backend API & Stream Processing Engine

**Project:** NexusFlow – Visual IoT Telemetry Rule Engine  
**Service:** Node.js / Express / RxJS / WebSocket Backend Core  
**Author / Backend Lead:** Ankit Singh (`teamleader2`)  
**Version:** 0.1.0  
**Phase:** Week 3 Complete (Live WebSocket Telemetry → RxJS Rule Evaluation Integration)  

---

## 1. Architectural Overview

NexusFlow is a high-throughput visual IoT telemetry rule engine. The backend compiles visual workflow graphs (designed via React Flow on the frontend) into executable, reactive RxJS Observable data pipelines that process streaming sensor metrics in real time.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                            FRONTEND (React Flow)                            │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │ HTTP / REST (JSON Graph Schema)
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                          EXPRESS HTTP API LAYER                             │
│   ├── /api/telemetry (Single & Bulk Ingestion, Partial Failure Resilience)  │
│   ├── /api/workflows (Workflow CRUD, Layout Preservation, Versioning)       │
│   ├── /api/workflows/validate (Static AST Validation & Cycle Detection)    │
│   └── /api/workflows/resolve (Topological Sorting & Execution Planning)    │
└──────────────────┬──────────────────────────────────┬───────────────────────┘
                   │                                  │
                   ▼                                  ▼
┌──────────────────────────────────┐ ┌────────────────────────────────────────┐
│     MONGODB INTEGRATION LAYER    │ │        RxJS LOGIC COMPILER CORE        │
│  (Rishi's Time-Series Schema)    │ │   ├── 1. Graph Parser (AST Extractor)  │
│  ├── telemetry (Bucket metrics)  │ │   ├── 2. Graph Validator (DAG cycles)  │
│  ├── workflows (Graph JSON AST)  │ │   ├── 3. Dependency Resolver (Kahn)    │
│  └── TelemetryRepository         │ │   └── 4. Stream Compiler & Handlers:   │
│      (Event-loop yield chunks)   │ │       ├── Data Source (Subject/from)   │
└──────────────────────────────────┘ │       ├── Moving Average (Sliding Win) │
                                     │       ├── Threshold Filter (Zero-eval) │
                                     │       └── Mock SMS Sink (Safe alerts)  │
                                     └────────────────────────────────────────┘
```

### Architectural Principles:
1. **Separation of Concerns**: Workflows (MongoDB document collection) and telemetry data (MongoDB Time-Series collection) are isolated.
2. **Zero `eval()` Policy**: All operators, threshold comparisons, and mathematical transforms are purely declarative without arbitrary JavaScript evaluation.
3. **Reactive Stream Processing**: Pipelines are modeled as RxJS Observables with functional sliding windows and multicast subscriptions.
4. **Safe Ingestion & Non-blocking I/O**: High-throughput telemetry ingestion incorporates payload size limits, bulk batching, and non-blocking event-loop yields (`setImmediate`).

---

## 2. Environment Configuration

Configuration is managed via `backend/src/config/env.js`, loading from `.env` with validated fallbacks:

| Variable | Type | Default | Description |
| :--- | :---: | :--- | :--- |
| `PORT` | `number` | `5000` | Express HTTP server port |
| `NODE_ENV` | `string` | `development` | Runtime environment (`development`, `production`, `test`) |
| `FRONTEND_URL` | `string` | `http://localhost:5173` | Allowed CORS origin for visual canvas |
| `MONGODB_URI` | `string` | `mongodb://localhost:27017/nexusflow` | MongoDB connection URI |
| `DB_NAME` | `string` | `nexusflow` | Target MongoDB database name |
| `TELEMETRY_COLLECTION` | `string` | `telemetry` | Time-Series telemetry collection name |
| `TELEMETRY_TIME_FIELD` | `string` | `timestamp` | Time-series timestamp field (BSON Date) |
| `TELEMETRY_META_FIELD` | `string` | `metadata` | Time-series bucket metadata field |
| `MAX_BATCH_SIZE` | `number` | `500` | Maximum records allowed in a single bulk request |
| `MAX_REQUEST_SIZE` | `string` | `2mb` | Maximum body parser payload size |
| `INGESTION_CHUNK_SIZE` | `number` | `250` | Database sub-batch chunk size for event-loop safety |
| `WS_PATH` | `string` | `/ws/telemetry` | Primary WebSocket telemetry endpoint path |
| `WS_HEARTBEAT_INTERVAL_MS` | `number` | `30000` | WebSocket keep-alive ping interval in milliseconds |
| `WS_MAX_PAYLOAD_BYTES` | `number` | `65536` | Maximum WebSocket frame payload size (bytes) |
| `LOG_LEVEL` | `string` | `info` | Logging verbosity (`debug`, `info`, `warn`, `error`, `silent`) |

---

## 3. Endpoints & API Reference

### 3.1 Service Health & Metadata Directory
* **`GET /api/health`**: Returns system uptime, memory metrics, and MongoDB connection state.
* **`GET /api`**: Self-documenting API directory listing all registered endpoints and documentation paths.

### 3.2 Telemetry Ingestion Endpoints
* **`POST /api/telemetry`**: Ingest a single telemetry sample.
  ```json
  {
    "sensorId": "turbine-temp-01",
    "value": 85.5,
    "unit": "°C",
    "location": "Sector 4"
  }
  ```
* **`POST /api/telemetry/bulk`**: High-throughput bulk ingestion with partial-failure isolation (`207 Multi-Status` on partial rejections).
  - Add query param `?allOrNone=true` for atomic transactional behavior.
* **`GET /api/telemetry/:sensorId`**: Retrieve telemetry history for a sensor with pagination, sorting, and time filters.
* **`GET /api/telemetry/:sensorId/latest`**: Retrieve most recent reading for a sensor.
* **`GET /api/telemetry/metrics`**: Ingested record counts, failure metrics, active sensor counts, and latency tracking.

### 3.3 Visual Workflow Persistence Endpoints
* **`POST /api/workflows`**: Save a new visual workflow graph (`nodes`, `edges`, `name`, `description`).
* **`GET /api/workflows`**: List all saved workflows with optional `?status=draft|active`.
* **`GET /api/workflows/:id`**: Retrieve full workflow JSON for canvas reconstruction.
* **`PUT /api/workflows/:id`**: Update workflow nodes/edges; automatically bumps `version` (+1) and preserves layout coordinates.
* **`DELETE /api/workflows/:id`**: Delete a workflow document.

### 3.4 Graph Validation, Dependency Resolution & Runtime Lifecycle Endpoints
* **`POST /api/workflows/validate`**: Static compile-time AST validation of a submitted graph (detects cycles, invalid types, dangling edges, and disconnected nodes).
* **`GET /api/workflows/:id/validate`**: Validate a stored workflow from database.
* **`POST /api/workflows/resolve`**: Compiles validated nodes and edges into active adjacency lists, Kahn's topological sort, and execution stages.
* **`GET /api/workflows/:id/resolve`**: Resolve dependencies for a stored workflow.
* **`GET /api/workflows/runtime/active`**: List all active compiled RxJS pipelines in memory with evaluation stats.
* **`POST /api/workflows/:id/start`**: Compile and activate a saved workflow pipeline in memory.
* **`POST /api/workflows/:id/stop`**: Stop and unsubscribe an active workflow pipeline.
* **`POST /api/workflows/:id/replace`**: Atomically compile and replace an active workflow pipeline without duplicate subscriptions.

### 3.5 WebSocket Live Telemetry Endpoint (Week 3 Days 2–3)
* **Connection URL**: `ws://localhost:5000/ws/telemetry` (alias `/ws` also accepted on the same Express HTTP server port)
* **Wrapped Telemetry Frame**:
  ```json
  {
    "type": "telemetry",
    "payload": {
      "sensorId": "turbine-temp-01",
      "value": 85.5,
      "unit": "°C",
      "sensorType": "temperatureSensor"
    }
  }
  ```
* **Ack Response**: `{ "type": "telemetry_ack", "sensorId": "turbine-temp-01", "timestamp": "...", "matchedWorkflows": 1 }`
* **Live Rule Evaluation & Broadcast**: Valid telemetry is routed via `TelemetryStreamService` to `RuleExecutionService`, which maintains active compiled RxJS pipelines in memory indexed by `sensorId`. When a pipeline sink triggers, `{ "type": "rule_execution", ...RuleExecutionResult }` is emitted to subscribed WebSocket clients.
* **Control Frames**: `ping` -> `pong`, `subscribe_workflow` -> `subscribed`, `unsubscribe_workflow` -> `unsubscribed`.
* **Responsibility Separation**: Live WebSocket telemetry is validated, normalized into `TelemetryEvent`, and evaluated in memory without duplicating REST MongoDB writes.

---

## 4. RxJS Logic Compiler Programmatic Usage

The compiler converts visual workflow ASTs into reactive RxJS pipelines.

```javascript
import { executeWorkflow, compileWorkflow } from './src/compiler/index.js';

const workflow = {
  name: 'Turbine Overheat Detection Pipeline',
  nodes: [
    { id: 'src', type: 'temperatureSensor', config: { sensorId: 'turbine-01' } },
    { id: 'avg', type: 'movingAverage', config: { windowSize: 3, partialWindow: false } },
    { id: 'thresh', type: 'threshold', config: { operator: '>', threshold: 80 } },
    { id: 'sms', type: 'smsAlert', config: { recipient: '+15550199' } }
  ],
  edges: [
    { source: 'src', target: 'avg' },
    { source: 'avg', target: 'thresh' },
    { source: 'thresh', target: 'sms' }
  ]
};

// Execute sequence [70, 75, 78, 82, 85, 90]
const result = executeWorkflow(workflow, {
  sequence: [70, 75, 78, 82, 85, 90]
});

console.log('Success:', result.success);
console.log('Dispatched Alerts:', result.alerts.length); // 2 alerts
console.log('Alert 1 Average:', result.alerts[0].movingAverage); // 81.67°C
console.log('Alert 2 Average:', result.alerts[1].movingAverage); // 85.67°C
```

---

## 5. Benchmark Performance Results

Executed on AMD Ryzen 5 5500U (12 cores @ 2.1GHz), 8GB RAM, Node.js v22.18.0:

### 5.1 Throughput & Latency
| Workload Scenario | Concurrency | Total Records | Throughput (Records/sec) | Avg Latency | p95 Latency | p99 Latency |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Single Ingestion (Sequential)** | `c=1` | 200 | **384.6 req/s** | 2.44 ms | 4.20 ms | 10.64 ms |
| **Single Ingestion (Concurrent)** | `c=20` | 500 | **718.5 req/s** | 27.58 ms | 38.71 ms | 42.86 ms |
| **Bulk Ingestion (Batch=50)** | `c=5` | 1,000 | **23,938 records/s** | 10.17 ms | 15.51 ms | 15.70 ms |
| **Bulk Ingestion (Batch=250)** | `c=5` | 2,500 | **42,134 records/s** | 28.74 ms | 36.15 ms | 36.15 ms |
| **Bulk Ingestion Max (Batch=500)** | `c=4` | 5,000 | **60,000 records/s** | 30.55 ms | 43.97 ms | 43.97 ms |
| **Bulk Partial-Failure Resilience** | `c=2` | 1,000 (10% bad) | **26,024 records/s** | 6.01 ms | 9.94 ms | 9.94 ms |

### 5.2 Record Accounting & Memory Impact
* **Record Accounting**: 100% precision. 0 unaccounted records across all load scenarios.
* **Memory Stability**: RSS increased by only +1.21 MB during a 5,000-record max-batch burst, with automatic V8 garbage collection reclaim immediately following execution.

### 5.3 Week 3 Sustained Live WebSocket + RxJS Rule Evaluation Benchmark
Executed with `npm run benchmark:live` (`2,000` live WebSocket messages across `4` concurrent devices and `4` active compiled RxJS workflows on AMD Ryzen 5 5500U, Node.js v22.18.0):

| Metric | Measured Result |
| :--- | :--- |
| **Telemetry Events Received** | `2,000` |
| **Rule Evaluations Completed** | `2,000` |
| **Rule Triggers Generated (`rule_execution`)** | `1,096` (all `1,096` received by listener client) |
| **Processing Errors** | `0` |
| **Sustained Duration** | `1,101.57 ms` |
| **Throughput** | `1,815.58 events/sec` (`1,815.58 rule evals/sec`) |
| **WS Ack Latency (Min / Avg / p50 / p95 / p99 / Max)** | `0.911 / 2.19 / 1.733 / 4.785 / 8.358 / 35.806 ms` |
| **Heap Memory (Before → Peak / After)** | `29.7 MB → 37.92 MB / 37.92 MB` |
| **RSS Memory (Before → Peak → After)** | `77.73 MB → 96.20 MB → 93.50 MB` |

---

## 6. Local Setup & Testing Suite

### Setup & Running
```bash
cd backend
npm install
cp .env.example .env   # Configure PORT, MONGODB_URI, WS_PATH, etc.
npm start              # Starts Express REST API + WebSocket gateway on PORT 5000
```

### Test & Benchmark Commands
```bash
# Run complete test suite
npm test

# Run REST ingestion benchmark
npm run benchmark

# Run Week 3 live WebSocket + RxJS rule evaluation benchmark
npm run benchmark:live

# Run compiler, WebSocket, and live rule evaluation tests
node --test tests/compiler.handlers.test.js tests/logic.compiler.test.js tests/websocket.telemetry.test.js tests/rule.execution.test.js tests/live.evaluation.test.js tests/live.integration.audit.test.js

# Run reproducible Day 4 live evaluation demo ([70, 75, 78, 82, 85, 90] -> 2 mock alerts)
node scripts/demo-live-evaluation.js
```

---

## 7. Known Limitations & Technical Debt

1. **Simulated Alert Sinks (Week 4 Pending)**: SMS (`smsAlert`), Webhook, and Email notification sinks are mock implementations recording `RuleExecutionResult` (`isMock: true`, `status: 'DISPATCHED_MOCK'`). Real Twilio SMS and outbound HTTP webhook dispatch belong to Week 4.
2. **Database DDL Coordination (Rishi)**: The backend uses an adaptive Time-Series integration contract (`DATABASE_INTEGRATION_CONTRACT.md`); live MongoDB cluster verification with Rishi remains pending.
3. **Frontend Canvas Integration (Vanshika)**: React Flow dashboard & real-time UI charting components (Recharts/Chart.js) are on the frontend track and not yet wired end-to-end against a deployed backend.
4. **Live WebSocket Raw Telemetry Fan-Out Option**: Incoming WebSocket `telemetry` frames currently return `telemetry_ack` to the sender and broadcast `rule_execution` frames; raw `{ type: 'telemetry' }` fan-out for passive UI gauges can be added once frontend confirms subscription preferences.

---

## 8. Remaining Integration Work (Week 4)

Detailed live execution architecture and event schemas are documented in [LIVE_EXECUTION_ARCHITECTURE.md](../LIVE_EXECUTION_ARCHITECTURE.md).

### Week 3 *(Completed)*:
- WebSocket telemetry gateway (`WS /ws/telemetry` & `/ws`) attached to Express HTTP server.
- `TelemetryStreamService` validation & `TelemetryEvent` normalization decoupled from MongoDB REST ingestion.
- `RuleExecutionService` active pipeline registry, $O(1)$ `sensorId` routing, runtime start/stop/replace controls, and continuous RxJS rule evaluation.

### Week 4 *(Remaining)*:
- Wire compiled action sinks to outbound notification providers (Twilio SMS, Email, outbound Webhooks).
- Complete bidirectional integration with Vanshika's React Flow frontend canvas and live dashboards.
- Production MongoDB cluster verification with Rishi.
- Docker containerization and deployment verification.
- Docker containerization and deployment verification.
