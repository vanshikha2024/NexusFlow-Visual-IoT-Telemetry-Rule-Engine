import { Router } from 'express';
import {
  createWorkflow,
  getWorkflowById,
  listWorkflows,
  updateWorkflow,
  deleteWorkflow,
  validateWorkflowGraph,
  validateSavedWorkflow,
  resolveWorkflowDependencies,
  resolveSavedWorkflowDependencies,
  listActiveRuntimeWorkflows,
  startRuntimeWorkflow,
  stopRuntimeWorkflow,
  replaceRuntimeWorkflow,
} from '../controllers/workflow.controller.js';
import {
  validateCreateWorkflow,
  validateUpdateWorkflow,
  validateWorkflowId,
} from '../validators/workflow.validator.js';

const router = Router();

// POST /api/workflows/validate - Validate an ad-hoc workflow graph payload
router.post('/validate', validateWorkflowGraph);

// POST /api/workflows/resolve - Resolve execution plan & dependencies for submitted graph
router.post('/resolve', resolveWorkflowDependencies);

// GET /api/workflows/runtime/active - List active runtime workflows in memory
router.get('/runtime/active', listActiveRuntimeWorkflows);

// POST /api/workflows - Create a new workflow graph
router.post('/', validateCreateWorkflow, createWorkflow);

// GET /api/workflows - List workflows with optional filtering
router.get('/', listWorkflows);

// GET /api/workflows/:id/validate - Validate a saved workflow graph from DB
router.get('/:id/validate', validateWorkflowId, validateSavedWorkflow);

// GET /api/workflows/:id/resolve - Resolve execution plan & dependencies for saved workflow
router.get('/:id/resolve', validateWorkflowId, resolveSavedWorkflowDependencies);

// POST /api/workflows/:id/start - Start active RxJS runtime pipeline for saved workflow
router.post('/:id/start', validateWorkflowId, startRuntimeWorkflow);

// POST /api/workflows/:id/stop - Stop active RxJS runtime pipeline
router.post('/:id/stop', validateWorkflowId, stopRuntimeWorkflow);

// POST /api/workflows/:id/replace - Atomically replace active RxJS runtime pipeline
router.post('/:id/replace', validateWorkflowId, replaceRuntimeWorkflow);

// GET /api/workflows/:id - Retrieve workflow by ID
router.get('/:id', validateWorkflowId, getWorkflowById);

// PUT /api/workflows/:id - Update existing workflow graph
router.put('/:id', validateWorkflowId, validateUpdateWorkflow, updateWorkflow);

// DELETE /api/workflows/:id - Delete workflow by ID
router.delete('/:id', validateWorkflowId, deleteWorkflow);

export default router;
