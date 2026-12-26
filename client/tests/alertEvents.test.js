import test from "node:test";
import assert from "node:assert/strict";
import { getAlertEvents } from "../src/alerts/alertEvents.js";

const history = (alerts = [], executionLog = [], alertStatuses = {}) => ({
  id: "execution-1",
  workflowName: "Alert Test",
  mode: "live",
  status: "completed",
  executedAt: "2026-12-26T05:00:00.000Z",
  results: { alerts },
  executionLog,
  alertStatuses,
});

test("mock SMS keeps its original identifier and status", () => {
  const rows = getAlertEvents([history([
    { nodeType: "smsAlert", isMock: true, message: "High temperature" },
  ], [], { "alert-0": "acknowledged" })]);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "SMS Alert Simulated");
  assert.equal(rows[0].alertKey, "alert-0");
  assert.equal(rows[0].status, "acknowledged");
});

test("webhook and Telegram are correctly labeled and not duplicated", () => {
  const rows = getAlertEvents([history([
    { nodeId: "web", type: "webhook", delivered: true, statusCode: 200 },
    { nodeId: "tg", type: "telegram", delivered: true, message: "High" },
  ], [
    { nodeId: "web", nodeName: "Webhook", output: { delivered: true, statusCode: 200 } },
    { nodeId: "tg", nodeName: "Telegram Alert", output: { delivered: true } },
  ], { "log-0": "resolved" })]);

  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.title), [
    "Webhook Delivered", "Telegram Alert Delivered",
  ]);
  assert.equal(rows[0].status, "resolved");
  assert.equal(rows[0].alertKey, "alert-0");
});

test("canonical status wins over old duplicate after reopen", () => {
  const rows = getAlertEvents([history([
    { nodeId: "web", type: "webhook", delivered: true },
  ], [
    { nodeId: "web", nodeName: "Webhook", output: { delivered: true } },
  ], { "alert-0": "new", "log-0": "resolved" })]);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "new");
});

test("simulation SMS and legacy webhook log-only events remain visible", () => {
  const rows = getAlertEvents([history([], [
    { nodeId: "sms", nodeName: "SMS Alert", output: { simulated: true, triggered: true, message: "High" } },
    { nodeId: "web", nodeName: "Webhook", output: { delivered: true, statusCode: 200 } },
  ])]);

  assert.deepEqual(rows.map((row) => row.title), ["SMS Alert Simulated", "Webhook Delivered"]);
  assert.deepEqual(rows.map((row) => row.alertKey), ["log-0", "log-1"]);
});

test("skipped actions and false thresholds do not produce alerts", () => {
  const rows = getAlertEvents([history([], [
    { nodeName: "SMS Alert", output: { simulated: true, triggered: false } },
    { nodeName: "Webhook", output: { skipped: true, delivered: false } },
    { nodeName: "Threshold Condition", output: false },
  ])]);

  assert.equal(rows.length, 0);
});

test("threshold pass and real delivery failure remain distinct", () => {
  const rows = getAlertEvents([history([], [
    { nodeId: "condition", nodeName: "Threshold Condition", output: { thresholdPassed: true } },
    { nodeId: "web", nodeName: "Webhook", status: "failed", error: "Timeout" },
  ])]);

  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, "Threshold Condition Triggered");
  assert.equal(rows[1].severity, "Critical");
  assert.equal(rows[1].message, "Timeout");
});

test("non-SMS generic alerts are not incorrectly labeled SMS", () => {
  const rows = getAlertEvents([history([
    { nodeType: "action", config: { url: "https://example.test" }, isMock: true },
    { nodeType: "action", isMock: true },
  ])]);
  assert.deepEqual(rows.map((row) => row.title), ["Webhook Simulated", "Notification Simulated"]);
});

test("separate alert records from the same node are retained", () => {
  const rows = getAlertEvents([history([
    { nodeId: "web", type: "webhook", delivered: true },
    { nodeId: "web", type: "webhook", delivered: true },
  ], [
    { nodeId: "web", nodeName: "Webhook", output: { delivered: true } },
  ])]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.alertKey), ["alert-0", "alert-1"]);
});
