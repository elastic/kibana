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
import { z, lazySchema, type ZodObject } from '@kbn/zod/v4';
import type { ESQLSearchResponse } from '@kbn/es-types';
import type { GetScopedClients, RouteHandlerScopedClients } from '../../../routes/types';
import type { SignificantEventsServer } from '../../../types';
import { assertCanReadSignificantEvents } from '../../../routes/utils/assert_can_manage_significant_events';
import {
  createKnowledgeIndicatorReader,
  type KnowledgeIndicatorReader,
} from '../../../lib/knowledge_indicators/contract/knowledge_indicator_reader';
import {
  describeKnownDefinitions,
  previewKnownDefinitions,
  readKnownFormulas,
  type ExploreContext,
} from '../../../lib/significant_events/metrics/onboarding_agent/known_knowledge';
import {
  getMetricCatalogue,
  profileMetrics,
} from '../../../lib/significant_events/metrics/onboarding_agent/metric_catalogue';
import { getLogKnowledge } from '../../../lib/significant_events/metrics/onboarding_agent/log_knowledge';
import {
  findLinks,
  matchLogEntities,
  sharedValuesInColumn,
  toKiFieldValues,
} from '../../../lib/significant_events/metrics/onboarding_agent/log_entities';
import { resolveProposalQuery } from '../../../lib/significant_events/metrics/onboarding_agent/proposal_query';
import { getSourceOverview } from '../../../lib/significant_events/metrics/onboarding_agent/source_overview';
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
import { loadCatalog } from '../../../lib/significant_events/metrics/catalog/load_catalog';
import { buildBindings } from '../../../lib/significant_events/metrics/bindings/build_bindings';
import {
  agentProposalSchema,
  buildAgentDefinitions,
  MAX_AGENT_PROPOSALS,
} from '../../../lib/significant_events/metrics/definitions/agent_definitions';
import { runPreviews } from '../../../lib/significant_events/metrics/definitions/run_previews';
import { describeField } from '../../../lib/significant_events/metrics/field_facts/describe_field';
import type {
  EvidenceRow,
  FieldCapsEntry,
} from '../../../lib/significant_events/metrics/field_facts/gather_field_evidence';
import { gatherFieldEvidence } from '../../../lib/significant_events/metrics/field_facts/gather_field_evidence';
import { splitSourceIndex } from '../../../lib/significant_events/metrics/definitions/source_index';
import { pinEsqlToTime } from '../../../lib/significant_events/metrics/onboarding_agent/time_pin';

export const METRICS_ONBOARDING_TOOL_IDS = {
  sourceOverview: 'platform_sig_events_metrics_source_overview',
  getKnownDefinitions: 'platform_sig_events_metrics_get_known_definitions',
  previewDefinitions: 'platform_sig_events_metrics_preview_definitions',
  readKnownFormulas: 'platform_sig_events_metrics_read_known_formulas',
  submitProposals: 'platform_sig_events_metrics_submit_proposals',
  getMetricCatalogue: 'platform_sig_events_metrics_get_metric_catalogue',
  profileMetrics: 'platform_sig_events_metrics_profile_metrics',
  runEsql: 'platform_sig_events_metrics_run_esql',
  getLogKnowledge: 'platform_sig_events_metrics_get_log_knowledge',
  proposeDefinitions: 'platform_sig_events_metrics_propose_definitions',
  genericRunEsql: 'platform_sig_events_metrics_generic_run_esql',
  genericMetricsInfo: 'platform_sig_events_metrics_generic_metrics_info',
  genericProposeDefinitions: 'platform_sig_events_metrics_generic_propose_definitions',
  matchLogEntities: 'platform_sig_events_metrics_match_log_entities',
} as const;

const RUN_ESQL_ROWS = 20;

// The run fixes the source, so tools take no source argument.
const noParams = lazySchema(() => z.object({}));

interface ToolDeps {
  getScopedClients: GetScopedClients;
  server: Pick<SignificantEventsServer, 'security'>;
  logger: Logger;
}

