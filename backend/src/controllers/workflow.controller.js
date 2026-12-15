import { workflowService } from '../services/workflow.service.js';
import { workflowExecutionService } from '../services/workflowExecution.service.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { validateGraph } from "../graph/index.js";
import { defaultResolver } from "../graph/dependencyResolver.js";
import { ruleExecutionService } from '../services/ruleExecution.service.js';

/**
 * Create a new visual workflow graph.
 * POST /api/workflows
 */
export const createWorkflow = asyncHandler(async (req, res) => {
  const result = await workflowService.createWorkflow(req.body);
  return ApiResponse.success(
    res,
    result,
    'Workflow created successfully',
    201
  );
});

/**
 * Retrieve a workflow by its unique ID.
 * GET /api/workflows/:id
 */
export const getWorkflowById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const workflow = await workflowService.getWorkflowById(id);
  return ApiResponse.success(
    res,
    workflow,
    `Workflow "${workflow.name}" retrieved successfully`
  );
});

/**
 * List all visual workflows with optional status filtering.
 * GET /api/workflows
 */
export const listWorkflows = asyncHandler(async (req, res) => {
  const { status, limit, skip } = req.query;
  const result = await workflowService.listWorkflows({ status, limit, skip });
  return ApiResponse.success(
    res,
    result,
    `Retrieved ${result.count} workflows`
  );
});

/**
 * Update an existing workflow graph by ID.
 * PUT /api/workflows/:id
 */
export const updateWorkflow = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const updated = await workflowService.updateWorkflow(id, req.body);
  return ApiResponse.success(
    res,
    updated,
    `Workflow "${updated.name}" updated successfully (version ${updated.version})`
  );
});

/**
 * Delete a workflow by ID.
 * DELETE /api/workflows/:id
 */
export const deleteWorkflow = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await workflowService.deleteWorkflow(id);
  return ApiResponse.success(
    res,
    result,
    `Workflow "${id}" deleted successfully`
  );
});

/**
 * Execute a saved workflow.
 * POST /api/workflows/:id/execute
 */
export const executeWorkflow = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const workflow = await workflowService.getWorkflowById(id);

  const result = await workflowExecutionService.executeWorkflow(workflow);

  return ApiResponse.success(
    res,
    result,
    "Workflow execution completed successfully"
  );
});

export const validateWorkflowGraph = asyncHandler(async (req, res) => {
  const { nodes = [], edges = [] } = req.body;

  const validation = validateGraph({ nodes, edges });

  return ApiResponse.success(
    res,
    {
      isValid: validation.isValid,
      errors: validation.errors,
      warnings: validation.warnings,
      summary: validation.summary,
    },
    validation.isValid
      ? "Workflow validation successful"
      : "Workflow validation failed"
  );
});



/**
 * Resolve workflow dependencies and return an execution plan.
 * POST /api/workflows/resolve
 */
export const resolveWorkflowGraph = asyncHandler(async (req, res) => {
  const { nodes = [], edges = [] } = req.body;

  const resolution = defaultResolver.resolve(
    { nodes, edges },
    { validateFirst: false, strategy: "WARN" }
  );

  return ApiResponse.success(
    res,
    resolution,
    resolution.success
      ? "Workflow dependency resolution successful"
      : "Workflow dependency resolution failed"
  );
});

/**
 * GET /api/workflows/runtime/active
 * List active runtime workflows.
 */
export const listActiveRuntimeWorkflows = asyncHandler(async (req, res) => {
  const workflows = ruleExecutionService.listActiveWorkflows();
  const stats = ruleExecutionService.getStats();

  return ApiResponse.success(
    res,
    { workflows, stats },
    `Retrieved ${workflows.length} active runtime workflows`
  );
});

/**
 * POST /api/workflows/:id/start
 * Start a runtime pipeline.
 */

export const startRuntimeWorkflow = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const workflow = await workflowService.getWorkflowById(id);

  const result = await ruleExecutionService.startWorkflow(workflow, {
    workflowId: id,
    ifNotActive: req.query.ifNotActive === 'true',
  });

  if (!result.success) {
    return res.status(400).json({
      success: false,
      statusCode: 400,
      message: `Failed to start runtime pipeline for workflow "${workflow.name}".`,
      errors: result.errors,
    });
  }

  try {
    await workflowService.updateWorkflowStatus(id, 'active');
  } catch (error) {
    // Prevent an active runtime from remaining when persistence fails.
    ruleExecutionService.stopWorkflow(id);
    throw error;
  }

  return ApiResponse.success(
    res,
    {
      ...result,
      activeWorkflow: ruleExecutionService.getActiveWorkflow(id),
    },
    `Runtime pipeline started for workflow "${workflow.name}"`,
    200
  );
});

/**
 * POST /api/workflows/:id/stop
 * Stop an active runtime pipeline.
 */

export const stopRuntimeWorkflow = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const workflow = await workflowService.getWorkflowById(id);

  const result = ruleExecutionService.stopWorkflow(id);

  await workflowService.updateWorkflowStatus(id, 'paused');

  return ApiResponse.success(
    res,
    result,
    result.stopped
      ? `Runtime pipeline stopped for workflow "${workflow.name}"`
      : `Workflow "${workflow.name}" was not active in runtime; status set to paused`
  );
});


/**
 * POST /api/workflows/:id/replace
 * Replace an active runtime pipeline.
 */
export const replaceRuntimeWorkflow = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const hasCustomGraph =
    req.body &&
    typeof req.body === 'object' &&
    Array.isArray(req.body.nodes);

  const workflowToCompile = hasCustomGraph
    ? { ...req.body, id }
    : await workflowService.getWorkflowById(id);

  const result = await ruleExecutionService.replaceWorkflow(
    workflowToCompile,
    { workflowId: id }
  );

  if (!result.success) {
    return res.status(400).json({
      success: false,
      statusCode: 400,
      message: `Failed to replace runtime pipeline for workflow "${id}".`,
      errors: result.errors,
    });
  }

  return ApiResponse.success(
    res,
    {
      ...result,
      activeWorkflow: ruleExecutionService.getActiveWorkflow(id),
    },
    `Runtime pipeline replaced for workflow "${id}"`,
    200
  );
});
