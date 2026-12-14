/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { i18n } from '@kbn/i18n';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { StepCategory } from '@kbn/workflows';

import { AttackDiscoverySchema } from './shared_schemas';

/**
 * Step type ID for the run step.
 */
export const RunStepTypeId = 'security.attack-discovery.run';

/**
 * Input schema for the Run step.
 *
 * All fields are optional. When `connector_id` is omitted, the server tries
 * each `feature_id` in order (the `attack_discovery` Model Settings feature when
 * `feature_id` is omitted), then the configured default AI connector
 * (`genAiSettings:defaultAIConnector`, with an `inference.getDefaultConnector`
 * fallback). Provide `connector_id` to override both.
 */
export const RunStepInputSchema = lazySchema(() =>
  z.object({
    additional_context: z.string().optional(),
    /**
     * Parent feature id the generation model calls' token usage also aggregates
     * under. Only meaningful with `plugin_id`, which names the caller; omit both
     * to leave the calls untagged.
     */
    aggregate_by: z.string().max(256).optional(),
    alert_retrieval_mode: z
      .enum(['custom_only', 'custom_query', 'esql', 'provided'])
      .optional()
      .default('custom_query'),
    alert_retrieval_workflow_ids: z.array(z.string()).optional().default([]),
    alerts: z.array(z.string()).optional(),
    connector_id: z.string().optional(),
    end: z.string().optional(),
    esql_query: z.string().optional(),
    /**
     * Model Management > Feature settings feature id, or an ordered list of them,
     * whose configured model this run should use. Lets a caller pick a tier
     * without naming an endpoint, so a leaf step can state its own tier rather
     * than having a `connector_id` threaded down to it through `workflow.execute`
     * inputs.
     *
     * Consulted only when `connector_id` is omitted, and defaults to the
     * `attack_discovery` feature (the Attack Discovery row, which recommends
     * frontier-class models). Each id is tried in order
     * and the first registered `chat_completion` feature with a configured model
     * wins. An id that is not registered, or that resolves no connector, is
     * skipped — resolution then continues to the next id and finally the
     * configured default, which is what happens when the plugin owning the
     * feature is disabled.
     */
    feature_id: z.union([z.string().max(256), z.array(z.string().max(256)).max(8)]).optional(),
    filter: z.record(z.string(), z.unknown()).optional(),
    /**
     * Identifies the producer of these attacks. Contributes to the attack hash,
     * so attacks from one producer never deduplicate against another producer's
     * attacks built from the same alerts. Omit for Kibana Attack Discovery, whose
     * existing hashes must not change.
     */
    generation_source: z.string().max(256).optional(),
    /**
     * Whether the generation-phase ground-truth gate runs. Defaults to `true`.
     *
     * The gate runs the Attack Discovery skill to corroborate the candidate
     * alerts against raw telemetry and entity context, and hands its findings,
     * including false-positive triage, to the generation prompt. Set `false`
     * when a later step in the workflow owns the false-positive decision, so
     * generation does not drop a chain on the gate's triage first. `false` also
     * disables the skill's own additional alert retrieval.
     */
    ground_truth_gate_enabled: z.boolean().optional().default(true),
    /**
     * Whether the generated discoveries are returned inline. Defaults to `true`.
     *
     * Set `false` when the caller will read the persisted discoveries back from
     * the Attack Discovery index instead (they are queryable by
     * `kibana.alert.rule.execution.uuid`, which is this step's `execution_uuid`).
     * The discoveries dominate this step's output, so omitting them keeps it small
     * enough to stay in the workflow engine's in-memory step state, which matters
     * for callers that read the output from a `parallel` branch.
     */
    include_attack_discoveries: z.boolean().optional().default(true),
    mode: z.enum(['async', 'sync']).optional().default('sync'),
    /**
     * Token-usage attribution (`feature_id` in the token-usage index) for the
     * generation model calls, so a caller can see this run's cost under its own
     * name. Unset by default, which leaves the calls untagged.
     */
    plugin_id: z.string().max(256).optional(),
    size: z.number().int().optional().default(100),
    start: z.string().optional(),
    validation_workflow_id: z.string().optional().default(''),
  })
);

/**
 * Output schema for the Run step (sync mode).
 *
 * Sync mode returns discoveries inline. Async mode returns only
 * `execution_uuid`. The `replacements` map is explicitly excluded
 * from both modes for security.
 *
 * `status` distinguishes a terminal run (`completed`) from one that is still
 * executing in the background (`pending`). Only async mode returns `pending`,
 * so consumers of that mode poll `security.attack-discovery.get_status` instead
 * of reading the absent counts as "0 discoveries". Sync mode awaits the pipeline
 * to completion and always returns `completed`, bounded by the step's `timeout`.
 */
export const RunStepOutputSchema = lazySchema(() =>
  z.object({
    alerts_context_count: z.number().int().optional(),
    attack_discoveries: z.array(AttackDiscoverySchema).nullable().optional(),
    discovery_count: z.number().int().optional(),
    execution_uuid: z.string(),
    // Absent when the step errored: only `execution_uuid` is kept so a consumer can join the failed call.
    status: z.enum(['pending', 'completed']).optional(),
  })
);

/**
 * Common step definition for the Run step.
 * High-level entry point that orchestrates alert retrieval, generation,
 * and validation in a single step.
 */
export const RunStepCommonDefinition: CommonStepDefinition<
  typeof RunStepInputSchema,
  typeof RunStepOutputSchema
> = {
  category: StepCategory.Ai,
  description: i18n.translate('xpack.discoveries.workflowSteps.run.description', {
    defaultMessage:
      'Run the full Attack Discovery pipeline: retrieve alerts, generate discoveries, and validate results',
  }),
  id: RunStepTypeId,
  inputSchema: RunStepInputSchema,
  label: i18n.translate('xpack.discoveries.workflowSteps.run.label', {
    defaultMessage: 'Attack Discovery: Run',
  }),
  outputSchema: RunStepOutputSchema,
};
