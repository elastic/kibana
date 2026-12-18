/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import { tags } from '@kbn/scout';
import { test, CUSTOM_ROLES } from '../fixtures';

const USAGE_DASHBOARD_ID = 'data-fed-query-usage';
const QUERY_LOG_DATA_STREAM = 'logs-elasticsearch.querylog-default';

test.describe(
  'ES|QL Data Federation — usage stats dashboard',
  { tag: tags.stateful.classic },
  () => {
    const deleteQueryLog = async (esClient: {
      indices: { deleteDataStream: (args: { name: string }) => Promise<unknown> };
    }) => {
      try {
        await esClient.indices.deleteDataStream({ name: QUERY_LOG_DATA_STREAM });
      } catch {
        // no data stream
      }
    };

    test.beforeAll(async ({ esClient }) => {
      await deleteQueryLog(esClient);
    });

    test.afterAll(async ({ kbnClient, esClient }) => {
      await deleteQueryLog(esClient);
      try {
        await kbnClient.savedObjects.delete({ type: 'dashboard', id: USAGE_DASHBOARD_ID });
      } catch {
        // not installed
      }
    });

    test('hides the Usage stats button without read access to the query log', async ({
      browserAuth,
      pageObjects,
    }) => {
      await browserAuth.loginWithCustomRole(CUSTOM_ROLES.data_federation_manager);
      await pageObjects.dataFederation.goto();

      await expect(pageObjects.dataFederation.tabs).toBeVisible();
      await expect(pageObjects.dataFederation.usageStatsButton).toBeHidden();
    });

    test('hides the Usage stats button while the query log has no documents', async ({
      browserAuth,
      pageObjects,
    }) => {
      await browserAuth.loginWithCustomRole(CUSTOM_ROLES.data_federation_manager_with_query_log);
      await pageObjects.dataFederation.goto();

      await expect(pageObjects.dataFederation.tabs).toBeVisible();
      await expect(pageObjects.dataFederation.usageStatsButton).toBeHidden();
    });

    test('opens the usage dashboard from the Usage stats button', async ({
      browserAuth,
      esClient,
      page,
      pageObjects,
    }) => {
      await esClient.index({
        index: QUERY_LOG_DATA_STREAM,
        document: { '@timestamp': new Date().toISOString(), message: 'scout query log entry' },
        refresh: 'wait_for',
      });

      await browserAuth.loginWithCustomRole(CUSTOM_ROLES.data_federation_manager_with_query_log);
      await pageObjects.dataFederation.goto();

      await test.step('button is visible and navigates to the installed dashboard', async () => {
        await expect(pageObjects.dataFederation.usageStatsButton).toBeVisible();
        await pageObjects.dataFederation.usageStatsButton.click();
        await expect(page).toHaveURL(new RegExp(`/app/dashboards#/view/${USAGE_DASHBOARD_ID}`));
      });

      await test.step('browser tab shows the dashboard title', async () => {
        await expect(page).toHaveTitle(/ES\|QL Data Federation query usage/);
      });
    });
  }
);
