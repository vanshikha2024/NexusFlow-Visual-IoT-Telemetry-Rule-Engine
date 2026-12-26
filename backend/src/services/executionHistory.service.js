
import {
  executionHistoryRepository,
} from "../repositories/executionHistory.repository.js";

import { workflowService } from "./workflow.service.js";
import { ApiError } from "../utils/apiError.js";

export class ExecutionHistoryService {
  async getWorkflowHistory(workflowId, query = {}) {
    await workflowService.getWorkflowById(workflowId);

    const limit = Math.min(
      Math.max(Number(query.limit) || 20, 1),
      100
    );

    const skip = Math.max(Number(query.skip) || 0, 0);

    const [executions, count] = await Promise.all([
      executionHistoryRepository.findByWorkflowId(workflowId, {
        limit,
        skip,
      }),
      executionHistoryRepository.countByWorkflowId(workflowId),
    ]);

    return { executions, count };
  }

  async getExecutionById(id) {
    const execution = await executionHistoryRepository.findById(id);

    if (!execution) {
      throw new ApiError(404, "Execution history record not found.");
    }

    return execution;
  }

    async updateAlertStatus(executionId, alertKey, status) {
    const allowedStatuses = ['new', 'acknowledged', 'resolved'];

    if (!allowedStatuses.includes(status)) {
      throw ApiError.badRequest(
        'Invalid alert status. Use new, acknowledged, or resolved.'
      );
    }

    const keyMatch = /^(alert|log)-(\d+)$/.exec(alertKey || '');

    if (!keyMatch) {
      throw ApiError.badRequest('Invalid alert identifier.');
    }

    const execution =
      await executionHistoryRepository.findById(executionId);

    if (!execution) {
      throw ApiError.notFound('Execution history record not found.');
    }

    const index = Number(keyMatch[2]);

    if (keyMatch[1] === 'alert') {
      if (!(execution.results?.alerts || [])[index]) {
        throw ApiError.notFound('Alert event not found.');
      }
    } else if (!(execution.executionLog || [])[index]) {
      throw ApiError.notFound('Execution event not found.');
    }

    const updated =
      await executionHistoryRepository.updateAlertStatus(
        executionId,
        alertKey,
        status
      );

    if (!updated) {
      throw ApiError.notFound('Execution history record not found.');
    }

    return {
      executionId,
      alertKey,
      status,
      alertStatuses: updated.alertStatuses || {},
    };
  }

  async getRecentHistory(query = {}) {
    const limit = Math.min(
      Math.max(Number(query.limit) || 50, 1),
      100
    );

    const skip = Math.max(Number(query.skip) || 0, 0);

    const [executions, count] = await Promise.all([
      executionHistoryRepository.findRecent({
        limit,
        skip,
      }),
      executionHistoryRepository.countRecent(),
    ]);
    return { executions, count };
  }
}

export const executionHistoryService =
  new ExecutionHistoryService();

export default executionHistoryService;
