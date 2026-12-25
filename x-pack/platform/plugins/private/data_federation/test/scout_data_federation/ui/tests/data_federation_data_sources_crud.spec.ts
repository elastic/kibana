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
  deleteDataFederationResources,
  getUniqueName,
  S3_ACCESS_KEY,
  S3_SECRET_KEY,
} from '../../shared/data_federation_api';

test.describe('ES|QL Data Federation — data sources CRUD', { tag: tags.deploymentAgnostic }, () => {
  let dataSourceName: string | undefined;

  test.afterAll(async ({ kbnClient }) => {
    await deleteDataFederationResources(kbnClient, { dataSourceNames: [dataSourceName] });
  });

  test('creates, edits, and deletes a data source', async ({ browserAuth, page, pageObjects }) => {
    const createdDataSourceName = getUniqueName('scout-data-source');
    dataSourceName = createdDataSourceName;
    const initialDescription = 'Scout data source (initial)';
    const updatedDescription = 'Scout data source (updated)';

    await browserAuth.loginWithCustomRole(CUSTOM_ROLES.data_federation_manager);

    await test.step('navigate to the Data Federation management app', async () => {
      await pageObjects.dataFederation.goto();

      await pageObjects.dataFederation.selectTab('Data sources');
      await expect(pageObjects.dataFederation.dataSourcesTable).toBeVisible();
    });

    await test.step('page has no accessibility violations', async () => {
      const { violations } = await page.checkA11y({ include: ['.kbnAppWrapper'] });
      expect(violations).toStrictEqual([]);
    });

    await test.step('create a new S3 data source', async () => {
      await pageObjects.dataFederation.createS3DataSource({
        name: createdDataSourceName,
        description: initialDescription,
        accessKey: S3_ACCESS_KEY,
        secretKey: S3_SECRET_KEY,
      });
    });

    const row = pageObjects.dataFederation.getDataSourceRow(createdDataSourceName);

    await test.step('new data source appears in the table', async () => {
      await expect(row).toBeVisible();
      await expect(row).toContainText(initialDescription);
    });

    await test.step('edit the data source description', async () => {
      await pageObjects.dataFederation.editDataSourceDescription({
        dataSourceName: createdDataSourceName,
        description: updatedDescription,
      });
      await expect(row).toContainText(updatedDescription);
    });

    await test.step('delete the data source', async () => {
      await pageObjects.dataFederation.deleteDataSource(createdDataSourceName);
    });
  });
});
