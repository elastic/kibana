/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Feature ID for the workflows management feature
 */
export const WORKFLOWS_MANAGEMENT_FEATURE_ID = 'workflowsManagement';

export const WORKFLOW_RUN_NAME_MAX_LENGTH = 1024;

/**
 * Longer substring patterns can be too complex for the `wildcard` field to determinize.
 */
export const WORKFLOW_RUN_NAME_FILTER_MAX_LENGTH = 128;

/**
 * UI Setting ID for enabling / disabling the workflows management UI
 */
export const WORKFLOWS_UI_SETTING_ID = 'workflows:ui:enabled';
export const WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID = 'workflows:experimentalFeatures';
export const WORKFLOWS_UI_EXECUTION_GRAPH_SETTING_ID = 'workflows:ui:executionGraph:enabled';
export const WORKFLOWS_UI_SHOW_EXECUTOR_SETTING_ID = 'workflows:ui:showExecutor:enabled';
export const WORKFLOWS_UI_SHOW_MANAGED_WORKFLOWS_SETTING_ID = 'workflows:ui:showManagedWorkflows';

/**
 * Experiment: folds the visual builder's graph into cards by tag when zoomed out, using the
 * browser's on-device model to tag steps. Needs the experimental features setting too.
 */
export const WORKFLOWS_UI_SEMANTIC_ZOOM_SETTING_ID = 'workflows:ui:semanticZoom:enabled';

/**
 * Global kill switch for workflow forms. Every form request reads it, so turning it off takes
 * every form offline without a restart. Registered only with `workflowsManagement.forms.enabled`.
 */
export const WORKFLOWS_FORMS_ENABLED_SETTING_ID = 'workflows:forms:enabled';

/**
 * Feature flag ID for enabling / disabling the workflow execution stats bar UI
 */
export const WORKFLOW_EXECUTION_STATS_BAR_SETTING_ID = 'workflows:executionStatsBar:enabled';

/**
 * Global Advanced Setting gating the Workflow Template Library tech preview.
 *
 * Registered as a global uiSetting (not per-space) so the same toggle is
 * readable from both the server runtime (cache refresh + route handlers) and
 * any browser plugin that consumes `@kbn/workflows-library` without taking a
 * runtime dep on `workflows_management`.
 */
export const WORKFLOWS_LIBRARY_ENABLED_SETTING_ID = 'workflowsManagement:library:enabled';

/**
 * How a workflow was created from a Workflow Template library template:
 * `catalog` (installed from a catalog template), `import` (installed from a
 * template file) or `remix` (Remix with AI, saved from the editor).
 */
export const WORKFLOW_TEMPLATE_ORIGINS = ['catalog', 'import', 'remix'] as const;

/** Template slug stored when the source template is not in the library catalog. */
export const CUSTOM_WORKFLOW_TEMPLATE_SLUG = 'custom';

/** Template slug stored when no catalog was available to check the source template against. */
export const UNRESOLVED_WORKFLOW_TEMPLATE_SLUG = 'unresolved';

/**
 * Global Advanced Setting gating the global Workflow Executions view
 * (`/app/workflows/executions`) and the execution flyout on workflow detail.
 * Enabled by default; operators can turn it off in kibana.yml.
 *
 * Registered as a global uiSetting (not per-space) so the same toggle is
 * readable from any browser plugin that consumes the workflows UI without
 * taking a runtime dep on `workflows_management`.
 */
export const WORKFLOWS_GLOBAL_EXECUTIONS_VIEW_ENABLED_SETTING_ID =
  'workflowsManagement:globalExecutionsView:enabled';

/**
 * Gates the failed-step error panel "Diagnose with AI Agent" handoff.
 * Package assembly and CTA wiring ship regardless; default off until rollout.
 */
export const WORKFLOWS_ERROR_PANEL_AI_DIAGNOSE_SETTING_ID =
  'workflows:executionFlyout:aiDiagnose:enabled';

/**
 * Max length for YAML `connector-id` (triggers, steps, HITL channels) and reported
 * connector ids. Covers Actions saved-object ids, user-friendly aliases, and HITL
 * connector names.
 */
export const CONNECTOR_ID_MAX_LENGTH = 512;

/**
 * Explicit trigger binding for every connector instance of the same connector event type.
 * Must be quoted in YAML (`"*"`); unquoted `*` is YAML alias syntax.
 */
export const ALL_CONNECTOR_IDS = '*';

/**
 * Upper bound on a KQL condition (step `if` and trigger `on.condition`).
 * The parser recurses, so nesting depth has to stay well inside the stack limit.
 * A longer expression can be hoisted into a `data.set` step and compared as a short flag.
 */
export const IF_CONDITION_MAX_LENGTH = 2000;

/** Upper bounds on a `section` step's display `title` and free-text `description`. */
export const SECTION_TITLE_MAX_LENGTH = 200;
export const SECTION_DESCRIPTION_MAX_LENGTH = 2000;

/**
 * Map of regular (saved object) connector types -> their system connector equivalents.
 * Use this map to make the `connector-id` step config property optional for a given connector step type, allowing it to be executed via its linked system connector.
 * Pre-requisite for this to work:
 * - System connectors have empty config/secrets schemas. Make sure these system connectors are able to execute by receiving params alone.
 */
export const SystemConnectorsMap = new Map<string, string>([['.http', '.http-system']]);

/**
 * Workflow attachment types used by the agent builder integration.
 * The matching KI type id is `WORKFLOW_KI_TYPE` in `@kbn/agent-builder-elastic-ai-index-ki-types`.
 */
export const WORKFLOW_YAML_ATTACHMENT_TYPE = 'workflow.yaml';
export const WORKFLOW_YAML_DIFF_ATTACHMENT_TYPE = 'workflow.yaml.diff';

/**
 * Why the workflow editor cannot apply changes. The editor sends it on the
 * `workflow.yaml` attachment so the agent does not offer edits the user cannot save.
 */
export const WORKFLOW_EDITOR_READ_ONLY_REASONS = [
  'executions_tab',
  'managed',
  'no_permission',
] as const;
export type WorkflowEditorReadOnlyReason = (typeof WORKFLOW_EDITOR_READ_ONLY_REASONS)[number];

/**
 * UI event broadcast on the agent builder events bus when a workflow YAML
 * attachment is created or modified by an agent tool.
 */
export const WORKFLOW_YAML_CHANGED_EVENT = 'workflow:yaml_changed';

/**
 * Sentinel `focusStepId` for {@link WorkflowGraphCanvas}: centre on the first
 * trigger node. Matches `HIGHLIGHTED_STEP_TRIGGER` in workflows_management.
 */
export const WORKFLOW_GRAPH_FOCUS_TRIGGER = '__trigger';

/**
 * Maximum number of alerts or documents a single run-workflow selection may carry.
 *
 * Sized against the 10 MB budget the server holds the expanded event to: a full selection fits
 * when documents average under about 20 KB, which covers typical alerts and events. Unusually
 * large documents can still exceed the budget, which the server rejects after expansion with a
 * 400. Selections travel as `(id, index)` pairs, so a full selection of real pairs (64-character
 * alert ids, index names around 60 characters) stays near 75 KB, well inside Kibana's default
 * 1 MB `server.maxPayload`. The server enforces the count during trigger preprocessing and the UI
 * reads the same number to disable a run on a larger selection.
 */
export const MAX_RUN_WORKFLOW_DOCS = 500;
