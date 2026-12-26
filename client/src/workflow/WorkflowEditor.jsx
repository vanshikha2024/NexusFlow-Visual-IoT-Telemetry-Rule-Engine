import { authenticatedFetch } from "../services/authenticatedFetch";
import { useCallback, useEffect, useState } from "react";
import useWorkflowActivity from "../hooks/useWorkflowActivity";

import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  useReactFlow,
} from "@xyflow/react";

import "@xyflow/react/dist/style.css";

import {
  Save,
  Trash2,
  FolderOpen,
  Eraser,
  ShieldCheck,
  Play,
  Square,
} from "lucide-react";

import Sidebar from "./Sidebar";
import CustomNode from "./CustomNode";
import ConfigPanel from "./ConfigPanel";

import {
  createWorkflow,
  getWorkflows,
  getWorkflowById,
  updateWorkflow,
  deleteWorkflow,
  validateWorkflowGraph,
  startWorkflow,
  stopWorkflow,
} from "../services/api";

const nodeTypes = {
  dataSource: CustomNode,
  math: CustomNode,
  action: CustomNode,
};

let idCounter = 0;

const nextId = (existingNodes = []) => {
  const existingIds = new Set(
    existingNodes.map((node) => node.id)
  );

  let newId;

  do {
    idCounter += 1;
    newId = `node_${idCounter}`;
  } while (existingIds.has(newId));

  return newId;
};
function normalizeLoadedNode(node) {
  if (node.data?.category && node.data?.label) {
    return node;
  }

  const type = String(node.type || "").toLowerCase();

  const isSource = type === "datasource";

  const isAction = [
    "action",
    "sms",
    "webhook",
    "telegram",
    "sink",
  ].includes(type);

  const category = isSource
    ? "Data Sources"
    : isAction
      ? "Actions"
      : "Processing";

  const color = isSource
    ? "#0ea5e9"
    : isAction
      ? "#ef4444"
      : "#8b5cf6";

  return {
    ...node,
    type: isSource
      ? "dataSource"
      : isAction
        ? "action"
        : "math",

    data: {
      ...node.data,
      category,
      color,
      label: node.data?.label || node.label || node.type,
      description: node.data?.description || node.description || "",
      config: {
        ...(node.config || {}),
        ...(node.data?.config || {}),
      },
    },
  };
}

