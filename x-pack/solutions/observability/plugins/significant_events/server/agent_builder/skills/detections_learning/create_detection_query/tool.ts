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
  HIGH_SEVERITY_THRESHOLD,
  MAX_ID_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_TITLE_LENGTH,
} from '@kbn/significant-events-schema';
import { timeoutSignal } from '@kbn/std';
import { isoDateTime, lazySchema, z } from '@kbn/zod/v4';
import { DETECTIONS_LEARNING_CREATE_TOOL_ID } from '../../../../../common/constants';
import type { GetScopedClients } from '../../../../routes/types';
import { assertCanManageSignificantEvents } from '../../../../routes/utils/assert_can_manage_significant_events';
import { assertSignificantEventsAccess } from '../../../../routes/utils/assert_significant_events_access';
import { getRequestAbortSignal } from '../../../../routes/utils/get_request_abort_signal';
import type { SignificantEventsServer } from '../../../../types';
import type { EbtTelemetryClient } from '../../../../lib/telemetry/ebt';
import { reportToolFailure } from '../../../tools/tool_failure';
import {
  createDetectionQuery,
  DetectionQueryRejectedError,
} from '../../../../lib/detections_learning/create_detection_query';
import {
  assertSourceEnabled,
  loadSourceCatalog,
  resolveSourcesBySlugOrId,
  toSourceRef,
} from '../../../utils/resolve_source_slugs';

const TOOL_EXECUTION_TIMEOUT_MS = 60_000;

const createDetectionQuerySchema = lazySchema(() =>
  z.object({
    slug: nightshiftSourceSlugField('The query is saved on this Nightshift source.'),
    title: z.string().min(1).max(MAX_TITLE_LENGTH).describe('Short name for the detection query.'),
    description: z
      .string()
      .max(MAX_TEXT_LENGTH)
      .default('')
      .describe('What the query detects and why it would have caught this investigation earlier.'),
    esql: z
      .string()
      .min(1)
      .max(MAX_TEXT_LENGTH)
      .describe('ES|QL detection query. FROM must be the source view. Validate it before saving.'),
    severity_score: z
      .number()
      .min(HIGH_SEVERITY_THRESHOLD)
      .max(100)
      .describe(
        `Severity from ${HIGH_SEVERITY_THRESHOLD} (high) to 100 (critical). Lower scores are refused.`
      ),
    evidence: z
      .array(z.string().max(MAX_TEXT_LENGTH))
      .max(20)
      .optional()
      .describe('Short evidence from the investigation that this query would have matched.'),
    id: z
      .string()
      .max(MAX_ID_LENGTH)
      .optional()
      .describe('Optional id. A uuid is assigned when omitted.'),
    expires_at: isoDateTime().optional().describe('Optional expiry timestamp.'),
  })
);

export const createCreateDetectionQueryTool = ({
  getScopedClients,
  server,
  logger,
  telemetry,
}: {
  getScopedClients: GetScopedClients;
  server: SignificantEventsServer;
  logger: Logger;
  telemetry: EbtTelemetryClient;
}): BuiltinSkillBoundedTool<typeof createDetectionQuerySchema> => {
  return {
    id: DETECTIONS_LEARNING_CREATE_TOOL_ID,
    type: ToolType.builtin,
    description:
      'Validate and save one ES|QL detection query as a knowledge indicator. A filter-only MATCH query is also installed as a detection rule. A STATS query is stored without a rule. Refuses severity below 60. Does not ask the user to confirm.',
    schema: createDetectionQuerySchema,
    handler: async (
      {
        slug,
        title,
        description,
        esql,
        severity_score: severityScore,
        evidence,
        id,
        expires_at: expiresAt,
      },
      context
    ) => {
      try {
        const scopedClients = await getScopedClients({ request: context.request });
        await assertSignificantEventsAccess({
          server,
          licensing: scopedClients.licensing,
        });
        await assertCanManageSignificantEvents({ request: context.request, server });
        const catalog = await loadSourceCatalog(scopedClients.sourcesClient);
        const [source] = resolveSourcesBySlugOrId(catalog, [slug]);
        assertSourceEnabled(source);

        const deadline = timeoutSignal(TOOL_EXECUTION_TIMEOUT_MS);
        try {
          const signal = AbortSignal.any([getRequestAbortSignal(context.request), deadline]);
          const kiClient = await scopedClients.getKnowledgeIndicatorClient(source);
          const saved = await createDetectionQuery({
            kiClient,
            source,
            esClient: scopedClients.streamDataEsClient,
            signal,
            requestTimeoutMs: scopedClients.tuningConfig.query_validation_timeout_ms,
            queryInput: {
              id,
              title,
              description,
              esql,
              severity_score: severityScore,
              evidence,
              expires_at: expiresAt,
            },
          });
          return {
            results: [
              {
                type: ToolResultType.other,
                data: {
                  ...toSourceRef(source),
                  query: saved,
                  acknowledged: true,
                },
              },
            ],
          };
        } finally {
          deadline.dispose();
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!(error instanceof DetectionQueryRejectedError)) {
          reportToolFailure({
            error,
            toolId: DETECTIONS_LEARNING_CREATE_TOOL_ID,
            errorLogMessage: `Detection query create failed: ${message}`,
            errorLogLevel: 'warn',
            logger,
            telemetry,
            request: context.request,
            runContext: context.runContext,
          });
        }
        return {
          results: [{ type: ToolResultType.error, data: { message } }],
        };
      }
    },
  };
};
