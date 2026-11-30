/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinSkillBoundedTool } from '@kbn/agent-builder-server/skills';
import type { ToolHandlerContext } from '@kbn/agent-builder-server/tools/handler';
import type { Logger } from '@kbn/core/server';
import { MAX_ID_LENGTH } from '@kbn/significant-events-schema';
import { z, lazySchema, type ZodObject } from '@kbn/zod/v4';
import type { GetScopedClients, RouteHandlerScopedClients } from '../../../routes/types';
import type { SignificantEventsServer } from '../../../types';
import { assertCanReadSignificantEvents } from '../../../routes/utils/assert_can_manage_significant_events';
import { createKnowledgeIndicatorReader } from '../../../lib/knowledge_indicators/contract/knowledge_indicator_reader';
import {
  describeKnownDefinitions,
  getEntityTypeKIs,
  listDatasets,
  previewKnownDefinitions,
  readKnownFormulas,
  summarizeTypeKIs,
  type ExploreContext,
} from '../../../lib/significant_events/metrics/onboarding_agent/known_knowledge';
import {
  describeMetric,
  getMetricCatalogue,
} from '../../../lib/significant_events/metrics/onboarding_agent/metric_catalogue';
import { getLogKnowledge } from '../../../lib/significant_events/metrics/onboarding_agent/log_knowledge';
import {
  metricsProposalSchema,
  validateProposals,
} from '../../../lib/significant_events/metrics/onboarding_agent/proposals';
import {
  getRunBudget,
  type MetricsOnboardingBudget,
} from '../../../lib/significant_events/metrics/onboarding_agent/run_budget';
import { runBudgetedQuery } from '../../../lib/significant_events/metrics/onboarding_agent/run_query';
import { buildSafeQuery } from '../../../lib/significant_events/metrics/onboarding_agent/safe_query';

export const METRICS_ONBOARDING_TOOL_IDS = {
  listDatasets: 'platform_sig_events_metrics_list_datasets',
  getEntityTypes: 'platform_sig_events_metrics_get_entity_types',
  getKnownDefinitions: 'platform_sig_events_metrics_get_known_definitions',
  previewDefinitions: 'platform_sig_events_metrics_preview_definitions',
  readKnownFormulas: 'platform_sig_events_metrics_read_known_formulas',
  getMetricCatalogue: 'platform_sig_events_metrics_get_metric_catalogue',
  describeMetric: 'platform_sig_events_metrics_describe_metric',
  runEsql: 'platform_sig_events_metrics_run_esql',
  getLogKnowledge: 'platform_sig_events_metrics_get_log_knowledge',
  submitProposals: 'platform_sig_events_metrics_submit_proposals',
} as const;

const sourceOnly = lazySchema(() =>
  z.object({
    source_id: z
      .string()
      .min(1)
      .max(MAX_ID_LENGTH)
      .optional()
      .describe("The source id from the task. Defaults to the run's source."),
  })
);

interface ToolDeps {
  getScopedClients: GetScopedClients;
  server: Pick<SignificantEventsServer, 'security'>;
  logger: Logger;
}

interface ResolvedContext extends ExploreContext {
  scopedClients: RouteHandlerScopedClients;
  budget: MetricsOnboardingBudget;
}

