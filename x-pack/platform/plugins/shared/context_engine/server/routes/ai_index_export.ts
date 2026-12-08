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
import type { GetAiIndexDataReadServiceParams } from '../types';
import { READ_SECURITY, handleReadError } from './ai_indices';
import { aiIndexIdParamsSchema, describeAiIndexQuerySchema } from './schemas/ai_indices_schema';
import { withContextEngineFeatureFlag } from './with_feature_flag';

/** Registers the internal route that returns one AI index, whole, as a gzip file. */
export const registerAiIndexExportRoute = ({
  router,
  logger,
  getAiIndexDataReadService,
}: {
  router: IRouter;
  logger: Logger;
  getAiIndexDataReadService: (params: GetAiIndexDataReadServiceParams) => AiIndexDataReadServiceApi;
}) => {
  router.versioned
    .get({
      path: AI_INDEX_EXPORT_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'Export an AI Index',
      description: [
        'Returns every live Knowledge Indicator of an AI Index as one gzip file, for a client that keeps a local copy. The file holds what a query of the AI Index returns: the latest revision of each Knowledge Indicator that is active and has not expired, in the current space.',
        'Unpacked, the file is NDJSON. The first line is `{"snapshot":{"format","ai_index","as_of"}}`. Each line after it is one Knowledge Indicator with its `id`, `type`, `title`, `description`, `tags`, `content` and `updated_at`, in `id` order; a field it lacks is left out. The last line is `{"end":{"items"}}` with the number of Knowledge Indicators written. A file without that last line is incomplete and must be discarded.',
        'The export is not one moment in time. Every change made before `as_of` is in it; a Knowledge Indicator that changes while the export streams may be in its old or its new form. To catch up, query the AI Index for Knowledge Indicators whose `updated_at` is at or after `as_of`.',
        'The API reads data as the current user. A caller who cannot read the backing indices gets a 403 response. When `user_id` is given, the export is limited to documents with that `user_id` or no `user_id`.',
        'The file format is not a public contract. A reader checks `format` in the first line and does not use a file in a format it does not know.',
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
        try {
          const snapshot = await getAiIndexDataReadService({ esClient, request }).export(
            aiIndexId,
            { userId }
          );
          return response.ok({
            body: toSnapshotStream(aiIndexId, snapshot),
            headers: {
              'content-type': 'application/gzip',
              'content-disposition': `attachment; filename="${aiIndexId}.ndjson.gz"`,
            },
          });
        } catch (error) {
          return handleReadError(error, response, logger);
        }
      })
    );
};
