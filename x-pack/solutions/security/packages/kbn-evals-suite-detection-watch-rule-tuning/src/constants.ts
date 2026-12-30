/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Shared constants for the rule-tuning managed workflow eval suite.
 *
 * Rule tuning runs as a fan-out worker plus a per-rule review child.
 *
 * Inlined (rather than imported from `@kbn/workflows/managed`) to keep this
 * functional-tests package free of a runtime dependency on the security
 * solution plugin. They mirror:
 *   - ALERTZERO_RULE_TUNING_(WORKER|REVIEW)_WORKFLOW_ID (@kbn/workflows/managed)
 *   - WORKFLOWS_API_VERSION (workflows_management route constants)
 */

/**
 * Managed sweep workflow installed globally by the security solution plugin.
 * Harvests FP-alert clusters per rule and fans out one review child per rule.
 */
export const RULE_TUNING_WORKER_WORKFLOW_ID = 'system-security-rule-tuning-worker';

/**
 * Per-rule child workflow: fetch rule → diagnose (ai.agent) → backtest
 * previews → waitForApproval gate → apply/tag. The diagnose step's
 * structured_output is what this suite grades.
 */
export const RULE_TUNING_REVIEW_WORKFLOW_ID = 'system-security-rule-tuning-review';

/** Public workflows_management API version (`Elastic-Api-Version` header). */
export const WORKFLOWS_API_VERSION = '2023-10-31';

/**
 * The six branches the review workflow's `diagnose_rule` step can emit, in the
 * preference order its prompt declares (tuning_review.yaml, root `oneOf`
 * extended with `threshold` and `schedule`).
 *
 * `suppression` — the previous flat-enum value — is NOT emittable: there is no
 * suppression branch, so a volume-only fix has to be recommended through
 * `manual`. `threshold` and `schedule` carry extra required payload fields
 * (see RuleTuningProposal and the evaluators).
 */
export const CHANGE_TYPES = [
  'exception',
  'query',
  'risk_score',
  'threshold',
  'schedule',
  'manual',
] as const;

export type ChangeType = (typeof CHANGE_TYPES)[number];

/** Rule types whose query the review can preview and patch (`can_preview_query_change`). */
export const QUERY_TUNABLE_RULE_TYPES = [
  'query',
  'eql',
  'esql',
  'new_terms',
  'threat_match',
  'threshold',
] as const;

/** Values the `risk_score` branch's `proposed_severity` accepts. */
export const PROPOSED_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;

/** Values the shared `confidence` field accepts on every branch. */
export const CONFIDENCE_LEVELS = ['low', 'medium', 'high'] as const;

/**
 * `exception` branch operators mapped to the payload field each one requires
 * (see the `exception_entries` item union in tuning_review.yaml). Operators
 * outside this map are not part of the workflow's schema.
 */
export const EXCEPTION_OPERATOR_PAYLOAD = {
  is: 'value',
  is_not: 'value',
  matches: 'value',
  does_not_match: 'value',
  is_one_of: 'values',
  is_not_one_of: 'values',
  exists: null,
  does_not_exist: null,
} as const;

/**
 * Fixtures whose golden label is still contested. Exception-first
 * is the intended contract, so the volume, new_terms and single-entity families were relabelled
 * `exception` and are no longer disputed. What remains is the low-value family (labeled
 * `risk_score`): its alerts share no entity beyond a process name, and exception still
 * outranks `risk_score` in the prompt's preference order (tuning_review.yaml:538), so
 * these labels await the same sign-off. This list predates the current alert data.
 * `ChangeTypeAccuracyUncontested` leaves these and the defensible-answer fixtures below out; the coverage-characterization test asserts this list stays well-formed.
 */
export const CONTESTED_FIXTURE_IDS = [
  'fp-low-value-risk',
  'fp-low-value-scripting',
  'fp-low-value-admin-tools',
  'fp-low-value-devtools',
  'fp-low-value-remote-support',
  'fp-low-value-archive',
] as const;

