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
  getDataSet,
  getUniqueName,
  putDataSet,
} from '../../shared/data_federation_api';

interface SavedDataSet {
  description?: string;
  settings?: Record<string, unknown>;
}

test.describe(
  'ES|QL Data Federation — dataset settings not defined in the Kibana schema',
  { tag: tags.deploymentAgnostic },
  () => {
    const dataSourceName = getUniqueName('scout-data-source');
    const dataSetName = getUniqueName('scout-dataset-multiline');

    test.afterAll(async ({ kbnClient }) => {
      await deleteDataFederationResources(kbnClient, {
        dataSetNames: [dataSetName],
        dataSourceNames: [dataSourceName],
      });
    });

    test('preserves multiline_fields when the description is edited', async ({
      browserAuth,
      kbnClient,
      page,
      pageObjects,
    }) => {
      const updatedDescription = 'Updated in the edit wizard';

      await test.step('create a data source and a CSV dataset with multiline_fields (setup)', async () => {
        await createS3DataSource(kbnClient, dataSourceName, 'Scout unknown settings source');
        await putDataSet(kbnClient, dataSetName, {
          data_source: dataSourceName,
          resource: 's3://scout-bucket/path/**/*.csv',
          description: 'Initial description',
          settings: { format: 'csv', multiline_fields: true },
        });
      });

      await browserAuth.loginWithCustomRole(CUSTOM_ROLES.data_federation_manager);

      await test.step('open the dataset in the edit wizard', async () => {
        await pageObjects.dataFederation.goto();
        await pageObjects.dataFederation.selectTab('Datasets');
        await expect(pageObjects.dataFederation.getDataSetRow(dataSetName)).toBeVisible();
        await pageObjects.dataFederation.openEditDataSetWizard(dataSetName);
      });

      await test.step('update only the description and save', async () => {
        await page.getByTestId('createDatasetDescription').fill(updatedDescription);
        await pageObjects.dataFederation.saveDatasetWizardFromDetailsStep();
      });

      await test.step('the description is updated and multiline_fields is preserved', async () => {
        const savedDataSet = await getDataSet<SavedDataSet>(kbnClient, dataSetName);

        expect(savedDataSet.description).toBe(updatedDescription);
        expect(savedDataSet.settings).toMatchObject({ format: 'csv', multiline_fields: true });
      });
    });
  }
);
