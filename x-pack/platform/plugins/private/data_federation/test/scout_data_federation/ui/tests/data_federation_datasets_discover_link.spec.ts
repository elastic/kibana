/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import { tags } from '@kbn/scout';
import { test, CUSTOM_ROLES } from '../fixtures';
import {
  createS3DataSource,
  deleteDataFederationResources,
  getUniqueName,
  putDataSet,
} from '../../shared/data_federation_api';

const DISCOVER_BUTTON_NAME = 'Open in Discover';

test.describe(
  'ES|QL Data Federation — dataset Discover link',
  { tag: tags.deploymentAgnostic },
  () => {
    const dataSourceName = getUniqueName('scout-data-source');
    const dataSetName = getUniqueName('scout-dataset-discover');

    test.beforeAll(async ({ kbnClient }) => {
      await createS3DataSource(kbnClient, dataSourceName, 'Scout Discover link source');
      await putDataSet(kbnClient, dataSetName, {
        data_source: dataSourceName,
        resource: 's3://scout-bucket/path/**/*.parquet',
        settings: { format: 'parquet' },
      });
    });

    test.afterAll(async ({ kbnClient }) => {
      await deleteDataFederationResources(kbnClient, {
        dataSetNames: [dataSetName],
        dataSourceNames: [dataSourceName],
      });
    });

    test('opens the dataset in Discover with an ES|QL query', async ({
      browserAuth,
      page,
      pageObjects,
    }) => {
      const expectedQuery = `FROM ${dataSetName}`;
      await browserAuth.loginWithCustomRole(CUSTOM_ROLES.data_federation_manager_with_discover);
      await pageObjects.dataFederation.goto();
      await pageObjects.dataFederation.selectTab('Datasets');
      await pageObjects.dataFederation.filterDataSets(dataSetName);

      const discoverButton = pageObjects.dataFederation
        .getDataSetRow(dataSetName)
        .getByRole('button', { name: DISCOVER_BUTTON_NAME });
      await expect(discoverButton).toBeVisible();

      await discoverButton.click();
      await expect(page).toHaveURL(/\/app\/discover/);
      await expect(page.testSubj.locator('ESQLEditor')).toBeVisible();
      await expect.poll(() => pageObjects.discover.getEsqlQueryValue()).toBe(expectedQuery);
    });

    test('hides the Discover action without Discover access', async ({
      browserAuth,
      pageObjects,
    }) => {
      await browserAuth.loginWithCustomRole(CUSTOM_ROLES.data_federation_manager);
      await pageObjects.dataFederation.goto();
      await pageObjects.dataFederation.selectTab('Datasets');
      await pageObjects.dataFederation.filterDataSets(dataSetName);

      const row = pageObjects.dataFederation.getDataSetRow(dataSetName);
      await expect(row).toBeVisible();
      await expect(row.getByRole('button', { name: DISCOVER_BUTTON_NAME })).toBeHidden();
    });
  }
);
