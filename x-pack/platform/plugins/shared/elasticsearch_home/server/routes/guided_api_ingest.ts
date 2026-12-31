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

const toResponseStatusCode = (esStatus?: number): number =>
  esStatus === undefined || esStatus === 401 ? 500 : esStatus;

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
        const indexExists = await client.indices.exists({ index: indexName });
        if (!indexExists) {
          await client.indices.create({ index: indexName, mappings });
        }

        // Fixed IDs make each run reset the example documents to the original.
        const result = await client.bulk({
          index: indexName,
          refresh: 'wait_for',
          operations: documents.flatMap(({ id, source }) => [{ index: { _id: id } }, source]),
        });

        if (result.errors) {
          const failedItem = result.items.find(({ index }) => index?.error)?.index;
          const reason = failedItem?.error?.reason ?? 'Failed to index the example documents';
          logger.warn(`Guided API example bulk reported item errors for ${indexName}: ${reason}`);
          return response.customError({
            statusCode: toResponseStatusCode(failedItem?.status),
            body: { message: reason },
          });
        }

        return response.ok({ body: { indexName } });
      } catch (error) {
        logger.warn(`Failed to load the guided API example ${indexName}: ${error.message}`);
        return response.customError({
          statusCode: toResponseStatusCode(error.statusCode),
          body: { message: error.message || 'Failed to load the example' },
        });
      }
    }
  );
};