const defineTool = <Schema extends ZodObject<any>>(
  { getScopedClients, server, logger }: ToolDeps,
  {
    id,
    description,
    schema,
    countsAgainstBudget = true,
    run,
  }: {
    id: string;
    description: string;
    schema: Schema;
    countsAgainstBudget?: boolean;
    run: (
      params: z.infer<Schema>,
      context: ResolvedContext,
      toolContext: ToolHandlerContext
    ) => Promise<unknown>;
  }
): BuiltinSkillBoundedTool<Schema> => ({
  id,
  type: ToolType.builtin,
  description,
  schema,
  handler: async (params, toolContext) => {
    const startedAt = Date.now();
    const budget = getRunBudget(toolContext.request);
    try {
      const { request } = toolContext;
      if (countsAgainstBudget) {
        budget.startToolCall(id);
      }
      await assertCanReadSignificantEvents({ request, server });
      const scopedClients = await getScopedClients({ request });
      // Inside a run the source is fixed; a model-supplied id only matters outside one.
      const sourceId = budget.sourceId ?? (params as { source_id?: string }).source_id;
      if (!sourceId) {
        throw new Error('source_id is required outside an explore run.');
      }
      await scopedClients.sourcesClient.assertReadable(sourceId);
      const { source } = await scopedClients.sourcesClient.get(sourceId);
      const data = await run(
        params,
        {
          esClient: scopedClients.streamDataEsClient,
          source: { id: source.id, esql: source.esql },
          scopedClients,
          budget,
          cached: (key, load) => budget.cached(key, load),
        },
        toolContext
      );
      return { results: [{ type: ToolResultType.other, data: data as Record<string, unknown> }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.debug(`${id} failed: ${message}`);
      return { results: [{ type: ToolResultType.error, data: { message } }] };
    } finally {
      budget.toolDurations.set(toolContext.callContext.toolCallId, Date.now() - startedAt);
    }
  },
});

/** Tools over the known entity tables and signal formulas, plus submission. None writes. */
export const createMetricsOnboardingTools = (deps: ToolDeps): BuiltinSkillBoundedTool[] => [
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.listDatasets,
    description:
      'Lists the datasets with data in the source during the last hour, and which known entity tables cover each one. Exact and cheap.',
    schema: sourceOnly,
    run: async (_params, context) => ({ datasets: await listDatasets(context) }),
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.getEntityTypes,
    description:
      'Returns the entity types that known entity tables find in the source (entity fields, member count, list query). Exact and cheap. Empty when no known table covers the source.',
    schema: sourceOnly,
    run: async (_params, context) => {
      const { datasets, typeKIs } = await getEntityTypeKIs(context);
      return { datasets, entity_types: summarizeTypeKIs(typeKIs) };
    },
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.getKnownDefinitions,
    description:
      'Returns the measurement definitions that known formulas produce for this source: signal, entity fields, unit, direction, a runnable ES|QL query, and a threshold hint with its documented source. Also lists known signals skipped and why. Exact and cheap.',
    schema: sourceOnly,
    run: async (_params, context) => describeKnownDefinitions(context),
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.previewDefinitions,
    description:
      'Runs the known definitions per minute over the last 15 minutes and returns, per signal, the entity count, the value spread and how many samples cross the threshold hint. Exact and cheap.',
    schema: sourceOnly.extend({
      signals: z
        .array(z.string().max(200))
        .max(30)
        .optional()
        .describe('Signals to preview. Omit for all.'),
    }),
    run: async ({ signals }, context) => ({
      previews: await previewKnownDefinitions(context, signals),
    }),
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.readKnownFormulas,
    description:
      'Without a signal: one line per known signal formula (entity types, unit, datasets) and per known entity table, whether or not they apply to this source. With a signal: its fields, formulas, threshold hint and where the threshold comes from. Reference only; exact and cheap.',
    schema: sourceOnly.extend({
      signal: z.string().max(200).optional().describe('A signal from the summary, for its detail.'),
    }),
    run: async ({ signal }) => readKnownFormulas(signal),
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.submitProposals,
    description:
      'Submits the complete list of proposals. Each check query has no time range (the engine adds its window; give it in window_minutes, 60 at most) and returns one row per entity with a value column and the entity fields as columns. Runs every query over its window; returns the accepted ones and the rejected ones with the reason. If any are rejected, fix them and submit the complete list again. The last submission is the result.',
    schema: sourceOnly.extend({
      proposals: z.array(metricsProposalSchema).max(40),
    }),
    countsAgainstBudget: false,
    run: async ({ proposals }, context) => {
      const { accepted, rejected } = await validateProposals({
        esClient: context.esClient,
        source: context.source,
        proposals,
        maxProposals: context.budget.limits.maxProposals,
      });
      return { accepted_count: accepted.length, rejected, proposals: accepted };
    },
  }),
];

