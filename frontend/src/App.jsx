import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, Controls, MiniMap,
  addEdge, useNodesState, useEdgesState, useReactFlow,
} from '@xyflow/react';
import Sidebar from './components/Sidebar';
import CustomNode from './components/CustomNode';
import ConfigPanel from './components/ConfigPanel';
import OpenDialog from './components/OpenDialog';
import AlertStrip from './components/AlertStrip';
import SensorChart from './components/SensorChart';
import { serializeGraph } from './utils/serialize';
import { connectionError, validateWorkflow } from './utils/validate';
import { toFlow, maxNodeNumber } from './utils/workflowMapper';
import * as api from './utils/api';
import { startSimulator } from './utils/simulator';
import { buildGraph, ingest } from './utils/liveEngine';
import useServerFeed from './hooks/useServerFeed';

const nodeTypes = {
  turbineSensor: CustomNode,
  temperatureSensor: CustomNode,
  humiditySensor: CustomNode,
  movingAverage: CustomNode,
  threshold: CustomNode,
  smsAlert: CustomNode,
  webhook: CustomNode,
};
let idCounter = 0;
const nextId = () => `node-${++idCounter}`;

function Canvas() {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [workflowName, setWorkflowName] = useState('My Workflow');
  const [selectedId, setSelectedId] = useState(null);
  const [workflowId, setWorkflowId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [liveMode, setLiveMode] = useState('off'); // 'off' | 'demo' | 'server'
  const [readings, setReadings] = useState({});
  const [engineTick, setEngineTick] = useState(0);
  const [glowing, setGlowing] = useState(() => new Set());
  const [flashing, setFlashing] = useState(() => new Set());
  const [alerts, setAlerts] = useState([]);
  const [history, setHistory] = useState({}); // sensorId -> last readings
  const [status, setStatus] = useState('draft'); // draft | active | paused
  const [notice, setNotice] = useState(null);
  const engineState = useRef({});
  const graphRef = useRef(null);
  const noticeTimer = useRef(null);
  const { screenToFlowPosition, getNodes, getEdges } = useReactFlow();

  // Validation runs on every change so the user gets live feedback.
  const validation = useMemo(
    () => validateWorkflow(nodes, edges, workflowName),
    [nodes, edges, workflowName]
  );
  const graph = useMemo(() => buildGraph(nodes, edges), [nodes, edges]);
  graphRef.current = graph;

  const displayNodes = useMemo(
    () => nodes.map((n) => ({
      ...n,
      data: {
        ...n.data,
        issues: validation.byNode[n.id] ?? [],
        flash: flashing.has(n.id),
        live: n.data.category === 'Data Source' ? readings[n.data.config?.sensorId] : undefined,
        engine: engineState.current[n.id] ? { ...engineState.current[n.id] } : undefined,
      },
    })),
    [nodes, validation, readings, engineTick, flashing]
  );

  const displayEdges = useMemo(
    () => edges.map((e) => (glowing.has(e.id) ? { ...e, className: 'wire-glow' } : e)),
    [edges, glowing]
  );

  // ---- Live data: from the server WebSocket or the built-in demo simulator ----
  const handleLiveEvent = useCallback((msg) => {
    // Real alerts from the backend: each one names the node that fired.
    if (msg?.type === 'rule_execution') {
      const nodeId = msg.nodeId;
      const label = graphRef.current?.byId[nodeId]?.label ?? msg.nodeType ?? 'Action';
      const key = msg.executionId ?? `${Date.now()}-${nodeId}`;
      const time = new Date(msg.timestamp ?? Date.now()).toLocaleTimeString();
      setAlerts((a) => [
        { key, time, text: `${label} fired at ${msg.sampleValue ?? '?'}${msg.isMock ? ' (mock)' : ''}` },
        ...a,
      ].slice(0, 5));
      if (nodeId) {
        setFlashing((f) => new Set([...f, nodeId]));
        setTimeout(() => setFlashing((f) => {
          const next = new Set(f);
          next.delete(nodeId);
          return next;
        }), 1200);
      }
      return;
    }

    // Local preview: telemetry readings from the demo simulator.
    if (msg?.sensorId == null || typeof msg.value !== 'number') return;
    if (msg.type !== 'telemetry') return;
    setReadings((r) => ({ ...r, [msg.sensorId]: { value: msg.value, timestamp: msg.timestamp } }));
    setHistory((h) => {
      const time = new Date(msg.timestamp ?? Date.now()).toLocaleTimeString();
      const list = [...(h[msg.sensorId] ?? []), { time, value: msg.value }].slice(-30);
      return { ...h, [msg.sensorId]: list };
    });
    if (graphRef.current) {
      const now = Date.now();
      const actionIds = Object.values(graphRef.current.byId)
        .filter((n) => n.category === 'Action Trigger').map((n) => n.id);
      const before = Object.fromEntries(actionIds.map((id) => [id, engineState.current[id]?.triggered ?? 0]));
      ingest(graphRef.current, engineState.current, msg, now);
      setEngineTick((t) => t + 1);

      const fired = actionIds.filter((id) => (engineState.current[id]?.triggered ?? 0) > before[id]);
      if (fired.length) {
        const time = new Date(now).toLocaleTimeString();
        const newAlerts = fired.map((id) => ({
          key: `${now}-${id}`,
          time,
          text: `${graphRef.current.byId[id].label} fired at ${msg.value}`,
        }));
        setAlerts((a) => [...newAlerts, ...a].slice(0, 5));
        setFlashing((f) => new Set([...f, ...fired]));
        setTimeout(() => setFlashing((f) => {
          const next = new Set(f);
          fired.forEach((id) => next.delete(id));
          return next;
        }), 1200);
      }

      const lit = graphRef.current.edgeIds.filter(
        ({ source }) => engineState.current[source]?.emittedAt === now
      ).map((e) => e.id);
      if (lit.length) {
        setGlowing((g) => new Set([...g, ...lit]));
        setTimeout(() => setGlowing((g) => {
          const next = new Set(g);
          lit.forEach((id) => next.delete(id));
          return next;
        }), 900);
      }
    }
  }, []);

  const serverStatus = useServerFeed({
    enabled: liveMode === 'server',
    workflowId,
    onEvent: handleLiveEvent,
  });

  const sensorList = useMemo(() => {
    const seen = new Map();
    nodes.forEach((n) => {
      if (n.data.category === 'Data Source' && n.data.config?.sensorId) seen.set(n.data.config.sensorId, n.type);
    });
    return [...seen].map(([sensorId, type]) => ({ sensorId, type }));
  }, [nodes]);
  const sensorKey = JSON.stringify(sensorList);

  useEffect(() => {
    if (liveMode !== 'demo' || sensorList.length === 0) return undefined;
    return startSimulator(sensorList, handleLiveEvent);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveMode, sensorKey, handleLiveEvent]);

  const changeLiveMode = (mode) => {
    setLiveMode(mode);
    setReadings({});
    engineState.current = {};
    setAlerts([]);
    setFlashing(new Set());
    setHistory({});
  };

  const selectedNode = displayNodes.find((n) => n.id === selectedId) ?? null;

  const flash = (type, text) => {
    setNotice({ type, text });
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 3500);
  };

  const isValidConnection = useCallback(
    (conn) => !connectionError(conn, getNodes(), getEdges()),
    [getNodes, getEdges]
  );

  const onConnect = useCallback(
    (params) => setEdges((eds) => addEdge({ ...params, animated: true }, eds)),
    [setEdges]
  );

  // When a drag ends on a node but the connection is not allowed, explain why.
  const onConnectEnd = useCallback((_, state) => {
    if (!state.toNode || state.isValid !== false) return;
    const fromIsSource = state.fromHandle?.type !== 'target';
    const conn = fromIsSource
      ? { source: state.fromNode.id, target: state.toNode.id }
      : { source: state.toNode.id, target: state.fromNode.id };
    const msg = connectionError(conn, getNodes(), getEdges());
    if (msg) flash('error', msg);
  }, [getNodes, getEdges]);

  const onDragOver = useCallback((e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }, []);

  const onDrop = useCallback((e) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData('application/nexusflow');
    if (!raw) return;
    const item = JSON.parse(raw);
    const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    setNodes((nds) => nds.concat({ id: nextId(), type: item.type, position, data: item }));
  }, [screenToFlowPosition, setNodes]);

  const updateConfig = (key, value) => {
    setNodes((nds) =>
      nds.map((n) =>
        n.id === selectedId
          ? { ...n, data: { ...n.data, config: { ...n.data.config, [key]: value } } }
          : n
      )
    );
  };

  const deleteSelected = () => {
    setNodes((nds) => nds.filter((n) => n.id !== selectedId));
    setEdges((eds) => eds.filter((e) => e.source !== selectedId && e.target !== selectedId));
    setSelectedId(null);
  };

  const checkValid = () => {
    if (validation.total === 0) return true;
    const first = validation.workflow[0] ?? Object.values(validation.byNode)[0][0];
    flash('error', `Fix ${validation.total} issue${validation.total > 1 ? 's' : ''} before saving. ${first}`);
    return false;
  };

  const saveToServer = async () => {
    if (!checkValid()) return;
    setBusy(true);
    try {
           const payload = serializeGraph(nodes, edges, workflowName);
      const saved = workflowId
        ? await api.updateWorkflow(workflowId, payload)
        : await api.createWorkflow(payload);
      setWorkflowId(saved.id ?? saved._id ?? workflowId);
      flash('success', workflowId ? 'Workflow updated on the server.' : 'Workflow saved to the server.');
    } catch (err) {
      flash('error', err.message);
    } finally {
      setBusy(false);
    }
  };

  const openList = async () => {
    setDialog({ items: [], loading: true });
    try {
      setDialog({ items: await api.listWorkflows(), loading: false });
    } catch (err) {
      setDialog(null);
      flash('error', err.message);
    }
  };

  const loadWorkflow = async (id) => {
    try {
      const wf = await api.getWorkflow(id);
      const flow = toFlow(wf);
      idCounter = maxNodeNumber(flow.nodes);
      setNodes(flow.nodes);
      setEdges(flow.edges);
      setWorkflowName(wf.name);
      setWorkflowId(wf.id ?? id);
      setStatus(wf.status ?? 'draft');
      setSelectedId(null);
      setDialog(null);
      flash(flow.skipped.length ? 'error' : 'success',
        flow.skipped.length ? `Loaded, but skipped unsupported nodes: ${flow.skipped.join(', ')}` : `Opened "${wf.name}".`);
    } catch (err) {
      flash('error', err.message);
    }
  };

  const removeWorkflow = async (id) => {
    if (!window.confirm('Delete this saved workflow?')) return;
    try {
      await api.deleteWorkflow(id);
      if (id === workflowId) setWorkflowId(null);
      setDialog((d) => ({ ...d, items: d.items.filter((w) => (w.id ?? w._id) !== id) }));
    } catch (err) {
      flash('error', err.message);
    }
  };

  const saveGraph = () => {
    if (!checkValid()) return;
    const json = serializeGraph(nodes, edges, workflowName);
    const text = JSON.stringify(json, null, 2);
    console.log(text);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = 'nexusflow-workflow.json';
    a.click();
    flash('success', 'Workflow saved as JSON.');
  };

  const clearGraph = () => {
    setNodes([]);
    setEdges([]);
    setSelectedId(null);
    setWorkflowId(null);
    setStatus('draft');
    idCounter = 0;
  };

  return (
    <>
    <div className="canvas">
      <div className="toolbar">
        <input
          value={workflowName}
          onChange={(e) => setWorkflowName(e.target.value)}
          placeholder="Workflow name"
        />
        <select className="live-select" value={liveMode} onChange={(e) => changeLiveMode(e.target.value)}>
          <option value="off">Live: Off</option>
          <option value="demo">Live: Demo data</option>
          <option value="server">Live: Server</option>
        </select>
        {liveMode === 'demo' && <span className="badge ok">● Demo data</span>}
        {liveMode === 'server' && (
          <span className={`badge ${serverStatus === 'open' ? 'ok' : 'warn'}`}>
            {serverStatus === 'open' ? '● Connected' : serverStatus === 'connecting' ? 'Connecting…' : '○ Offline'}
          </span>
        )}
        <span className={`badge ${validation.total ? 'warn' : 'ok'}`}>
          {validation.total ? `⚠ ${validation.total} issue${validation.total > 1 ? 's' : ''}` : '✓ Valid'}
        </span>
        <button onClick={saveToServer} disabled={busy}>{workflowId ? 'Update' : 'Save'}</button>
        <select className="live-select" value={status} onChange={(e) => setStatus(e.target.value)}
          title="Only Active workflows run on the server">
          <option value="draft">Draft (not running)</option>
          <option value="active">Active (runs)</option>
          <option value="paused">Paused</option>
        </select>
        <button onClick={openList}>Open</button>
        <button className="secondary" onClick={saveGraph}>Export JSON</button>
        <button className="secondary" onClick={clearGraph}>New</button>
      </div>
      {notice && <div className={`notice ${notice.type}`}>{notice.text}</div>}
      {selectedNode?.data.category === 'Data Source' && liveMode !== 'off' && (
        <SensorChart
          sensorId={selectedNode.data.config?.sensorId}
          unit={selectedNode.data.config?.unit}
          points={history[selectedNode.data.config?.sensorId] ?? []}
        />
      )}
      <AlertStrip alerts={alerts} />
      <ReactFlow
        nodes={displayNodes}
        edges={displayEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        isValidConnection={isValidConnection}
        onDrop={onDrop}
        onDragOver={onDragOver}
        onNodeClick={(_, node) => setSelectedId(node.id)}
        onPaneClick={() => setSelectedId(null)}
        deleteKeyCode={['Backspace', 'Delete']}
        fitView
      >
        <Background gap={20} />
        <Controls />
        <MiniMap pannable zoomable />
      </ReactFlow>
    </div>
    {dialog && (
      <OpenDialog
        items={dialog.items}
        loading={dialog.loading}
        onLoad={loadWorkflow}
        onDelete={removeWorkflow}
        onClose={() => setDialog(null)}
      />
    )}
    <ConfigPanel
      node={selectedNode}
      issues={selectedNode?.data.issues}
      onChange={updateConfig}
      onDelete={deleteSelected}
    />
    </>
  );
}

export default function App() {
  return (
    <div className="app">
      <header className="topbar">NexusFlow <span>Visual IoT Rule Builder</span></header>
      <div className="main">
        <ReactFlowProvider>
          <Sidebar />
          <Canvas />
        </ReactFlowProvider>
      </div>
    </div>
  );
}