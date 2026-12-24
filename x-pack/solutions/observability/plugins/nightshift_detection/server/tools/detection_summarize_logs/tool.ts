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
import {
  fitGroundingResult,
  fitOutcomeSeriesToBudget,
} from '../../lib/grounding/fit_grounding_result';
import { resolveScope } from '../../lib/grounding/scope/resolve_scope';
import { groundingScopeSchema } from '../../lib/grounding/scope/scope_schema';
import { summarizeLogs } from '../../lib/grounding/summarize/summarize_logs';
import type { SummaryOutcome } from '../../lib/grounding/types';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';

/** In the protected `platform.nightshift` namespace, so only this plugin can register the id. */
export const DETECTION_SUMMARIZE_LOGS_TOOL_ID = 'platform.nightshift.detection_summarize_logs';

export const summarizeLogsInputSchema = lazySchema(() =>
  z.object({
    scope: groundingScopeSchema,
    field: z
      .string()
      .min(1)
      .max(GROUNDING_BOUNDS.max_name_length)
      .optional()
      .describe(
        "Text column to group. Omit to use the item's text filter or the first available of message and body.text."
      ),
  })
);

export type SummarizeLogsInput = z.infer<typeof summarizeLogsInputSchema>;

export type SummarizeLogsToolResult = SummaryOutcome;

const toResult = (data: SummarizeLogsToolResult) => {
  const fitted = fitGroundingResult(fitOutcomeSeriesToBudget(data));
  // A failed lines read that still holds the series is data the agent reads, not only a message.
  const holdsSeries = 'series' in fitted || 'series_error' in fitted;
  return {
    results: [
      fitted.status === 'error' && !holdsSeries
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

Returns total, time span, up to ${GROUNDING_BOUNDS.max_patterns} patterns (count, span, example with available service and correlation context, ref for row_refs) and up to ${GROUNDING_BOUNDS.max_summary_columns} populated columns from the newest ${GROUNDING_BOUNDS.column_discovery_rows} rows. columns_omitted counts unlisted names. columns groups names by the part before their first dot: a field is prefix.name, or just the name when prefix is empty. lines_without_field counts lines with no value in the grouped field, so no pattern covers them. Series digests have no refs. Examples without patterns do not establish frequency.`,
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
  handler: async ({ scope, field }, { attachments, request, spaceId, esClient, logger }) => {
    const resolved = await resolveScope(scope, {
      attachments,
      request,
      spaceId,
      getBuilder,
      esClient: esClient.asCurrentUser,
      logger,
    });
    if ('status' in resolved) return toResult(resolved);
    return toResult(
      await summarizeLogs({ scope: resolved, field, esClient: esClient.asCurrentUser, logger })
    );
  },
});
