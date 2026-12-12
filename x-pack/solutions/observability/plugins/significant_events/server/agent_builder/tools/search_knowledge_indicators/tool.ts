/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { nightshiftSourceSlugsField } from '@kbn/nightshift-shared';
import { z, lazySchema } from '@kbn/zod/v4';
import {
  MAX_FEATURE_ARRAY_ITEMS,
  MAX_ID_LENGTH,
  MAX_TEXT_LENGTH,
  QUERY_TYPE_MATCH,
  QUERY_TYPE_STATS,
} from '@kbn/significant-events-schema';
import { platformSignificantEventsTools, ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition, StaticToolRegistration } from '@kbn/agent-builder-server';
import type { Logger } from '@kbn/core/server';
import dedent from 'dedent';
import { DEFAULT_SEARCH_KNOWLEDGE_INDICATORS_PER_PAGE } from '@kbn/nightshift-ai';
import type { SignificantEventsServer } from '../../../types';
import type { GetScopedClients } from '../../../routes/types';
import { assertCanReadSignificantEvents } from '../../../routes/utils/assert_can_manage_significant_events';
import { assertSignificantEventsAccess } from '../../../routes/utils/assert_significant_events_access';
import type { EbtTelemetryClient } from '../../../lib/telemetry/ebt';
import { createSignificantEventsAvailability } from '../significant_events_availability';
import { reportToolFailure } from '../tool_failure';
import {
  KNOWLEDGE_INDICATOR_FEATURE_TYPES,
  MAX_COMPACT_META_ARRAY_SAMPLE,
  MAX_COMPACT_META_KEYS,
  searchKnowledgeIndicatorsToolHandler,
} from './handler';
import {
  loadSourceCatalog,
  resolveSourcesBySlugOrId,
  restrictCatalogToReadable,
} from '../../utils/resolve_source_slugs';

export const SIGNIFICANT_EVENTS_KNOWLEDGE_INDICATORS_SEARCH_TOOL_ID =
  platformSignificantEventsTools.searchKnowledgeIndicators;

const MAX_SEARCH_KNOWLEDGE_INDICATORS_PER_PAGE = 50;
const KI_SEARCH_MAX_PER_PAGE_FULL = 10;

const searchKnowledgeIndicatorsSchema = lazySchema(() =>
  z.object({
    slugs: nightshiftSourceSlugsField(
      'Omit to search every source in this space, including disabled ones.'
    ).optional(),
    search_text: z
      .string()
      .max(MAX_TEXT_LENGTH)
      .optional()
      .describe(
        'Optional. Natural-language search with semantic ranking (hybrid keyword + vector). Descriptive phrases work better than single keywords.'
      ),
    kind: z
      .array(z.enum(['feature', 'query', 'visualization']))
      .optional()
      .default([])
      .describe(
        dedent`What to return.
      - ['query']: queries-only KIs
      - ['feature']: feature-based KIs only
      - ['visualization']: stored charts for dashboards only
      - default (empty array or omitted): both features and queries, no visualizations`
      ),
    feature_types: z
      .array(z.enum(KNOWLEDGE_INDICATOR_FEATURE_TYPES))
      .optional()
      .describe(
        'Return only feature KIs whose feature.type matches one of these values. Use only when `kind: ["feature"]` is specified.'
      ),
    feature_ids: z
      .array(z.string().max(MAX_ID_LENGTH))
      .optional()
      .describe(
        'Seed the topology search with these IDs. Features whose feature.id matches are always returned. When `feature_types` includes `"dependency"` and `"entity"`, dependency features matching these IDs by source or target endpoint are also returned, along with entity features connected through those dependency edges. Expansion uses the service topology of the searched sources; `topology_expansion.truncated` reports whether related features may be missing. Use only when `kind: ["feature"]` is specified.'
      ),
    query_types: z
      .array(z.enum([QUERY_TYPE_MATCH, QUERY_TYPE_STATS]))
      .optional()
      .describe(
        'Return only query KIs whose query.type matches one of these values. Use only when `kind: ["query"]` is specified.'
      ),
    query_ids: z
      .array(z.string().max(MAX_ID_LENGTH))
      .optional()
      .describe(
        'Return only query KIs whose query.id matches one of these values. Use only when `kind: ["query"]` is specified.'
      ),
    rule_ids: z
      .array(z.string().max(MAX_ID_LENGTH))
      .optional()
      .describe(
        'Return only query KIs linked to one of these exact rule IDs. Use only when `kind: ["query"]` is specified.'
      ),
    rule_backed: z
      .boolean()
      .optional()
      .describe(
        'Return only query KIs with the requested rule-backing state (`true` = rule-backed only, `false` = unbacked only). Use only when `kind: ["query"]` is specified. Omit to include all.'
      ),
    visualization_ids: z
      .array(z.string().max(MAX_ID_LENGTH))
      .max(MAX_SEARCH_KNOWLEDGE_INDICATORS_PER_PAGE)
      .optional()
      .describe(
        'Return only visualization KIs whose visualization.id matches one of these values. Use only when `kind: ["visualization"]` is specified.'
      ),
    page: z.number().int().min(1).optional().default(1).describe('Current page. Defaults to 1.'),
    per_page: z
      .number()
      .int()
      .min(1)
      .max(MAX_SEARCH_KNOWLEDGE_INDICATORS_PER_PAGE)
      .optional()
      .default(DEFAULT_SEARCH_KNOWLEDGE_INDICATORS_PER_PAGE)
      .describe(`Number of Knowledge Indicators to return per page.`),
    view: z
      .enum(['compact', 'full'])
      .optional()
      .default('compact')
      .describe(
        dedent`Response detail level.
      - 'compact' (default): strips unused metadata fields and truncates computed feature types (dataset_analysis, error_logs, log_patterns, log_samples). Bounds \`evidence\` and \`tags\` to ${MAX_FEATURE_ARRAY_ITEMS} items on all feature KIs; \`evidence_count\` and \`tags_count\` are present when those arrays were truncated. \`meta\` is a flat key→value map; keeps the first ${MAX_COMPACT_META_KEYS} keys in JavaScript property-enumeration order, samples array values to ${MAX_COMPACT_META_ARRAY_SAMPLE} items, and records omitted array items in \`meta_array_items_omitted\`. \`meta_keys_omitted\` counts dropped keys. Maximum ${MAX_SEARCH_KNOWLEDGE_INDICATORS_PER_PAGE} per page.
      - 'full': returns all fields verbatim. Use with specific \`feature_ids\` to retrieve untruncated evidence, tags, metadata, and computed-type properties. Maximum ${KI_SEARCH_MAX_PER_PAGE_FULL} per page.`
      ),
  })
);

