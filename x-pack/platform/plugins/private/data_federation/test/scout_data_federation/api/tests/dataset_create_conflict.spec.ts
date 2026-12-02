/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { apiTest, getPlaywrightTagsFor } from '@kbn/scout';
import type { RoleSessionCredentials } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  COMMON_HEADERS,
  CUSTOM_ROLES,
  getDataSetByIdApiPath,
  getDataSourceByIdApiPath,
} from '../fixtures';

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
    const dataSourceName = `scout-data-source-${randomUUID().slice(0, 8)}`;
    const dataSetName = `scout-dataset-conflict-${randomUUID().slice(0, 8)}`;
    const originalResource = 's3://scout-bucket/original/*.csv';
    let credentials: RoleSessionCredentials;

    apiTest.beforeAll(async ({ samlAuth, kbnClient }) => {
      credentials = await samlAuth.asInteractiveUser(CUSTOM_ROLES.data_set_manager);
      await kbnClient.request({
        method: 'PUT',
        path: getDataSourceByIdApiPath(dataSourceName),
        body: {
          type: 's3',
          description: 'Scout create conflict source',
          settings: {
            access_key: 'AKIAIOSFODNN7EXAMPLE',
            secret_key: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
          },
        },
      });
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      for (const path of [
        getDataSetByIdApiPath(dataSetName),
        getDataSourceByIdApiPath(dataSourceName),
      ]) {
        try {
          await kbnClient.request({ method: 'DELETE', path });
        } catch {
          // ignore cleanup errors
        }
      }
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
