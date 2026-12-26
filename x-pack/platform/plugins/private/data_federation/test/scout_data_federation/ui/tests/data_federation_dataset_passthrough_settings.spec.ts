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
  resource: string;
  settings?: Record<string, unknown>;
}

test.describe(
  'ES|QL Data Federation — dataset API-only settings passthrough',
  { tag: tags.deploymentAgnostic },
  () => {
    let dataSourceName: string | undefined;
    let dataSetName: string | undefined;

    test.afterAll(async ({ kbnClient }) => {
      await deleteDataFederationResources(kbnClient, {
        dataSetNames: [dataSetName],
        dataSourceNames: [dataSourceName],
      });
    });

    test('preserves partition_sample_size and file_sort_by when the description is edited', async ({
      browserAuth,
      kbnClient,
      page,
      pageObjects,
    }) => {
      const createdDataSourceName = getUniqueName('scout-data-source');
      const createdDataSetName = getUniqueName('scout-dataset-passthrough');
      dataSourceName = createdDataSourceName;
      dataSetName = createdDataSetName;
      const resource = 's3://scout-bucket/path/**/*.parquet';
      const updatedDescription = 'Updated in the edit wizard';
      const apiOnlySettings = {
        partition_sample_size: '100',
        file_sort_by: 'mtime',
      } as const;

      await test.step('create a data source and a dataset with API-only settings (setup)', async () => {
        await createS3DataSource(
          kbnClient,
          createdDataSourceName,
          'Scout passthrough settings source'
        );
        await putDataSet(kbnClient, createdDataSetName, {
          data_source: createdDataSourceName,
          resource,
          description: 'Initial description',
          settings: { format: 'parquet', ...apiOnlySettings },
        });
      });

      await browserAuth.loginWithCustomRole(CUSTOM_ROLES.data_federation_manager);

      await test.step('open the dataset in the edit wizard', async () => {
        await pageObjects.dataFederation.goto();
        await pageObjects.dataFederation.selectTab('Datasets');
        const row = pageObjects.dataFederation.getDataSetRow(createdDataSetName);
        await expect(row).toBeVisible();
        await pageObjects.dataFederation.openEditDataSetWizard(createdDataSetName);
      });

      await test.step('update only the description and save', async () => {
        await page.getByTestId('createDatasetDescription').fill(updatedDescription);
        await pageObjects.dataFederation.saveDatasetWizardFromDetailsStep();
      });

      await test.step('the description is updated and API-only settings are preserved', async () => {
        const savedDataSet = await getDataSet<SavedDataSet>(kbnClient, createdDataSetName);

        expect(savedDataSet.description).toBe(updatedDescription);
        expect(savedDataSet.resource).toBe(resource);
        expect(savedDataSet.settings).toMatchObject({ format: 'parquet', ...apiOnlySettings });
      });
    });
  }
);
