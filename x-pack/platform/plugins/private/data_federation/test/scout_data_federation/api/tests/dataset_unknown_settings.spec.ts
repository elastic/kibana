/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout';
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
    settings?: Record<string, unknown>;
  }>;
}

apiTest.describe(
  'ES|QL Data Federation — dataset settings not defined in the Kibana schema',
  { tag: tags.deploymentAgnostic },
  () => {
    const dataSourceName = getUniqueName('scout-data-source');
    const dataSetName = getUniqueName('scout-dataset-multiline');
    const invalidDataSetName = getUniqueName('scout-dataset-invalid-format');
    let credentials: RoleSessionCredentials;

    apiTest.beforeAll(async ({ samlAuth, kbnClient }) => {
      credentials = await samlAuth.asInteractiveUser(CUSTOM_ROLES.data_set_manager);
      await createS3DataSource(kbnClient, dataSourceName, 'Scout unknown settings source');
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      await deleteDataFederationResources(kbnClient, {
        dataSetNames: [dataSetName],
        dataSourceNames: [dataSourceName],
      });
    });

    apiTest(
      'creates a dataset with an unknown setting and returns it on get',
      async ({ apiClient }) => {
        const headers = { ...COMMON_HEADERS, ...credentials.cookieHeader };

        const createResponse = await apiClient.put(getDataSetByIdApiPath(dataSetName), {
          headers,
          body: {
            data_source: dataSourceName,
            resource: 's3://scout-bucket/path/**/*.csv',
            settings: { format: 'csv', multiline_fields: true },
          },
          responseType: 'json',
        });
        expect(createResponse).toHaveStatusCode(200);

        const getResponse = await apiClient.get(getDataSetByIdApiPath(dataSetName), {
          headers,
          responseType: 'json',
        });
        expect(getResponse).toHaveStatusCode(200);

        const {
          datasets: [savedDataSet],
        } = getResponse.body as GetDataSetResponse;
        expect(savedDataSet.settings).toMatchObject({ format: 'csv', multiline_fields: true });
      }
    );

    apiTest('rejects invalid values for settings Kibana defines', async ({ apiClient }) => {
      const response = await apiClient.put(getDataSetByIdApiPath(invalidDataSetName), {
        headers: { ...COMMON_HEADERS, ...credentials.cookieHeader },
        body: {
          data_source: dataSourceName,
          resource: 's3://scout-bucket/path/**/*.csv',
          settings: { format: 'not-a-format', multiline_fields: true },
        },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(400);
      expect(response.body.message).toContain('[request body.settings.format]');
    });
  }
);