function WorkflowCanvas() {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);

  const [workflowName, setWorkflowName] = useState("Create Workflow Name");
  const [workflowId, setWorkflowId] = useState(null);
  const [message, setMessage] = useState("");

  const [validationErrors, setValidationErrors] = useState([]);
  const [validationSuccess, setValidationSuccess] = useState(false);

  const [loading, setLoading] = useState(false);
  const [savedWorkflows, setSavedWorkflows] = useState([]);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState("");

  const [selectedNodeId, setSelectedNodeId] = useState(null);

  const [executing, setExecuting] = useState(false);
  const [executionResult, setExecutionResult] = useState(null);

  // Workflow lifecycle status
  const [workflowStatus, setWorkflowStatus] = useState("draft");
  const [lifecycleLoading, setLifecycleLoading] = useState(false);
  const activeNodes = useWorkflowActivity(
    workflowId,
    workflowStatus
  );
  const displayNodes = nodes.map((node) => ({
    ...node,
    className: [
      node.className,
      activeNodes[node.id] ? "nf-live-node" : "",
    ]
      .filter(Boolean)
      .join(" "),
  }));

  const displayEdges = edges.map((edge) => {
    const isActive = Boolean(activeNodes[edge.source]);

    return {
      ...edge,
      animated: isActive,
      className: [
        edge.className,
        isActive ? "nf-live-edge" : "",
      ]
        .filter(Boolean)
        .join(" "),
    };
  });

  const selectedNode =
    nodes.find((node) => node.id === selectedNodeId) || null;

  const { screenToFlowPosition } = useReactFlow();

  // Update selected node configuration
  const updateNodeConfig = (key, value) => {
    setNodes((currentNodes) =>
      currentNodes.map((node) =>
        node.id === selectedNodeId
          ? {
              ...node,
              data: {
                ...node.data,
                config: {
                  ...(node.data.config || {}),
                  [key]: value,
                },
              },
            }
          : node
      )
    );
  };

  // Refresh saved workflows
  const refreshWorkflows = async () => {
    try {
      const result = await getWorkflows();
      const workflows = result.workflows || [];

      setSavedWorkflows(workflows);
    } catch (error) {
      console.error("Failed to load workflows:", error);
    }
  };

  useEffect(() => {
    let cancelled = false;

    const loadWorkflows = async () => {
      try {
        const result = await getWorkflows();
        const workflows = result.workflows || [];

        if (!cancelled) {
          setSavedWorkflows(workflows);
        }
      } catch (error) {
        console.error("Failed to load workflows:", error);
      }
    };

    void loadWorkflows();

    return () => {
      cancelled = true;
    };
  }, []);

  // Validate workflow
  const handleValidateWorkflow = async () => {
    try {
      const validation = await validateWorkflowGraph({
        nodes,
        edges,
      });

      const errors = (validation.errors || []).map(
        (item) => item.message || String(item)
      );

      setValidationErrors(errors);
      setValidationSuccess(validation.isValid);

      if (validation.isValid) {
        setMessage("Workflow validation successful! Ready for execution.");
      } else {
        setMessage(
          `Workflow validation failed: ${errors.length} issue(s) found.`
        );
      }
    } catch (error) {
      console.error("Workflow validation failed:", error);

      setValidationErrors([error.message]);
      setValidationSuccess(false);

      setMessage("Unable to validate workflow with the backend.");
    }
  };

  // Start persistent workflow runtime
  const handleStartWorkflow = async () => {
    if (!workflowId) {
      setMessage("Please save the workflow before starting it.");
      return;
    }

    try {
      setLifecycleLoading(true);
      setMessage("");

      await startWorkflow(workflowId);

      setWorkflowStatus("active");
      setMessage("Workflow started successfully!");

      await refreshWorkflows();
    } catch (error) {
      console.error("Start workflow failed:", error);

      setMessage(error.message || "Unable to start workflow.");
    } finally {
      setLifecycleLoading(false);
    }
  };

  // Stop persistent workflow runtime
  const handleStopWorkflow = async () => {
    if (!workflowId) {
      setMessage("Please load a saved workflow first.");
      return;
    }

    try {
      setLifecycleLoading(true);
      setMessage("");

      await stopWorkflow(workflowId);

      setWorkflowStatus("paused");
      setMessage("Workflow stopped successfully.");

      await refreshWorkflows();
    } catch (error) {
      console.error("Stop workflow failed:", error);

      setMessage(error.message || "Unable to stop workflow.");
    } finally {
      setLifecycleLoading(false);
    }
  };

  // Execute workflow once in simulation mode
  const handleExecuteWorkflow = async () => {
    if (!workflowId) {
      setMessage("Please save your workflow before executing.");
      return;
    }

    try {
      setExecuting(true);
      setExecutionResult(null);
      setMessage("Validating workflow...");

      const validation = await validateWorkflowGraph({
        nodes,
        edges,
      });

      const errors = (validation.errors || []).map(
        (item) => item.message || String(item)
      );

      setValidationErrors(errors);
      setValidationSuccess(validation.isValid);

      if (!validation.isValid) {
        setMessage(
          `Execution stopped. Workflow validation failed: ${errors.length} issue(s) found.`
        );
        return;
      }

      setMessage("Executing workflow...");

      const API_URL =
        import.meta.env.VITE_SERVER_URL || "http://localhost:5000";

      const response = await authenticatedFetch(
        `${API_URL}/api/workflows/${encodeURIComponent(workflowId)}/execute`,
        { method: "POST" }
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        const executionErrors = (result.errors || []).map(
          (item) => item.message || String(item)
        );

        if (executionErrors.length > 0) {
          setValidationErrors(executionErrors);
          setValidationSuccess(false);
        }

        throw new Error(
          result.message || "Workflow execution failed."
        );
      }

      setExecutionResult(result.data);
      setMessage("Workflow executed successfully!");
    } catch (error) {
      console.error("Workflow execution failed:", error);

      setMessage(error.message || "Workflow execution failed.");
    } finally {
      setExecuting(false);
    }
  };

  // Connect workflow nodes
  const onConnect = useCallback(
    (params) => {
      setEdges((currentEdges) =>
        addEdge({ ...params, animated: false }, currentEdges)
      );
    },
    [setEdges]
  );

  // Allow drag over canvas
  const onDragOver = useCallback((event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);

  // Add dropped node to canvas
  const onDrop = useCallback(
    (event) => {
      event.preventDefault();

      const raw = event.dataTransfer.getData("application/nexusflow");

      if (!raw) return;

      try {
        const item = JSON.parse(raw);

        const position = screenToFlowPosition({
          x: event.clientX,
          y: event.clientY,
        });

        setNodes((currentNodes) =>
          currentNodes.concat({
            id: nextId(currentNodes),
            type: item.type,
            position,
            data: item,
          })
        );
      } catch {
        setMessage("Unable to add node.");
      }
    },
    [screenToFlowPosition, setNodes]
  );

  // Save workflow
  const saveWorkflow = async () => {
    if (!workflowName.trim()) {
      setMessage("Please enter a workflow name.");
      return;
    }

    setLoading(true);
    setMessage("");

    try {
      const workflowData = {
        name: workflowName.trim(),
        nodes,
        edges,
      };

      let savedWorkflow;

      if (workflowId) {
        savedWorkflow = await updateWorkflow(
          workflowId,
          workflowData
        );
      } else {
        savedWorkflow = await createWorkflow({
          ...workflowData,
          status: "draft",
        });

        const newId = savedWorkflow.id || savedWorkflow._id;

        setWorkflowId(newId);
        setWorkflowStatus("draft");
      }

      await refreshWorkflows();

      setMessage("Workflow saved to the database successfully!");
    } catch (error) {
      console.error("Workflow save failed:", error);

      setMessage(error.message || "Unable to save workflow.");
    } finally {
      setLoading(false);
    }
  };

  // Load saved workflow
  const loadWorkflow = async () => {
    try {
      setLoading(true);

      let id = selectedWorkflowId;

      if (!id) {
        const result = await getWorkflows();
        const workflows = result.workflows || [];

        const workflow = workflows.find(
          (item) => item.name === workflowName.trim()
        );

        if (!workflow) {
          setMessage("No workflow found with that name.");
          return;
        }

        id = workflow.id || workflow._id;
      }

      const fullWorkflow = await getWorkflowById(id);

      setWorkflowId(fullWorkflow.id || fullWorkflow._id);
      setWorkflowName(fullWorkflow.name);

      setNodes(
        (fullWorkflow.nodes || []).map(normalizeLoadedNode)
      );

      setEdges(fullWorkflow.edges || []);
      setSelectedNodeId(null);

      setSelectedWorkflowId(id);

      // Restore saved lifecycle status
      setWorkflowStatus(fullWorkflow.status || "draft");

      setMessage("Workflow loaded successfully!");
    } catch (error) {
      console.error("Load workflow failed:", error);

      setMessage(error.message || "Failed to load workflow.");
    } finally {
      setLoading(false);
    }
  };

  // Clear canvas
  const clearCanvas = () => {
    setNodes([]);
    setEdges([]);

    setWorkflowId(null);
    setSelectedWorkflowId("");
    setWorkflowStatus("draft");

    setExecutionResult(null);
    setValidationErrors([]);
    setValidationSuccess(false);

    setMessage("Canvas cleared. Save to create a new workflow.");
  };

  // Delete workflow
  const handleDeleteWorkflow = async () => {
    if (!selectedWorkflowId) {
      setMessage("Please select a workflow to delete.");
      return;
    }

    if (!window.confirm("Are you sure you want to delete this workflow?")) {
      return;
    }

    try {
      await deleteWorkflow(selectedWorkflowId);

      setSelectedWorkflowId("");
      setWorkflowId(null);

      setWorkflowName("");
      setNodes([]);
      setEdges([]);

      setWorkflowStatus("draft");
      setExecutionResult(null);

      setMessage("Workflow deleted successfully!");

      await refreshWorkflows();
    } catch (error) {
      console.error("Delete workflow failed:", error);

      setMessage(error.message || "Failed to delete workflow.");
    }
  };

  return (
    <div className="workflow-page">

      <div className="workflow-toolbar">

        <input
          type="text"
          value={workflowName}
          onChange={(event) => setWorkflowName(event.target.value)}
          placeholder="Enter workflow name"
        />

        <select
          value={selectedWorkflowId}
          onChange={(e) => setSelectedWorkflowId(e.target.value)}
        >
          <option value="">Select saved workflow</option>

          {savedWorkflows.map((workflow) => (
            <option
              key={workflow.id || workflow._id}
              value={workflow.id || workflow._id}
            >
              {workflow.name}
            </option>
          ))}
        </select>

        <button
          title="Save Workflow"
          onClick={saveWorkflow}
          disabled={loading || lifecycleLoading}
        >
          <Save size={17} /> Save
        </button>

        <button
          title="Delete Workflow"
          onClick={handleDeleteWorkflow}
          disabled={loading || lifecycleLoading}
        >
          <Trash2 size={17} /> Delete
        </button>

        <button
          title="Load Workflow"
          onClick={loadWorkflow}
          disabled={loading || lifecycleLoading}
        >
          <FolderOpen size={17} /> Load
        </button>

        <button
          title="Clear Canvas"
          onClick={clearCanvas}
          disabled={loading || lifecycleLoading}
        >
          <Eraser size={17} /> Clear
        </button>

        <button
          title="Validate Workflow"
          onClick={handleValidateWorkflow}
          disabled={loading || lifecycleLoading}
        >
          <ShieldCheck size={17} /> Validate
        </button>

        {/* Start persistent workflow */}
        <button
          title="Start Workflow"
          onClick={handleStartWorkflow}
          disabled={
            !workflowId ||
            loading ||
            lifecycleLoading ||
            workflowStatus === "active"
          }
        >
          <Play size={17} />
          {lifecycleLoading && workflowStatus !== "active"
            ? "Starting..."
            : "Start"}
        </button>

        {/* Stop persistent workflow */}
        <button
          title="Stop Workflow"
          onClick={handleStopWorkflow}
          disabled={
            !workflowId ||
            loading ||
            lifecycleLoading ||
            workflowStatus !== "active"
          }
        >
          <Square size={17} />
          {lifecycleLoading && workflowStatus === "active"
            ? "Stopping..."
            : "Stop"}
        </button>

        {/* Existing one-time execution */}
        <button
          title="Execute Workflow"
          onClick={handleExecuteWorkflow}
          disabled={loading || executing || lifecycleLoading}
        >
          <Play size={17} />
          {executing ? "Running..." : "Run"}
        </button>

      </div>

      {/* Workflow lifecycle status */}
      {workflowId && (
        <p className="workflow-message">
          Workflow Status: <strong>{workflowStatus.toUpperCase()}</strong>
        </p>
      )}

      {message && (
        <p className="workflow-message">{message}</p>
      )}

      {/* Validation errors */}
      {validationErrors.length > 0 && (
        <div className="validation-errors">
          <h3>Workflow Validation Failed</h3>

          <ul>
            {validationErrors.map((error, index) => (
              <li key={index}>{error}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Validation success */}
      {validationSuccess && (
        <div className="validation-success">
          <strong>✓ Workflow is valid!</strong>
          <p>Your workflow is ready for execution.</p>
        </div>
      )}

      {/* Execution results */}
      {executionResult && (
        <div className="workflow-execution-results">
          <h3>Execution Results</h3>

          <p>
            Status: <strong>{executionResult.status}</strong>
          </p>

          <p>
            Mode: {executionResult.mode}
          </p>

          <h4>Node Execution Log</h4>

          {executionResult.executionLog?.map((node, index) => (
            <div
              className="workflow-execution-node"
              key={`${node.nodeId}-${index}`}
            >
              <strong>{node.nodeName}</strong>

              <span>{node.status}</span>

              <pre>
                {JSON.stringify(node.output, null, 2)}
              </pre>
            </div>
          ))}
        </div>
      )}

      {/* Workflow editor layout */}
      <div className="workflow-layout">

        <Sidebar />

        <div className="workflow-canvas">
          <ReactFlow
            nodes={displayNodes}
            edges={displayEdges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, node) => setSelectedNodeId(node.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            onDrop={onDrop}
            onDragOver={onDragOver}
            deleteKeyCode={["Backspace", "Delete"]}
            fitView
          >
            <Background gap={20} />
            <Controls />
            <MiniMap pannable zoomable />
          </ReactFlow>
        </div>

        <ConfigPanel
          node={selectedNode}
          onChange={updateNodeConfig}
        />

      </div>
    </div>
  );
}

export default function WorkflowEditor() {
  return (
    <ReactFlowProvider>
      <WorkflowCanvas />
    </ReactFlowProvider>
  );
}
