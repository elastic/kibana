/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinSkillBoundedTool } from '@kbn/agent-builder-server/skills';
import type { Logger } from '@kbn/core/server';
import { nightshiftSourceSlugField } from '@kbn/nightshift-shared';
import {
  MAX_ID_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_VISUALIZATION_Y_COLUMNS,
  VISUALIZATION_CHART_TYPES,
} from '@kbn/significant-events-schema';
import {
  QUERY_GENERATION_EXCLUDED_FEATURE_TYPES,
  validateKIVisualizations,
} from '@kbn/nightshift-ai';
import { timeoutSignal } from '@kbn/std';
import { z, lazySchema } from '@kbn/zod/v4';
import type { GetScopedClients } from '../../../../routes/types';
import { assertCanReadSignificantEvents } from '../../../../routes/utils/assert_can_manage_significant_events';
import type { SignificantEventsServer } from '../../../../types';
import type { EbtTelemetryClient } from '../../../../lib/telemetry/ebt';
import { reportToolFailure } from '../../../tools/tool_failure';
import { getRequestAbortSignal } from '../../../../routes/utils/get_request_abort_signal';
import { sourceToAnalysisTarget } from '../../../../lib/significant_events/source_to_analysis_target';
import {
  loadSourceCatalog,
  resolveSourcesBySlugOrId,
  toSourceRef,
} from '../../../utils/resolve_source_slugs';

export const SIGNIFICANT_EVENTS_VALIDATE_VISUALIZATIONS_TOOL_ID =
  'platform.sig_events.ki_visualizations_validate';

/** The prompt asks for at most 12; the cap leaves room for a batch the agent is still trimming. */
const MAX_VISUALIZATIONS_PER_CALL = 30;
const MAX_FEATURE_IDS_PER_VISUALIZATION = 20;
const TOOL_EXECUTION_TIMEOUT_MS = 240_000;

const columnNameSchema = lazySchema(() => z.string().min(1).max(MAX_ID_LENGTH));

const candidateVisualizationSchema = lazySchema(() =>
  z.object({
    title: z.string().min(1).max(MAX_TITLE_LENGTH).describe('Short chart title.'),
    description: z
      .string()
      .max(MAX_TEXT_LENGTH)
      .describe('One sentence: the question the chart answers for someone watching this source.'),
    esql: z
      .string()
      .max(MAX_TEXT_LENGTH)
      .describe('The aggregated ES|QL query, starting with `FROM logs`.'),
    chart_type: z.enum(VISUALIZATION_CHART_TYPES).describe('How to draw the output.'),
    x: columnNameSchema
      .optional()
      .describe('Output column on the horizontal axis (date or keyword). Omit only for metric.'),
    y: z
      .array(columnNameSchema)
      .min(1)
      .max(MAX_VISUALIZATION_Y_COLUMNS)
      .describe('Numeric output columns to plot.'),
    breakdown: columnNameSchema
      .optional()
      .describe('Low-cardinality keyword output column that splits each measure into series.'),
    feature_ids: z
      .array(z.string().max(MAX_ID_LENGTH))
      .min(1)
      .max(MAX_FEATURE_IDS_PER_VISUALIZATION)
      .describe(
        'IDs of the features the chart is about, from platform_sig_events_ki_features_get. Unknown IDs are dropped; a chart with none is rejected.'
      ),
  })
);

const validateVisualizationsSchema = lazySchema(() =>
  z.object({
    slug: nightshiftSourceSlugField('Charts are validated against this source.'),
    visualizations: z
      .array(candidateVisualizationSchema)
      .max(MAX_VISUALIZATIONS_PER_CALL)
      .describe(
        'Complete chart batch. Resubmit the full repaired batch after errors, or pass an empty array to finish with no charts.'
      ),
  })
);

/**
 * Terminal tool of KI visualization generation. A batch is finalized only when every chart passes,
 * and only then does the result carry `finalized_visualizations`, which the runner persists.
 */
export const createValidateVisualizationsTool = ({
  getScopedClients,
  server,
  logger,
  telemetry,
}: {
  getScopedClients: GetScopedClients;
  server: Pick<SignificantEventsServer, 'security'>;
  logger: Logger;
  telemetry: EbtTelemetryClient;
}): BuiltinSkillBoundedTool<typeof validateVisualizationsSchema> => ({
  id: SIGNIFICANT_EVENTS_VALIDATE_VISUALIZATIONS_TOOL_ID,
  type: ToolType.builtin,
  description:
    'Validate and finalize a complete batch of charts for a source. Rewrites FROM to the source, checks feature links, runs each query over the last day with LIMIT 0, and checks that x, y and breakdown name output columns of chartable types. A batch is finalized only when every chart passes.',
  schema: validateVisualizationsSchema,
  handler: async ({ slug, visualizations }, context) => {
    try {
      await assertCanReadSignificantEvents({ request: context.request, server });

      const scopedClients = await getScopedClients({ request: context.request });
      const catalog = await loadSourceCatalog(scopedClients.sourcesClient);
      const [source] = resolveSourcesBySlugOrId(catalog, [slug]);
      // Features are read as the internal user, so check the caller's own data access first.
      await scopedClients.sourcesClient.assertReadable(source.id);

      if (visualizations.length === 0) {
        return {
          results: [
            {
              type: ToolResultType.other,
              data: {
                ...toSourceRef(source),
                visualizations: [],
                finalized: true,
                finalized_visualizations: [],
              },
            },
          ],
        };
      }

      const target = sourceToAnalysisTarget(source);
      const kiClient = await scopedClients.getKnowledgeIndicatorClient();
      const featureIds = [...new Set(visualizations.flatMap(({ feature_ids: ids }) => ids))];
      const { hits: features } = await kiClient.getFeatures(target.id, {
        featureIds,
        excludedType: [...QUERY_GENERATION_EXCLUDED_FEATURE_TYPES],
      });

      const deadline = timeoutSignal(TOOL_EXECUTION_TIMEOUT_MS);
      try {
        const { results, acceptedVisualizations } = await validateKIVisualizations({
          visualizations,
          features,
          targetSources: target.sources,
          esClient: scopedClients.streamDataEsClient,
          signal: AbortSignal.any([getRequestAbortSignal(context.request), deadline]),
          logger,
          timeoutMs: scopedClients.tuningConfig.query_validation_timeout_ms,
        });
        const finalized = results.every(({ valid }) => valid);

        return {
          results: [
            {
              type: ToolResultType.other,
              data: {
                ...toSourceRef(source),
                visualizations: results,
                finalized,
                ...(finalized ? { finalized_visualizations: acceptedVisualizations } : {}),
              },
            },
          ],
        };
      } finally {
        deadline.dispose();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      reportToolFailure({
        error,
        toolId: SIGNIFICANT_EVENTS_VALIDATE_VISUALIZATIONS_TOOL_ID,
        errorLogMessage: `KI visualization validation failed: ${message}`,
        errorLogLevel: 'warn',
        logger,
        telemetry,
        request: context.request,
        runContext: context.runContext,
      });
      return {
        results: [{ type: ToolResultType.error, data: { message } }],
      };
    }
  },
});
