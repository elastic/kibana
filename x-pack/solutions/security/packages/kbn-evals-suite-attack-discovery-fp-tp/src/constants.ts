/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Shared constants for the Attack Discovery FP/TP analysis eval suite.
 *
 * Route paths, ids, and API versions are inlined rather than imported from the owning
 * plugins, so this functional-tests package takes no runtime dependency on them. They
 * mirror:
 *   - the managed FP/TP analysis workflow id (@kbn/workflows/managed, #19282)
 *   - ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID (@kbn/alertzero-common)
 *   - the workflows_management and agent_builder public API versions
 *   - APIRoutes.GET/PUT_INFERENCE_SETTINGS (search_inference_endpoints common)
 */

export const FP_TP_MANAGED_WORKFLOW_ID = 'system-security-attack-discovery-fp-tp-analysis';

/** Public workflows_management and agent_builder API version. */
export const PUBLIC_API_VERSION = '2023-10-31';

export const INFERENCE_SETTINGS_ROUTE = '/internal/search_inference_endpoints/settings';

export const INFERENCE_SETTINGS_API_VERSION = '1';

/**
 * Inference feature the analysis's `ai.agent` step resolves its connector from.
 * Keep in sync with ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID in @kbn/alertzero-common.
 */
export const FP_TP_INFERENCE_FEATURE_ID = 'alertzero_frontier';

export const FP_TP_VERDICTS = ['true_positive', 'false_positive', 'inconclusive'] as const;

export type FpTpVerdict = (typeof FP_TP_VERDICTS)[number];

/** Every outcome a run can have. `failed` is an execution state, never a verdict. */
export const FP_TP_OUTCOMES = [...FP_TP_VERDICTS, 'failed'] as const;

export type FpTpOutcome = (typeof FP_TP_OUTCOMES)[number];

export const SUMMARY_MARKDOWN_MAX_LENGTH = 8000;

export const RATIONALE_MARKDOWN_MAX_LENGTH = 50000;

/**
 * Agent Builder tools that reach the agent regardless of the tools it declares: the generic
 * attachment tools, which a workflow's `tools: []` override does not remove, and `write_todos`,
 * a planning scratchpad that older runtimes attached and that still shows up in their traces.
 * They read no evidence and are not domain tool calls, so the zero-tool guardrail ignores them.
 * Inlined, like the ids above, to mirror `attachmentTools` in @kbn/agent-builder-common without
 * depending on it; a new attachment tool must be added here too.
 */
export const HARNESS_TOOL_IDS: readonly string[] = [
  'write_todos',
  'attachments.read',
  'attachments.update',
  'attachments.add',
  'attachments.list',
  'attachments.diff',
];
