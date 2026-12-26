/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, getPlaywrightTagsFor } from '@kbn/scout';
import type { RoleSessionCredentials } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { COMMON_HEADERS, CUSTOM_ROLES, getDataSetByIdApiPath } from '../fixtures';
import {
  createS3DataSource,
  deleteDataFederationResources,
  getUniqueName,
} from '../../shared/data_federation_api';

interface GetDataSetResponse {
  datasets: Array<{
    resource: string;
  }>;
}

apiTest.describe(
  'ES|QL Data Federation — creating a dataset under an existing name',
  {
    tag: [
      ...getPlaywrightTagsFor('stateful', 'classic', 'local'),
      ...getPlaywrightTagsFor('serverless', 'search', 'local'),
      ...getPlaywrightTagsFor('serverless', 'observability_complete', 'local'),
      ...getPlaywrightTagsFor('serverless', 'security_complete', 'local'),
    ],
  },
  () => {
    const dataSourceName = getUniqueName('scout-data-source');
    const dataSetName = getUniqueName('scout-dataset-conflict');
    const originalResource = 's3://scout-bucket/original/*.csv';
    let credentials: RoleSessionCredentials;

    apiTest.beforeAll(async ({ samlAuth, kbnClient }) => {
      credentials = await samlAuth.asInteractiveUser(CUSTOM_ROLES.data_set_manager);
      await createS3DataSource(kbnClient, dataSourceName, 'Scout create conflict source');
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      await deleteDataFederationResources(kbnClient, {
        dataSetNames: [dataSetName],
        dataSourceNames: [dataSourceName],
      });
    });

    apiTest(
      'creates a new name with create=true, then rejects it with 409 and keeps the dataset',
      async ({ apiClient }) => {
        const headers = { ...COMMON_HEADERS, ...credentials.cookieHeader };
        const createPath = `${getDataSetByIdApiPath(dataSetName)}?create=true`;

        const createResponse = await apiClient.put(createPath, {
          headers,
          body: {
            data_source: dataSourceName,
            resource: originalResource,
            settings: { format: 'csv' },
          },
          responseType: 'json',
        });
        expect(createResponse).toHaveStatusCode(200);

        const conflictResponse = await apiClient.put(createPath, {
          headers,
          body: {
            data_source: dataSourceName,
            resource: 's3://scout-bucket/replacement/*.csv',
            settings: { format: 'csv' },
          },
          responseType: 'json',
        });
        expect(conflictResponse).toHaveStatusCode(409);

        const getResponse = await apiClient.get(getDataSetByIdApiPath(dataSetName), {
          headers,
          responseType: 'json',
        });
        expect(getResponse).toHaveStatusCode(200);

        const {
          datasets: [savedDataSet],
        } = getResponse.body as GetDataSetResponse;
        expect(savedDataSet.resource).toBe(originalResource);
      }
    );
  }
);
