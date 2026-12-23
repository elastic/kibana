/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under the
 * Elastic License 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Managed workflow id, installed globally by the alertzero plugin at start via installStatic /
 * ALERTZERO_WATCH_WORKFLOW_IDS. The eval asserts this exact document is present — it does not create or
 * carry its own copy, so eval and production cannot drift.
 */
export { ALERTZERO_RULE_CREATION_WORKFLOW_ID as RULE_CREATION_WORKFLOW_ID } from '@kbn/workflows/managed';

/**
 * Public workflows_management API version (`Elastic-Api-Version` header). Inlined: the source of
 * truth (API_VERSION in workflows_management route constants) lives in the plugin, not a package.
 */
export const WORKFLOWS_API_VERSION = '2023-10-31';

/** Step ids from the managed workflow yaml (@kbn/workflows managed/definitions/alertzero/rule_coverage/coverage_rule_creation.yaml). */
export const DRAFT_STEP_ID = 'draft_creation';
export const PROPOSE_STEP_ID = 'propose_creation';

export const SCORING_INVESTIGATION_ID = '00000000-0000-4000-8000-000000000000';

/**
 * Agent Builder tool the workflow's `ai.agent` step is instructed to call. Consumed by the
 * Tool Routing evaluator (src/evaluators/tool_routing.ts) via tool-span counting on the
 * execution's trace.
 */
export const RULE_CREATION_TOOL_ID = 'security.create_detection_rule';

/** Agent Builder tool the detection-rule-edit skill directs the agent to call after drafting. */
export const RULE_PREVIEW_TOOL_ID = 'security.run_rule_preview';

/** Skill the workflow's `ai.agent` step is instructed to route through. */
export const RULE_CREATION_SKILL_ID = 'detection-rule-edit';

/** Data steps of the managed workflow the suite reads. */
export const DRAFT_READY_STEP_ID = 'draft_ready';
export const PREVIEW_STEP_ID = 'preview_creation';

/** Agent Builder stores the draft's conversation here. Each round records its model calls. */
export const CONVERSATIONS_INDEX = '.chat-conversations';

/**
 * How the workflow drafts the rule (`drafting_mode` input), from `RULE_DRAFTING_MODE`. `agent` is
 * today's agent loop; `fixed` is the planned pipeline. The workflow has no such input yet and
 * rejects unknown inputs, so leave it unset until it does.
 */
export const DRAFTING_MODES = ['agent', 'fixed'] as const;
export type DraftingMode = (typeof DRAFTING_MODES)[number];

/** Settings route that pins an inference feature to an endpoint. Not exported from a package. */
export const INFERENCE_SETTINGS_PATH = '/internal/search_inference_endpoints/settings';
export const SEARCH_INFERENCE_ENDPOINTS_API_VERSION = '1';
