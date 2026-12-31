/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { ToolType } from '@kbn/agent-builder-common';
import { createErrorResult, createOtherResult } from '@kbn/agent-builder-server';
import type { BuiltinToolDefinition, ToolAvailabilityConfig } from '@kbn/agent-builder-server';
import { GROUNDING_BOUNDS } from '../../lib/grounding/grounding_limits';
import { fitGroundingResult } from '../../lib/grounding/fit_grounding_result';
import { resolveScope } from '../../lib/grounding/scope/resolve_scope';
import { groundingFilterError, groundingScopeSchema } from '../../lib/grounding/scope/scope_schema';
import {
  groupLogs,
  readEvidenceHistory,
  summarizeLogs,
} from '../../lib/grounding/summarize/summarize_logs';
import type { SummaryOutcome } from '../../lib/grounding/types';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';

/** In the protected `platform.nightshift` namespace, so only this plugin can register the id. */
export const DETECTION_SUMMARIZE_LOGS_TOOL_ID = 'platform.nightshift.detection_summarize_logs';

export const summarizeLogsInputSchema = lazySchema(() =>
  z.strictObject(
    {
      scope: groundingScopeSchema,
      field: z
        .string()
        .min(1)
        .max(GROUNDING_BOUNDS.max_name_length)
        .optional()
        .describe(
          "Text column to group. Omit to use the item's text filter or the first available of message and body.text."
        ),
      group_by: z
        .array(z.string().min(1).max(GROUNDING_BOUNDS.max_name_length))
        .min(1)
        .max(2)
        .optional()
        .describe(
          'One or two distinct mapped columns for value counts instead of message patterns. Omit field and history_days.'
        ),
      history_days: z
        .number()
        .int()
        .min(1)
        .max(GROUNDING_BOUNDS.max_history_days)
        .optional()
        .describe(
          `Return only the hourly digest for 1 to ${GROUNDING_BOUNDS.max_history_days} whole days before the change. Pass history_days beside scope, e.g. {"scope":{"type":"evidence","detection_id":"...","evidence_id":"E1"},"history_days":${GROUNDING_BOUNDS.default_history_days}}. Requires planned history. Ignores field.`
        ),
    },
    { error: groundingFilterError }
  )
);

export type SummarizeLogsInput = z.infer<typeof summarizeLogsInputSchema>;

export type SummarizeLogsToolResult = SummaryOutcome;

const toResult = (data: SummarizeLogsToolResult) => {
  const fitted = fitGroundingResult(data);
  // Retain any side reads when the lines query fails.
  const holdsSideRead = 'series' in fitted || 'series_error' in fitted || 'history' in fitted;
  return {
    results: [
      fitted.status === 'error' && !holdsSideRead
        ? createErrorResult({ message: fitted.reason })
        : createOtherResult(fitted),
    ],
  };
};

export const createDetectionSummarizeLogsTool = ({
  getBuilder,
  availability,
}: {
  /** The builder, available once the plugin has started. */
  getBuilder: () => DetectionCaseBuilder;
  availability?: ToolAvailabilityConfig;
}): BuiltinToolDefinition<typeof summarizeLogsInputSchema> => ({
  id: DETECTION_SUMMARIZE_LOGS_TOOL_ID,
  availability,
  type: ToolType.builtin,
  description: `Summarize log counts, time span and message patterns. Use an evidence scope for the planned query or a source scope for filters over at most ${GROUNDING_BOUNDS.max_window_minutes} minutes. Put where and optional failing inside the source scope.

With group_by beside scope, returns only the top ${GROUNDING_BOUNDS.max_groups} groups by row count. Each ref covers values in field order (null for missing), count and optional failing. Groups can overlap for multivalued columns. truncated means some groups were omitted. Otherwise returns total, time span, up to ${GROUNDING_BOUNDS.max_patterns} patterns (count, span, example with available service and correlation context, ref for row_refs) and up to ${GROUNDING_BOUNDS.max_summary_columns} populated columns from the newest ${GROUNDING_BOUNDS.column_discovery_rows} rows. columns_omitted counts unlisted names. columns groups names by the part before their first dot: a field is prefix.name, or just the name when prefix is empty. lines_without_field counts lines with no value in the grouped field, so no pattern covers them. The series and history of an evidence item have no refs and come only when field is omitted. For a reach measurement, cite reach_ref, which refers to failing and total counted in the same query. A source scope also returns the query that ran, and reach_query when a different query counted failing and total; queries_omitted means the response budget left the query out, and the reach_query too when that still did not fit. An absent reach_query next to queries_omitted was therefore not returned, and a different query may have counted failing and total. The counts and refs still hold. Individual examples do not establish frequency.`,
  tags: ['nightshift', 'detection'],
  schema: summarizeLogsInputSchema,
  annotations: {
    title: 'Summarize logs',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async (
    { scope, field, group_by: groupBy, history_days: historyDays },
    { attachments, request, spaceId, esClient, logger }
  ) => {
    const resolved = await resolveScope(scope, {
      attachments,
      request,
      spaceId,
      getBuilder,
      esClient: esClient.asCurrentUser,
      logger,
    });
    if ('status' in resolved) return toResult(resolved);
    if (groupBy) {
      if (
        field !== undefined ||
        historyDays !== undefined ||
        new Set(groupBy).size !== groupBy.length
      ) {
        return toResult({
          status: 'error',
          reason: 'Use distinct group_by fields without field or history_days.',
        });
      }
      const grouped = await groupLogs({
        scope: resolved,
        fields: groupBy,
        esClient: esClient.asCurrentUser,
        logger,
      });
      return grouped.status === 'found'
        ? { results: [createOtherResult(grouped)] }
        : toResult(grouped);
    }
    if (historyDays !== undefined) {
      const history = await readEvidenceHistory({
        scope: resolved,
        days: historyDays,
        esClient: esClient.asCurrentUser,
        logger,
      });
      return { results: [createOtherResult(history)] };
    }
    return toResult(
      await summarizeLogs({ scope: resolved, field, esClient: esClient.asCurrentUser, logger })
    );
  },
});