interface ResolvedContext extends ExploreContext {
  scopedClients: RouteHandlerScopedClients;
  budget: MetricsOnboardingBudget;
  cached: <T>(key: string, load: () => Promise<T>) => Promise<T>;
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
      if (!budget.sourceId) {
        throw new Error('These tools run only inside a metrics explore run.');
      }
      if (countsAgainstBudget) {
        budget.startToolCall(id);
      }
      await assertCanReadSignificantEvents({ request, server });
      const scopedClients = await getScopedClients({ request });
      await scopedClients.sourcesClient.assertReadable(budget.sourceId);
      const { source } = await scopedClients.sourcesClient.get(budget.sourceId);
      const data = await run(
        params,
        {
          // A time-pinned run reads the past as of its as_of; nothing after it (F6).
          esClient: budget.asOf
            ? pinEsqlToTime(scopedClients.streamDataEsClient, budget.asOf)
            : scopedClients.streamDataEsClient,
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

// Only the run's log sources: never list the space's other sources.
const getLogReader = async ({
  scopedClients,
  budget,
  source,
}: ResolvedContext): Promise<{ reader: KnowledgeIndicatorReader; logSourceIds: string[] }> => {
  const logSourceIds = budget.logSourceIds.filter((id) => id !== source.id);
  await Promise.all(logSourceIds.map((id) => scopedClients.sourcesClient.assertReadable(id)));
  const kiClient = await scopedClients.getKnowledgeIndicatorClient();
  return { reader: createKnowledgeIndicatorReader({ indicatorReader: kiClient }), logSourceIds };
};

const NO_LOG_SOURCES = {
  log_source_ids: [],
  note: 'No log sources were given for this run, so no log knowledge was read.',
};

const FACTS_WINDOW_HOURS = 6;

/** Field facts and catalog bindings of the run's source, read once per run inside the time pin. */
const getRunFacts = (context: ResolvedContext) =>
  context.cached('round3_field_facts', async () => {
    const to =
      context.budget.asOf ?? new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString();
    const from = new Date(Date.parse(to) - FACTS_WINDOW_HOURS * 3_600_000).toISOString();
    const index = splitSourceIndex(context.source.esql);
    const runEsql = async (query: string): Promise<EvidenceRow[]> => {
      const response = (await context.esClient.esql.query({ query })) as ESQLSearchResponse;
      return response.values.map((values) =>
        response.columns.reduce<EvidenceRow>((row, { name }, i) => {
          row[name] = values[i] as EvidenceRow[string];
          return row;
        }, {})
      );
    };
    const evidence = await gatherFieldEvidence({
      index,
      window: { from, to },
      runEsql,
      readFieldCaps: async (target) =>
        (await context.esClient.fieldCaps({ index: target, fields: '*' })).fields as Record<
          string,
          Record<string, FieldCapsEntry>
        >,
    });
    const facts = evidence.map((item) => describeField(item));
    const producedBy = { code_version: 'poc-round3', at: new Date().toISOString() };
    // agent_only (F9): no catalog coverage, so the agent may propose what the catalog would bind.
    const catalog =
      context.budget.mode === 'agent_only'
        ? []
        : buildBindings(loadCatalog(), facts, producedBy).definitions;
    return { facts, catalog, index, to, runEsql, producedBy };
  });

/** Overview, known definitions and formulas, and submission. None writes. */
export const createMetricsOnboardingTools = (deps: ToolDeps): BuiltinSkillBoundedTool[] => [
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.sourceOverview,
    description:
      'One compact view of the source: datasets and the known tables that cover them, streams sharing one metric schema (with their entity values), entity types, known definitions (summary), live metric families, metrics that held one value (always zero or constant, kept and usable), what pruning dropped (no data, rate twins), and what aggregations mean per field type. Exact.',
    schema: noParams,
    run: async (_params, context) => {
      const [overview, { catalog }] = await Promise.all([
        getSourceOverview(context),
        getRunFacts(context),
      ]);
      return {
        ...overview,
        // What code already binds from the built-in catalog; propose definitions for the rest.
        catalog_bindings: catalog.map(({ signal, field }) => `${signal} <- ${field}`),
      };
    },
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.getKnownDefinitions,
    description:
      'The known measurement definitions in full: entity fields, formula fields, threshold hint with its documented source, and the check query. A proposal reuses one with query kind known_definition and its signal. Exact.',
    schema: noParams,
    run: async (_params, context) => describeKnownDefinitions(context),
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.previewDefinitions,
    description:
      'Runs known definitions per minute over the last 15 minutes: entity count, value spread, samples past the hint.',
    schema: lazySchema(() =>
      z.object({ signals: z.array(z.string().max(200)).max(30).optional() })
    ),
    run: async ({ signals }, context) => ({
      previews: await previewKnownDefinitions(context, signals),
    }),
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.readKnownFormulas,
    description:
      'All known signal formulas and entity tables, one line each. With signal: that formula in full. Reference only.',
    schema: lazySchema(() => z.object({ signal: z.string().max(200).optional() })),
    run: async ({ signal }) => readKnownFormulas(signal),
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.submitProposals,
    description:
      'Submits the complete list of proposals; the last submission is the result. Code writes each spec query from the field facts, checks that each entity is one series, runs every check query over its window and verifies each link. Returns accepted and rejected proposals with reasons; fix the rejected ones and submit the full list again.',
    schema: lazySchema(() => z.object({ proposals: z.array(metricsProposalSchema).max(40) })),
    countsAgainstBudget: false,
    run: async ({ proposals }, context) => {
      const { reader, logSourceIds } = await getLogReader(context);
      const kiValues =
        logSourceIds.length === 0
          ? []
          : await context.cached('log_ki_values', async () =>
              toKiFieldValues(
                await reader.listFeatures({
                  sourceIds: logSourceIds,
                  types: ['entity', 'dependency', 'infrastructure'],
                })
              )
            );
      const { accepted, rejected } = await validateProposals({
        esClient: context.esClient,
        source: context.source,
        proposals,
        maxProposals: context.budget.limits.maxProposals,
        resolveQuery: (proposal) => resolveProposalQuery(context, proposal),
        verifyLink: async (
          { metric_field: metricField, ki_id: kiId, ki_field: kiField },
          { window_minutes: windowMinutes },
          { pipeline, timeSeries }
        ) =>
          (
            await sharedValuesInColumn(context, {
              entityColumn: metricField,
              pipeline,
              windowMinutes,
              timeSeries,
              values: kiValues
                .filter((entry) => entry.ki_id === kiId && entry.ki_field === kiField)
                .map(({ value }) => value),
            })
          ).length,
        findLinks:
          kiValues.length === 0
            ? undefined
            : (
                { entity_fields: entityColumns, window_minutes: windowMinutes },
                { pipeline, timeSeries }
              ) =>
                findLinks(context, {
                  kiValues,
                  entityColumns,
                  pipeline,
                  windowMinutes,
                  timeSeries,
                }),
      });
      // The full proposals stay on the run; the model only needs what was accepted and why not.
      context.budget.submission = { proposals: accepted, rejected };
      context.budget.submissions.push({
        accepted: accepted.map(({ metric, built_by: builtBy }) => ({ metric, built_by: builtBy })),
        rejected,
      });
      return {
        accepted: accepted.map(({ metric, window, links, built_by: builtBy }) => ({
          metric,
          window,
          built_by: builtBy,
          ...(links.length > 0 ? { links: links.length } : {}),
        })),
        rejected,
      };
    },
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.proposeDefinitions,
    description:
      'Proposes metric definitions for metrics the built-in catalog does not cover; the last call is the result. You choose the metric field, what it is called (signal), its symptom class, which direction is bad, an optional entity dimension and an optional filter on dimensions, and one sentence why. Code fills the reading (counter rate, histogram percentile, gauge), unit, series and pairing, then checks the field reads, the dimensions exist, the class fits, the catalog does not already cover it, and a preview over the last hour returns values. Returns accepted and rejected proposals with reasons; fix the rejected ones and send the full list again.',
    schema: lazySchema(() =>
      z.object({ proposals: z.array(agentProposalSchema).max(MAX_AGENT_PROPOSALS) })
    ),
    countsAgainstBudget: false,
    run: async ({ proposals }, context, toolContext) => {
      const { facts, catalog, index, to, runEsql, producedBy } = await getRunFacts(context);
      const built = buildAgentDefinitions({
        proposals,
        facts,
        catalogDefinitions: catalog,
        runId: toolContext.callContext.toolCallId,
        model: null,
        producedBy,
        maxProposals: context.budget.limits.maxProposals,
      });
      const previewed = await runPreviews({ definitions: built.accepted, index, to, runEsql });
      const accepted = previewed
        .filter(({ definition }) => definition.preview_record?.passed)
        .map(({ definition }) => definition);
      const failed = previewed
        .filter(({ definition }) => !definition.preview_record?.passed)
        .map(({ definition, error }) => ({
          signal: definition.signal,
          field: definition.field,
          reason: error
            ? 'the preview query failed'
            : definition.checks.unit_sanity === 'fail'
              ? 'values break the unit range (a ratio above 1 or a percent above 100)'
              : 'the preview over the last hour returned no values',
        }));
      const rejected = [...built.rejected, ...failed];
      context.budget.agentDefinitions = { accepted, rejected };
      return {
        accepted: accepted.map(({ signal, field, read, unit }) => ({
          signal,
          field,
          reading: read.recipe,
          unit,
        })),
        rejected,
      };
    },
  }),
];

/** Metric reads, guarded ES|QL, and log knowledge from the run's log sources. None writes. */
export const createMetricsExplorationTools = (deps: ToolDeps): BuiltinSkillBoundedTool[] => [
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.getMetricCatalogue,
    description:
      "Live fields after pruning. With family: that family's fields with type and kind (keyword and dimension fields can identify an entity). With field: one field and its notes. Without arguments: the family summary.",
    schema: lazySchema(() =>
      z.object({
        family: z.string().max(300).optional(),
        field: z.string().max(300).optional(),
      })
    ),
    run: async ({ family, field }, context) => getMetricCatalogue(context, { family, field }),
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.profileMetrics,
    description:
      "Profiles up to 20 metrics in one call; one compact card each, computed server side: type, note keys, 24 hour spread (percentiles, or mean where percentiles mislead), p95 over 7 days, datasets, entities for the given dimensions and the dimensions that still split them into several series, and for counters their temporality (cumulative or delta, from the data), the right aggregation and the rate per entity. Use cards as the data's own spread.",
    schema: lazySchema(() =>
      z.object({
        metrics: z
          .array(
            z.object({
              field: z.string().max(300),
              dimensions: z.array(z.string().max(300)).max(4).optional(),
              filter: z.string().max(1000).optional().describe('ES|QL boolean condition.'),
            })
          )
          .min(1)
          .max(20),
      })
    ),
    run: async ({ metrics }, context) => profileMetrics(context, metrics),
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.runEsql,
    description:
      "Read-only ES|QL after the source's FROM: start with WHERE @timestamp > NOW() - <N> <minutes|hours|days> (7 days at most), aggregate with STATS. Returns the first 20 rows and the total row count; aggregate further to see more.",
    schema: lazySchema(() => z.object({ pipeline: z.string().max(4000) })),
    run: async ({ pipeline }, context) => {
      const query = buildSafeQuery(context.source.esql, pipeline);
      const {
        rows,
        row_count: rowCount,
        took_ms: tookMs,
      } = await runBudgetedQuery({
        ...context,
        query,
      });
      // Every result is re-sent on each later turn, so raw rows stay few.
      return {
        rows: rows.slice(0, RUN_ESQL_ROWS),
        row_count: rowCount,
        ...(rowCount > RUN_ESQL_ROWS ? { truncated: true } : {}),
        took_ms: tookMs,
      };
    },
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.getLogKnowledge,
    description:
      'KIs and detection queries from the log sources given for this run only; nothing when there are none.',
    schema: lazySchema(() => z.object({ types: z.array(z.string().max(50)).max(5).optional() })),
    run: async ({ types }, context) => {
      const { reader, logSourceIds } = await getLogReader(context);
      if (logSourceIds.length === 0) {
        return NO_LOG_SOURCES;
      }
      const sources = await Promise.all(
        logSourceIds.map(async (id) => (await context.scopedClients.sourcesClient.get(id)).source)
      );
      return getLogKnowledge({
        reader,
        sourceIds: logSourceIds,
        sourceTitles: new Map(sources.map(({ id, title }) => [id, title])),
        types,
      });
    },
  }),
  defineTool(deps, {
    id: METRICS_ONBOARDING_TOOL_IDS.matchLogEntities,
    description:
      "Which log KI filter values (from the run's log sources) occur in this source's dimension and keyword fields over the last hour. Returns field-level matches with shared values and KI ids, ready to use as proposal links.",
    schema: noParams,
    run: async (_params, context) => {
      const { reader, logSourceIds } = await getLogReader(context);
      if (logSourceIds.length === 0) {
        return NO_LOG_SOURCES;
      }
      return context.cached('log_matches', () =>
        matchLogEntities(context, { reader, logSourceIds })
      );
    },
  }),
];