export function createSearchKnowledgeIndicatorsTool({
  getScopedClients,
  server,
  logger,
  telemetry,
}: {
  getScopedClients: GetScopedClients;
  server: SignificantEventsServer;
  logger: Logger;
  telemetry: EbtTelemetryClient;
}): StaticToolRegistration<typeof searchKnowledgeIndicatorsSchema> {
  const toolDefinition: BuiltinToolDefinition<typeof searchKnowledgeIndicatorsSchema> = {
    id: SIGNIFICANT_EVENTS_KNOWLEDGE_INDICATORS_SEARCH_TOOL_ID,
    type: ToolType.builtin,
    description: dedent`
      Search Knowledge Indicators (KIs) for nightshift sources.

      KIs include:
      - Feature-based indicators
      - Query-based indicators (stored detection queries)
      - Visualization indicators (stored charts for dashboards: aggregated ES|QL with
        \`chart_type\`, \`x\`, \`y\` and \`breakdown\` column names), returned only for
        \`kind: ['visualization']\`

      Pass source slugs in \`slugs\`. Omit \`slugs\` to search every source in this space.
      Results report each source as its slug. The \`sources\` list gives \`slug\`, \`title\`, and
      \`view_name\` for every source the results belong to, with or without \`slugs\`. Without \`slugs\`
      it lists only the sources that own the returned KIs, so it is not the list of sources in this
      space.

      Use this tool to:
      - Gather domain context for a specific source or group of sources
      - Narrow results by source, kind, feature/query type, IDs, or rule backing
      - Traverse large filtered result sets with \`page\` and \`per_page\`
      - Find relevant KIs via semantic text using \`search_text\`
      - Retrieve queries-only KIs with \`kind: ['query']\`
    `,
    annotations: {
      title: 'Search Knowledge Indicators',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    schema: searchKnowledgeIndicatorsSchema,
    tags: ['streams', 'significant-events'],
    availability: createSignificantEventsAvailability({ server, logger }),
    handler: async (toolParams, context) => {
      const { request } = context;

      try {
        const scopedClients = await getScopedClients({ request });

        await assertSignificantEventsAccess({
          server,
          licensing: scopedClients.licensing,
        });
        await assertCanReadSignificantEvents({ request, server });

        const { view, slugs, ...restParams } = toolParams;
        const maxPerPage =
          view === 'full' ? KI_SEARCH_MAX_PER_PAGE_FULL : MAX_SEARCH_KNOWLEDGE_INDICATORS_PER_PAGE;
        const fullCatalog = await loadSourceCatalog(scopedClients.sourcesClient);
        const sources = slugs ? resolveSourcesBySlugOrId(fullCatalog, slugs) : undefined;
        // Stored KIs are read as the internal user, so check the caller's own data access first.
        // Named sources must all be readable; an unscoped search covers only the readable ones.
        if (sources) {
          await Promise.all(
            sources.map(({ id }) => scopedClients.sourcesClient.assertReadable(id))
          );
        }
        const catalog = sources
          ? fullCatalog
          : await restrictCatalogToReadable(fullCatalog, scopedClients.sourcesClient);
        const [kiClient, topologySnapshotClient] = await Promise.all([
          scopedClients.getKnowledgeIndicatorClient(),
          scopedClients.getTopologySnapshotClient(),
        ]);
        const params = {
          ...restParams,
          ...(sources ? { source_ids: sources.map((source) => source.id) } : {}),
          per_page: Math.min(restParams.per_page, maxPerPage),
        };

        const output = await searchKnowledgeIndicatorsToolHandler({
          catalog,
          sources,
          kiClient,
          topologySnapshotClient,
          logger,
          params,
          view,
        });

        return {
          results: [
            {
              type: ToolResultType.other,
              data: output,
            },
          ],
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        reportToolFailure({
          error,
          toolId: SIGNIFICANT_EVENTS_KNOWLEDGE_INDICATORS_SEARCH_TOOL_ID,
          errorLogMessage: `Error running ki_search: ${message}`,
          logger,
          telemetry,
          request,
          runContext: context.runContext,
        });

        return {
          results: [
            {
              type: ToolResultType.error,
              data: {
                message: `Failed to search knowledge indicators: ${message}`,
              },
            },
          ],
        };
      }
    },
  };

  return toolDefinition;
}
