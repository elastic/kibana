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
import { sampleLogs } from '../../lib/grounding/sample/sample_logs';
import { groundingFilterError, groundingScopeSchema } from '../../lib/grounding/scope/scope_schema';
import type { GroundingOutcome, SampledRows } from '../../lib/grounding/types';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';

/** In the protected `platform.nightshift` namespace, so only this plugin can register the id. */
export const DETECTION_SAMPLE_LOGS_TOOL_ID = 'platform.nightshift.detection_sample_logs';

export const sampleLogsInputSchema = lazySchema(() =>
  z.strictObject(
    {
      scope: groundingScopeSchema,
      fields: z
        .array(z.string().min(1).max(GROUNDING_BOUNDS.max_name_length))
        .min(1)
        .max(GROUNDING_BOUNDS.max_sample_fields)
        .optional()
        .describe(
          `Column names to read. Omit to discover up to ${GROUNDING_BOUNDS.max_sample_fields} populated fields per row, preferring those that tell the rows apart.`
        ),
      order: z
        .enum(['newest', 'oldest', 'both'])
        .default('newest')
        .describe('Use both to sample the earliest and latest matching rows, or choose one end.'),
    },
    { error: groundingFilterError }
  )
);

export type SampleLogsInput = z.infer<typeof sampleLogsInputSchema>;

export type SampleLogsToolResult = GroundingOutcome<SampledRows>;

const toResult = (data: SampleLogsToolResult) => {
  const fitted = fitGroundingResult(data);
  return {
    results: [
      fitted.status === 'error'
        ? createErrorResult({ message: fitted.reason })
        : createOtherResult(fitted),
    ],
  };
};

export const createDetectionSampleLogsTool = ({
  getBuilder,
  availability,
}: {
  /** The builder, available once the plugin has started. */
  getBuilder: () => DetectionCaseBuilder;
  availability?: ToolAvailabilityConfig;
}): BuiltinToolDefinition<typeof sampleLogsInputSchema> => ({
  id: DETECTION_SAMPLE_LOGS_TOOL_ID,
  availability,
  type: ToolType.builtin,
  description: `Read individual log rows. Use an evidence scope for the planned query or a source scope for filters over at most ${GROUNDING_BOUNDS.max_window_minutes} minutes. Put where inside the source scope and fields and order at the top level.

Returns up to ${GROUNDING_BOUNDS.max_sample_rows} rows with non-null values, @timestamp when available and a ref for row_refs. With order "both", rows alternate newest and oldest so the response budget can retain both ends. oldest_read_failed means only the newest end was read. truncated indicates omitted rows; fields_omitted indicates an incomplete field preview; unknown_fields lists requested names that do not exist. query and oldest_query show what ran; queries_omitted means the response budget left one out, and its rows' refs still come from it.`,
  tags: ['nightshift', 'detection'],
  schema: sampleLogsInputSchema,
  annotations: {
    title: 'Sample logs',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async (
    { scope, fields, order },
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
    return toResult(
      await sampleLogs({
        scope: resolved,
        fields,
        order,
        esClient: esClient.asCurrentUser,
        logger,
      })
    );
  },
});
