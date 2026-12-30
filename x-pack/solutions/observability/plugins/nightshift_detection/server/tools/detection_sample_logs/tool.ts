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
import { groundingScopeSchema } from '../../lib/grounding/scope/scope_schema';
import type { GroundingOutcome, SampledRows } from '../../lib/grounding/types';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';

/** In the protected `platform.nightshift` namespace, so only this plugin can register the id. */
export const DETECTION_SAMPLE_LOGS_TOOL_ID = 'platform.nightshift.detection_sample_logs';

export const sampleLogsInputSchema = lazySchema(() =>
  z.object({
    scope: groundingScopeSchema,
    fields: z
      .array(z.string().min(1).max(GROUNDING_BOUNDS.max_name_length))
      .min(1)
      .max(GROUNDING_BOUNDS.max_sample_fields)
      .optional()
      .describe(
        `Column names to read. Omit to discover up to ${GROUNDING_BOUNDS.max_sample_fields} populated fields per row, preferring those that vary.`
      ),
    order: z
      .enum(['newest', 'oldest'])
      .default('newest')
      .describe('Which end of the time window to sample first.'),
  })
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
  description: `Read individual log rows when a summary lacks evidence needed for a decision.

Returns up to ${GROUNDING_BOUNDS.max_sample_rows} rows with non-null values, @timestamp when available and a ref for row_refs. truncated indicates omitted rows; fields_omitted indicates an incomplete field preview.`,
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
