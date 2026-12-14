/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter, Logger } from '@kbn/core/server';
import { AI_INDEX_EXPORT_PATH, AI_INDEX_INTERNAL_API_VERSION } from '../../common/constants';
import type { AiIndexDataReadServiceApi } from '../ai_indices/data_read_service';
import { toSnapshotStream } from '../ai_indices/export';
import { startExportTelemetry, type ContextEngineAnalyticsService } from '../telemetry';
import type { GetAiIndexDataReadServiceParams } from '../types';
import { READ_SECURITY, handleReadError } from './ai_indices';
import { aiIndexIdParamsSchema, describeAiIndexQuerySchema } from './schemas/ai_indices_schema';
import { withContextEngineFeatureFlag } from './with_feature_flag';

/** Registers the internal route that returns one AI index, whole, as a gzip file. */
export const registerAiIndexExportRoute = ({
  router,
  logger,
  getAiIndexDataReadService,
  analyticsService,
}: {
  router: IRouter;
  logger: Logger;
  analyticsService: Pick<ContextEngineAnalyticsService, 'reportAiIndexExport'>;
  getAiIndexDataReadService: (params: GetAiIndexDataReadServiceParams) => AiIndexDataReadServiceApi;
}) => {
  router.versioned
    .get({
      path: AI_INDEX_EXPORT_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'Export an AI Index',
      description: [
        'Returns a whole AI Index as one gzip file, for a client that keeps a local copy of it.',
        'aifs, the CLI that mounts an AI Index as a folder of files, uses it to fill a mount on its first read: one request, not a page at a time through `_query`. The file holds what `_query` returns for the current user.',
        'The plugin README describes the file.',
      ].join('\n\n'),
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: aiIndexIdParamsSchema,
            query: describeAiIndexQuerySchema,
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const esClient = (await ctx.core).elasticsearch.client.asCurrentUser;
        const { aiIndexId } = request.params;
        const { user_id: userId } = request.query;
        const telemetry = startExportTelemetry({ analyticsService, aiIndexId });
        try {
          const snapshot = await getAiIndexDataReadService({ esClient, request }).export(
            aiIndexId,
            { userId }
          );
          return response.ok({
            body: telemetry.measure(snapshot, (counted) =>
              toSnapshotStream(aiIndexId, counted, logger)
            ),
            headers: {
              'content-type': 'application/gzip',
              'content-disposition': `attachment; filename="${aiIndexId}.ndjson.gz"`,
            },
          });
        } catch (error) {
          telemetry.failed(error);
          return handleReadError(error, response, logger);
        }
      })
    );
};