/**
 * Fixtures where `exception` is a defensible fix alongside the golden label, chosen by the shape of
 * their evidence. On the threshold, low-value and unfixable fixtures the alerts come from few hosts
 * that an `is_one_of` exception covers, and the prompt's exception-first order
 * (tuning_review.yaml:538) ranks it above threshold, risk_score and manual. On
 * `fp-overbroad-any-user` every alert comes from a `svc_*` account, so an exception on
 * `user.name matches svc_*` does what the expected query change does. The list may not be
 * exhaustive.
 *
 * `ChangeTypeAccuracyDefensible` scores `exception` as correct here; `ChangeTypeAccuracy` keeps the
 * strict label. The former is diagnostic only, never a gate or a headline number: it credits
 * `exception` on every `manual` fixture, where declining to automate is the intended answer, so it
 * hides a miss on the manual path. Its scores are not comparable with earlier runs.
 */
export const DEFENSIBLE_EXCEPTION_FIXTURE_IDS = [
  'fp-threshold-auditflood',
  'fp-threshold-bruteforce-burst',
  'fp-low-value-risk',
  'fp-low-value-scripting',
  'fp-low-value-admin-tools',
  'fp-low-value-devtools',
  'fp-low-value-remote-support',
  'fp-low-value-archive',
  'fp-unfixable-noise',
  'fp-unfixable-telemetry',
  'fp-unfixable-agentmesh',
  'fp-unfixable-buildfarm',
  'fp-unfixable-imaging',
  'fp-unfixable-mailflow',
  'fp-overbroad-any-user',
] as const;

/**
 * What `ChangeTypeAccuracyUncontested` leaves out: a disputed label or a second defensible answer.
 * That is `fp-overbroad-any-user` and every `risk_score`, `manual` and `threshold` fixture, so the
 * score does not measure those three paths. It is diagnostic, never a gate, and not comparable with
 * earlier runs.
 */
export const UNCONTESTED_EXCLUDED_FIXTURE_IDS: readonly string[] = [
  ...new Set<string>([...CONTESTED_FIXTURE_IDS, ...DEFENSIBLE_EXCEPTION_FIXTURE_IDS]),
];

/** Tag prefix the workflow writes to harvested alerts. Isolated to the eval namespace. */
export const EVAL_TAG_PREFIX = 'eval-rule-tuning';

/**
 * Tags the review workflow's `security.setAlertTags` steps write onto the harvested alerts,
 * mirroring `consts.*_tag` in `tuning_review.yaml`. The approval spec asserts on these
 * tags as the observable side effect of each gate arm: `dismissed` only on a rejection,
 * `applied` only once `record_proposal_action_decision.output.applied` is true (i.e. the rule was really
 * patched). Keep in sync with the yaml — `approval_gate_contract.test.ts` fails if they drift.
 */
export const REVIEWED_TAG = 'detection-watch:tuning-reviewed';
export const DISMISSED_TAG = 'detection-watch:tuning-dismissed';
export const APPLIED_TAG = 'detection-watch:tuning-applied';
export const ACKNOWLEDGED_TAG = 'detection-watch:tuning-acknowledged';

/**
 * Step ids from the managed review workflow yaml
 * (`kbn-workflows/managed/definitions/alertzero/rule_tuning/tuning_review.yaml`). The
 * `diagnose_rule` step is the `ai.agent` step this suite grades, and it is the
 * step whose persisted `conversation_id` the trace evaluators use as their
 * second join key.
 */
export const DIAGNOSE_STEP_ID = 'diagnose_rule';

/**
 * Review step that opens (or reuses) the investigation, and the output field holding its
 * conversation id. The harness joins a parked review to its proposals through them;
 * `approval_gate_contract.test.ts` fails if either drifts from the yaml.
 */
export const REVIEW_INVESTIGATION_STEP_ID = 'find_or_create_investigation';
export const REVIEW_INVESTIGATION_CONVERSATION_KEY = 'investigationConversationId';

/**
 * Agent Builder tool the review's `diagnose_rule` step is instructed to call to
 * retrieve the harvested false positives. Consumed by the Tool Routing evaluator
 * (src/evaluators/tool_routing.ts) via tool-span counting on the run's trace.
 *
 * Note the tuning review drives the agent through the `investigate-rule` skill
 * (ALERTS_BY_IDS_MAX is why the workflow caps alert_ids at 100), NOT the
 * `security.create_detection_rule` tool the rule-creation suite's evaluator
 * counts — that line must not be copied over.
 */
export const RULE_TUNING_INVESTIGATE_TOOL_ID = 'investigate-rule.get_alerts_by_ids';

