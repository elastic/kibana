/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter, Logger } from '@kbn/core/server';
import { AuthzDisabled } from '@kbn/core-security-server';
import { GUIDED_API_INGEST_PATH } from '../../common/constants';
import { GUIDED_API_SAMPLE_DATA } from '../../common/guided_api_sample_data';

export const registerGuidedApiIngestRoute = (router: IRouter, logger: Logger) => {
  router.post(
    {
      path: GUIDED_API_INGEST_PATH,
      validate: false,
      security: {
        authz: AuthzDisabled.delegateToESClient,
      },
    },
    async (context, _request, response) => {
      const { indexName, mappings, documents } = GUIDED_API_SAMPLE_DATA.generate;

      try {
        const client = (await context.core).elasticsearch.client.asCurrentUser;
        if (await client.indices.exists({ index: indexName })) {
          const { [indexName]: existingIndex } = await client.indices.getMapping({
            index: indexName,
          });
          const properties = existingIndex?.mappings.properties;
          if (
            properties?.semantic_content?.type !== 'semantic_text' ||
            properties?.content?.type !== 'text'
          ) {
            return response.conflict({
              body: {
                message: `An index named ${indexName} already exists with different mappings. Delete it, then run the example again.`,
              },
            });
          }
        } else {
          await client.indices.create({ index: indexName, mappings });
        }

        const { count } = await client.count({ index: indexName });
        if (count >= documents.length) {
          return response.ok({ body: { indexName } });
        }

        // Fixed IDs make a retry after a partial load replace documents instead of duplicating them.
        const result = await client.bulk({
          index: indexName,
          refresh: 'wait_for',
          operations: documents.flatMap(({ id, source }) => [{ index: { _id: id } }, source]),
        });

        if (result.errors) {
          const reason =
            result.items.find(({ index }) => index?.error)?.index?.error?.reason ??
            'Failed to index the example documents';
          logger.warn(`Guided API example bulk reported item errors for ${indexName}: ${reason}`);
          return response.customError({ statusCode: 400, body: { message: reason } });
        }

        return response.ok({ body: { indexName } });
      } catch (error) {
        logger.warn(`Failed to load the guided API example ${indexName}: ${error.message}`);
        return response.customError({
          statusCode: error.statusCode ?? 500,
          body: { message: error.message || 'Failed to load the example' },
        });
      }
    }
  );
};
