/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, boundedString, lazySchema } from '@kbn/zod/v4';
import type {
  DataStreamDocsStat,
  FailedDocsDetails,
  FailedDocsErrorsResponse,
} from '../../../../common/api_types';
import { rangeSchema, typesSchema } from '../../../types/default_api_types';
import { createDatasetQualityServerRoute } from '../../create_datasets_quality_server_route';
import { getFailedDocsPaginated } from './get_failed_docs';
import { getFailedDocsDetails } from './get_failed_docs_details';
import { getFailedDocsErrors } from './get_failed_docs_errors';

const failedDocsRoute = createDatasetQualityServerRoute({
  endpoint: 'GET /internal/dataset_quality/data_streams/failed_docs',
  params: lazySchema(() =>
    z.object({
      query: rangeSchema.extend({
        types: typesSchema,
        datasetQuery: boundedString({ maxLength: 1024 }).optional(),
      }),
    })
  ),
  options: {
    tags: [],
  },
  security: {
    authz: {
      enabled: false,
      reason:
        'This API delegates security to the currently logged in user and their Elasticsearch permissions.',
    },
  },
  async handler(resources): Promise<{
    failedDocs: DataStreamDocsStat[];
  }> {
    const { context, params, logger } = resources;
    const coreContext = await context.core;

    const esClient = coreContext.elasticsearch.client.asCurrentUser;

    try {
      const failedDocs = await getFailedDocsPaginated({
        esClient,
        ...params.query,
      });

      return {
        failedDocs,
      };
    } catch (e) {
      logger.error(`Failed to get failed docs: ${e}`);

      return {
        failedDocs: [],
      };
    }
  },
});

const failedDocsDetailsRoute = createDatasetQualityServerRoute({
  endpoint: 'GET /internal/dataset_quality/data_streams/{dataStream}/failed_docs',
  params: lazySchema(() =>
    z.object({
      path: z.object({
        dataStream: boundedString({ maxLength: 512 }),
      }),
      query: rangeSchema,
    })
  ),
  options: {
    tags: [],
  },
  security: {
    authz: {
      enabled: false,
      reason:
        'This API delegates security to the currently logged in user and their Elasticsearch permissions.',
    },
  },
  async handler(resources): Promise<FailedDocsDetails> {
    const { context, params } = resources;
    const coreContext = await context.core;
    const { dataStream } = params.path;

    const esClient = coreContext.elasticsearch.client.asCurrentUser;

    return await getFailedDocsDetails({
      esClient,
      dataStream,
      ...params.query,
    });
  },
});

const failedDocsErrorsRoute = createDatasetQualityServerRoute({
  endpoint: 'GET /internal/dataset_quality/data_streams/{dataStream}/failed_docs/errors',
  params: lazySchema(() =>
    z.object({
      path: z.object({
        dataStream: boundedString({ maxLength: 512 }),
      }),
      query: rangeSchema,
    })
  ),
  options: {
    tags: [],
  },
  security: {
    authz: {
      enabled: false,
      reason:
        'This API delegates security to the currently logged in user and their Elasticsearch permissions.',
    },
  },
  async handler(resources): Promise<FailedDocsErrorsResponse> {
    const { context, params } = resources;
    const coreContext = await context.core;
    const esClient = coreContext.elasticsearch.client.asCurrentUser;

    return await getFailedDocsErrors({
      esClient,
      dataStream: params.path.dataStream,
      ...params.query,
    });
  },
});

export const failedDocsRouteRepository = {
  ...failedDocsRoute,
  ...failedDocsDetailsRoute,
  ...failedDocsErrorsRoute,
};
