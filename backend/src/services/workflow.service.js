import { workflowRepository } from '../repositories/workflow.repository.js';
import { ruleExecutionService } from './ruleExecution.service.js';
import { getWebSocketGateway } from '../websocket/index.js';
import { ApiError } from '../utils/apiError.js';
import { logger } from '../utils/logger.js';
import { validateGraph, resolveGraphDependencies } from '../graph/index.js';

export class WorkflowService {
  /**
   * @param {import('../repositories/workflow.repository.js').WorkflowRepository} [repo]
   * @param {import('./ruleExecution.service.js').RuleExecutionService} [runtimeService]
   */
  constructor(repo = workflowRepository, runtimeService = ruleExecutionService) {
    this.repo = repo;
    this.runtimeService = runtimeService;
  }

  /**
   * Creates a new visual workflow graph.
   *
   * @param {Object} data
   * @returns {Promise<Object>} Created workflow
   */
  async createWorkflow(data) {
    const result = await this.repo.createWorkflow(data);
    logger.info(
      `Created workflow "${result.name}" (ID: ${result.id}, nodes: ${result.nodes?.length || 0}, edges: ${result.edges?.length || 0})`
    );
    this.runtimeService?.syncWorkflowLifecycle?.(result, 'upsert');
    return result;
  }

  /**
   * Retrieves a workflow by its unique ID.
   *
   * @param {string} id
   * @throws {ApiError} 404 if workflow does not exist
   * @returns {Promise<Object>} Workflow document
   */
  async getWorkflowById(id) {
    const workflow = await this.repo.findWorkflowById(id);
    if (!workflow) {
      throw new ApiError(404, `Workflow not found with ID "${id}".`);
    }
    return workflow;
  }

  /**
   * Lists workflows with optional filtering and pagination.
   *
   * @param {Object} [query={}]
   * @returns {Promise<{ workflows: Array<Object>, count: number }>}
   */
  async listWorkflows(query = {}) {
    const filter = {};
    if (query.status) {
      filter.status = query.status.toLowerCase();
    }

    const workflows = await this.repo.findWorkflows(filter, {
      limit: query.limit,
      skip: query.skip,
    });

    return {
      workflows,
      count: workflows.length,
    };
  }

  /**
   * Updates an existing workflow by its ID.
   *
   * @param {string} id
   * @param {Object} updateData
   * @throws {ApiError} 404 if workflow does not exist
   * @returns {Promise<Object>} Updated workflow document
   */
  async updateWorkflow(id, updateData) {
    // Verify existence first
    const existing = await this.repo.findWorkflowById(id);
    if (!existing) {
      throw new ApiError(404, `Cannot update non-existent workflow with ID "${id}".`);
    }

    const updated = await this.repo.updateWorkflowById(id, updateData);
    logger.info(
      `Updated workflow "${updated.name}" (ID: ${updated.id}, v${updated.version}, nodes: ${updated.nodes?.length || 0})`
    );
    this.runtimeService?.syncWorkflowLifecycle?.(updated, 'upsert', id);
    return updated;
  }

  /**
   * Deletes a workflow by its ID.
   *
   * @param {string} id
   * @throws {ApiError} 404 if workflow does not exist
   * @returns {Promise<{ id: string, deleted: boolean }>}
   */
  async deleteWorkflow(id) {
    const existing = await this.repo.findWorkflowById(id);
    if (!existing) {
      throw new ApiError(404, `Cannot delete non-existent workflow with ID "${id}".`);
    }

    const success = await this.repo.deleteWorkflowById(id);
    this.runtimeService?.syncWorkflowLifecycle?.(null, 'delete', id);
    getWebSocketGateway()?.pruneWorkflowSubscriptions?.(id);
    logger.info(`Deleted workflow ID: ${id}`);
    return { id, deleted: success };
  }

  /**
   * Validates a workflow graph using the modular GraphValidator.
   *
   * @param {string|Object} graphData
   * @param {Object} [options]
   * @returns {Object} Validation result
   */
  validateWorkflowGraph(graphData, options) {
    return validateGraph(graphData, options);
  }

  /**
   * Resolves graph dependencies, execution stages, and handler mappings.
   *
   * @param {string|Object} graphData
   * @param {Object} [options]
   * @returns {Object} Dependency resolution result
   */
  resolveWorkflowDependencies(graphData, options) {
    return resolveGraphDependencies(graphData, options);
  }
}

export const workflowService = new WorkflowService();
export default workflowService;