/**
 * The generic tools arm (F9 generic_tools, Q5 ablation): only a guarded ES|QL tool, METRICS_INFO and the
 * definition submission, so the run shows what the custom tools add.
 */
export const createMetricsGenericTools = (deps: ToolDeps): BuiltinSkillBoundedTool[] => {
  const pick = (tools: BuiltinSkillBoundedTool[], id: string) => {
    const tool = tools.find((candidate) => candidate.id === id);
    if (!tool) throw new Error(`Missing tool ${id}`);
    return tool;
  };
  const exploration = createMetricsExplorationTools(deps);
  const onboarding = createMetricsOnboardingTools(deps);
  return [
    {
      ...pick(exploration, METRICS_ONBOARDING_TOOL_IDS.runEsql),
      id: METRICS_ONBOARDING_TOOL_IDS.genericRunEsql,
    },
    defineTool(deps, {
      id: METRICS_ONBOARDING_TOOL_IDS.genericMetricsInfo,
      description:
        'METRICS_INFO for the source over the last hour: every metric field with its data stream, unit, metric type, field type and dimension fields. Exact.',
      schema: noParams,
      run: async (_params, context) => {
        const index = splitSourceIndex(context.source.esql);
        const response = (await context.esClient.esql.query({
          query: `TS ${index} | WHERE @timestamp > NOW() - 1 hour | METRICS_INFO | LIMIT 2000`,
        })) as ESQLSearchResponse;
        const names = response.columns.map(({ name }) => name);
        return { columns: names, rows: response.values, total: response.values.length };
      },
    }),
    {
      ...pick(onboarding, METRICS_ONBOARDING_TOOL_IDS.proposeDefinitions),
      id: METRICS_ONBOARDING_TOOL_IDS.genericProposeDefinitions,
    },
  ];
};
