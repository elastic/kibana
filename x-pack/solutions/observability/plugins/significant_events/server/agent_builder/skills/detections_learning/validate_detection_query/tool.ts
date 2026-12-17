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
import { MAX_TEXT_LENGTH } from '@kbn/significant-events-schema';
import { timeoutSignal } from '@kbn/std';
import { lazySchema, z } from '@kbn/zod/v4';
import { DETECTIONS_LEARNING_VALIDATE_TOOL_ID } from '../../../../../common/constants';
import type { GetScopedClients } from '../../../../routes/types';
import { assertCanReadSignificantEvents } from '../../../../routes/utils/assert_can_manage_significant_events';
import { getRequestAbortSignal } from '../../../../routes/utils/get_request_abort_signal';
import type { SignificantEventsServer } from '../../../../types';
import type { EbtTelemetryClient } from '../../../../lib/telemetry/ebt';
import { reportToolFailure } from '../../../tools/tool_failure';
import { EsqlQueryValidationError } from '../../../../lib/significant_events/validate_esql_query';
import { validateDetectionEsql } from '../../../../lib/detections_learning/validate_detection_esql';
import {
  assertSourceEnabled,
  loadSourceCatalog,
  resolveSourcesBySlugOrId,
  toSourceRef,
} from '../../../utils/resolve_source_slugs';

const TOOL_EXECUTION_TIMEOUT_MS = 60_000;

const validateDetectionQuerySchema = lazySchema(() =>
  z.object({
    slug: nightshiftSourceSlugField('The query is validated against this Nightshift source.'),
    esql: z
      .string()
      .min(1)
      .max(MAX_TEXT_LENGTH)
      .describe('ES|QL detection query. FROM must be the source view.'),
  })
);

export const createValidateDetectionQueryTool = ({
  getScopedClients,
  server,
  logger,
  telemetry,
}: {
  getScopedClients: GetScopedClients;
  server: Pick<SignificantEventsServer, 'security'>;
  logger: Logger;
  telemetry: EbtTelemetryClient;
}): BuiltinSkillBoundedTool<typeof validateDetectionQuerySchema> => {
  return {
    id: DETECTIONS_LEARNING_VALIDATE_TOOL_ID,
    type: ToolType.builtin,
    description:
      'Validate one ES|QL detection query against a Nightshift source. Checks parsing, requires FROM to be the source view, rejects over-broad predicates, and executes the query with LIMIT 0. Does not save the query.',
    schema: validateDetectionQuerySchema,
    handler: async ({ slug, esql }, context) => {
      try {
        await assertCanReadSignificantEvents({ request: context.request, server });
        const scopedClients = await getScopedClients({ request: context.request });
        const catalog = await loadSourceCatalog(scopedClients.sourcesClient);
        const [source] = resolveSourcesBySlugOrId(catalog, [slug]);
        assertSourceEnabled(source);
        await scopedClients.sourcesClient.assertReadable(source.id);

        const deadline = timeoutSignal(TOOL_EXECUTION_TIMEOUT_MS);
        try {
          const signal = AbortSignal.any([getRequestAbortSignal(context.request), deadline]);
          await validateDetectionEsql({
            esqlQuery: esql,
            viewName: source.view_name,
            esClient: scopedClients.streamDataEsClient,
            signal,
            requestTimeoutMs: scopedClients.tuningConfig.query_validation_timeout_ms,
          });
        } finally {
          deadline.dispose();
        }

        return {
          results: [
            {
              type: ToolResultType.other,
              data: { ...toSourceRef(source), valid: true },
            },
          ],
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!(error instanceof EsqlQueryValidationError)) {
          reportToolFailure({
            error,
            toolId: DETECTIONS_LEARNING_VALIDATE_TOOL_ID,
            errorLogMessage: `Detection query validation failed: ${message}`,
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