/** Tools that read any metric in the source and what other sources know. None writes. */
export const createMetricsExplorationTools = (deps: ToolDeps): BuiltinSkillBoundedTool[] => [
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.getMetricCatalogue,
    description:
      "Fields with recent data in the source. Without arguments: a compact summary of metric families (fields grouped by name prefix) with counts per kind (gauge, counter, untyped numeric, dimension, keyword) and mapping types, plus what aggregations mean for the mapping types present. With family: that family's fields, each with its mapping type and kind (keyword fields can identify an entity). With field: one field's mapping and notes. Exact and cheap.",
    schema: sourceOnly.extend({
      family: z
        .string()
        .max(300)
        .optional()
        .describe('A family from the summary, to list its fields.'),
      field: z.string().max(300).optional().describe('One field, for its mapping and notes.'),
    }),
    run: async ({ family, field }, context) => getMetricCatalogue(context, { family, field }),
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.describeMetric,
    description:
      "Describes one metric field: its mapping type and what aggregations mean for it, its spread over 24 hours and 7 days (percentiles where they describe raw values, otherwise AVG), the datasets it comes from, the series count and top values per dimension, and for counters the increase per 5 minutes per series. Use the result as the data's own spread.",
    schema: sourceOnly.extend({
      field: z.string().max(300),
      dimensions: z
        .array(z.string().max(300))
        .max(4)
        .optional()
        .describe('Dimension fields that identify one series.'),
      filter: z
        .string()
        .max(1000)
        .optional()
        .describe('Optional ES|QL boolean condition, for example on data_stream.dataset.'),
      counter: z.boolean().optional().describe('True when the field only goes up.'),
    }),
    run: async ({ field, dimensions, filter, counter }, context) =>
      describeMetric(context, { field, dimensions, filter, counter }),
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.runEsql,
    description:
      'Runs a read-only ES|QL pipeline on the source. Write only the commands after FROM: start with WHERE @timestamp > NOW() - <N> <minutes|hours|days> (7 days at most) and aggregate with STATS. LIMIT 200 is added when missing. Returns rows; 30 second limit.',
    schema: sourceOnly.extend({
      pipeline: z.string().max(4000),
    }),
    run: async ({ pipeline }, context) => {
      const query = buildSafeQuery(context.source.esql, pipeline);
      return { query, ...(await runBudgetedQuery({ ...context, query })) };
    },
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.getLogKnowledge,
    description:
      'Returns what the log sources given for this run already know: entity, dependency and infrastructure KIs, and their detection queries. Reads no other source; returns nothing when the run has no log sources. Use it to link metrics to log signals. Exact and cheap.',
    schema: sourceOnly.extend({
      types: z
        .array(z.string().max(50))
        .max(5)
        .optional()
        .describe('KI feature types. Default: entity, dependency, infrastructure.'),
    }),
    run: async ({ types }, { scopedClients, source, budget }) => {
      const logSourceIds = budget.logSourceIds.filter((id) => id !== source.id);
      if (logSourceIds.length === 0) {
        return {
          log_source_ids: [],
          note: 'No log sources were given for this run, so no log knowledge was read.',
        };
      }
      // Only the run's log sources: never list the space's other sources.
      const others = await Promise.all(
        logSourceIds.map(async (id) => {
          await scopedClients.sourcesClient.assertReadable(id);
          return (await scopedClients.sourcesClient.get(id)).source;
        })
      );
      const kiClient = await scopedClients.getKnowledgeIndicatorClient();
      return getLogKnowledge({
        reader: createKnowledgeIndicatorReader({ indicatorReader: kiClient }),
        sourceIds: others.map(({ id }) => id),
        sourceTitles: new Map(others.map(({ id, title }) => [id, title])),
        types,
      });
    },
  }),
];