/**
 * Agent Builder skill that owns `RULE_TUNING_INVESTIGATE_TOOL_ID`.
 *
 * The suite reads the stack's own `/api/agent_builder/skills` catalog
 * (src/agent_builder_catalog.ts) before scoring Tool Routing. The tuning Scout
 * config set enables the skill (see INVESTIGATE_RULE_SKILL_EXPECTED_IN_EVAL_STACK),
 * so a catalog without it fails the run instead of scoring routing 0.000.
 */
export const RULE_TUNING_INVESTIGATE_SKILL_ID = 'investigate-rule';

/**
 * Whether the eval stack under test is *supposed* to carry the investigate-rule
 * skill.
 *
 * `true` since the Scout config set for this suite now enables
 * `investigateRuleSkill` (classic.stateful.config.ts in
 * kbn-scout's evals_detection_watch_rule_tuning set): the suite fails loudly
 * when the catalog does not carry the skill (src/agent_builder_catalog.ts)
 * instead of silently reporting UNMEASURED.
 */
export const INVESTIGATE_RULE_SKILL_EXPECTED_IN_EVAL_STACK = true;

/**
 * Alerts index the suite seeds into and the worker's harvest step reads.
 *
 * A single hidden index behind this alias, created by the alerting framework
 * when the security solution bootstraps its rule-data namespace. Seeding into
 * the name before that happens makes ES auto-create a plain, dynamically-mapped
 * index instead — see src/alerts_index.ts.
 */
export const ALERTS_INDEX = '.alerts-security.alerts-default';

/**
 * Field whose presence proves the alerts index carries the unified-alerts
 * mapping rather than a dynamic one. An ES|QL query naming an unmapped column
 * fails with `verification_exception: Unknown column [kibana.alert.workflow_tags]`,
 * which is how the seed/security-solution race surfaces in the harvest step.
 */
export const ALERTS_WORKFLOW_TAGS_FIELD = 'kibana.alert.workflow_tags';

/** `POST` this to have the security solution install/refresh the alerts index. */
export const DETECTION_ENGINE_INDEX_API_PATH = '/api/detection_engine/index';

/**
 * Step id of the worker's `workflow.output` step
 * (`kbn-workflows/managed/definitions/alertzero/rule_tuning/tuning_sweep.yaml`). Its
 * step execution carries the emitted `harvest_failed` / `reviews_requested`
 * counters — the only place a *failed* harvest is distinguishable from a sweep
 * that found nothing to tune.
 */
export const WORKER_OUTPUT_STEP_ID = 'emit_result';

/** Emitted instead of `emit_result` when a source read failed; ends the sweep as `failed`. */
export const WORKER_FAILED_OUTPUT_STEP_ID = 'emit_failed_result';

/** The bound per-space worker's async dispatch step (detection_rule_tuning.yaml). */
export const WORKER_DISPATCH_STEP_ID = 'run_rule_tuning';

/** Advanced setting that decides which connector the workflows' agents resolve. */
export const GEN_AI_DEFAULT_CONNECTOR_SETTING = 'genAiSettings:defaultAIConnector';

/** Model Management API the per-feature inference picks are written through (internal, versioned). */
export const INFERENCE_SETTINGS_ROUTE = '/internal/search_inference_endpoints/settings';

export const INFERENCE_SETTINGS_HEADERS = {
  'elastic-api-version': '1',
  'x-elastic-internal-origin': 'Kibana',
} as const;

/**
 * Inference features the rule-tuning workflow tree resolves a model through besides the
 * space-default connector. Inlined (like the rest of this file) from:
 *   - ALERTZERO_(EFFICIENT|BALANCED|FRONTIER)_INFERENCE_FEATURE_ID (@kbn/alertzero-common). Every
 *     alertzero tier registers `ignoreGlobalDefault: true`, so `genAiSettings:defaultAIConnector`
 *     never reaches them. The review's `diagnose_rule` resolves `connector-id-by-feature:
 *     alertzero_balanced`, whose first recommended endpoint is claude-5-sonnet.
 *   - AGENT_BUILDER_(FAST_)INFERENCE_FEATURE_ID (@kbn/agent-builder-common). The agent run's own
 *     low-effort calls (conversation title generation) go through `agent_builder_fast`, whose
 *     first recommended endpoint is gemini-flash-lite.
 */
export const PINNED_INFERENCE_FEATURE_IDS = [
  'alertzero_efficient',
  'alertzero_balanced',
  'alertzero_frontier',
  'agent_builder',
  'agent_builder_fast',
] as const;
