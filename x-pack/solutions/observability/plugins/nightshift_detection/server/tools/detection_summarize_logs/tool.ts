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
import { groundingScopeSchema } from '../../lib/grounding/scope/scope_schema';
import { readShorterHistory, summarizeLogs } from '../../lib/grounding/summarize/summarize_logs';
import type { SummaryOutcome } from '../../lib/grounding/types';
import type { DetectionCaseBuilder } from '../../lib/triager_case/detection_case_builder';

/** In the protected `platform.nightshift` namespace, so only this plugin can register the id. */
export const DETECTION_SUMMARIZE_LOGS_TOOL_ID = 'platform.nightshift.detection_summarize_logs';

export const summarizeLogsInputSchema = lazySchema(() =>
  z.strictObject(
    {
      scope: groundingScopeSchema.describe(
        'The evidence or source to summarize. For reach measurements, put both where and failing inside the source scope.'
      ),
      field: z
        .string()
        .min(1)
        .max(GROUNDING_BOUNDS.max_name_length)
        .optional()
        .describe(
          "Text column to group. Omit to use the item's text filter or the first available of message and body.text."
        ),
      history_days: z
        .number()
        .int()
        .min(1)
        .max(GROUNDING_BOUNDS.max_history_retry_days)
        .optional()
        .describe(
          'Only to retry the history of an evidence item that was not measured because it timed_out: whole days to read before the change. Returns the history alone; field is ignored.'
        ),
    },
    {
      error: (issue) =>
        issue.code === 'unrecognized_keys' && issue.keys.includes('failing')
          ? `Unexpected top-level input (${issue.keys.join(', ')}). Move failing inside the source scope, beside where.`
          : undefined,
    }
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
  description: `Summarize what a scope holds: how many lines, over what span, and which kinds of message.

Returns total, time span, up to ${GROUNDING_BOUNDS.max_patterns} patterns (count, span, example with available service and correlation context, ref for row_refs) and up to ${GROUNDING_BOUNDS.max_summary_columns} populated columns from the newest ${GROUNDING_BOUNDS.column_discovery_rows} rows. columns_omitted counts unlisted names. columns groups names by the part before their first dot: a field is prefix.name, or just the name when prefix is empty. lines_without_field counts lines with no value in the grouped field, so no pattern covers them. The series and history of an evidence item have no refs and come only when field is omitted. For a reach measurement, cite reach_ref, which refers to failing and total counted in the same query. A source scope also returns the query that ran, and reach_query when a different query counted failing and total; queries_omitted means the response budget left the query out, and the reach_query too when that still did not fit. An absent reach_query next to queries_omitted was therefore not returned, and a different query may have counted failing and total. The counts and refs still hold. Individual examples do not establish frequency.`,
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
    { scope, field, history_days: historyDays },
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
    if (historyDays !== undefined) {
      const history = await readShorterHistory({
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
