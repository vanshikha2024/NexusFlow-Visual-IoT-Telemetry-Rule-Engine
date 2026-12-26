
import { Router } from "express";
import {
  getRecentHistory,
  getExecutionById,
  getWorkflowHistory,
  updateAlertStatus,
} from "../controllers/executionHistory.controller.js";

const router = Router();

// Get recent executions
router.get("/", getRecentHistory);

// Get history for a specific workflow
router.get("/workflow/:workflowId", getWorkflowHistory);

// Get one execution by ID
router.get("/:id", getExecutionById);

// Update alert status
router.patch("/:id/alerts/:alertKey/status", updateAlertStatus);

export default router;

