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
} from '../../shared/data_federation_api';

test.describe('ES|QL Data Federation — datasets CRUD', { tag: tags.deploymentAgnostic }, () => {
  let dataSourceName: string | undefined;
  let dataSetName: string | undefined;

  test.afterAll(async ({ kbnClient }) => {
    await deleteDataFederationResources(kbnClient, {
      dataSetNames: [dataSetName],
      dataSourceNames: [dataSourceName],
    });
  });

  test('creates, edits, and deletes a data set', async ({
    browserAuth,
    kbnClient,
    page,
    pageObjects,
  }) => {
    const createdDataSourceName = getUniqueName('scout-data-source');
    const createdDataSetName = getUniqueName('scout-dataset');
    dataSourceName = createdDataSourceName;
    dataSetName = createdDataSetName;
    const initialResource = 's3://scout-bucket/path/**/*.parquet';
    const updatedResource = 's3://scout-bucket/updated/**/*.parquet';

    await browserAuth.loginWithCustomRole(CUSTOM_ROLES.data_federation_manager);

    await test.step('ensure a data source exists (setup)', async () => {
      await createS3DataSource(kbnClient, createdDataSourceName, 'Scout dataset CRUD source');
    });

    await test.step('navigate to the Data Federation management app and ensure the data sets tab is selected', async () => {
      await pageObjects.dataFederation.goto();

      await pageObjects.dataFederation.selectTab('Datasets');
      await expect(pageObjects.dataFederation.dataSetsTable).toBeVisible();
    });

    await test.step('page has no accessibility violations', async () => {
      const { violations } = await page.checkA11y({ include: ['.kbnAppWrapper'] });
      expect(violations).toStrictEqual([]);
    });

    await test.step('create a dataset', async () => {
      await pageObjects.dataFederation.createDataSet({
        dataSourceName: createdDataSourceName,
        name: createdDataSetName,
        resource: initialResource,
        format: 'parquet',
      });
    });

    const row = pageObjects.dataFederation.getDataSetRow(createdDataSetName);

    await test.step('dataset appears in the table', async () => {
      await expect(row).toBeVisible();
      await expect(row).toContainText(createdDataSourceName);
      await expect(row).toContainText(initialResource);
    });

    await test.step('edit the dataset resource', async () => {
      await pageObjects.dataFederation.editDataSetResource({
        dataSetName: createdDataSetName,
        resource: updatedResource,
      });
      await expect(row).toContainText(updatedResource);
    });

    await test.step('delete the dataset', async () => {
      await pageObjects.dataFederation.deleteDataSet(createdDataSetName);
    });
  });
});
