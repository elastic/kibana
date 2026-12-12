/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import { test, createMockRollupIndex, cleanupRollupIndices } from '../fixtures';

// Local stateful only: hiding the app needs a cluster with *no* rollup jobs at all, which only a
// fresh local cluster guarantees without deleting jobs this suite does not own. Rollup does not
// exist on serverless.
test.describe('Rollup jobs - visibility', { tag: ['@local-stateful-classic'] }, () => {
  test.beforeEach(async ({ browserAuth, esClient }) => {
    // Add a rollup index to show it does not keep the app visible on its own.
    await cleanupRollupIndices(esClient);
    await createMockRollupIndex(esClient);
    await browserAuth.loginAsAdmin();
  });

  test.afterEach(async ({ esClient }) => {
    await cleanupRollupIndices(esClient);
  });

  test('hides Rollup Jobs from Stack Management when the cluster has no rollup jobs', async ({
    esClient,
    pageObjects,
  }) => {
    const { rollup } = pageObjects;

    // Precondition: no rollup jobs anywhere in the cluster, otherwise the app stays visible.
    const { jobs } = await esClient.rollup.getJobs({ id: '_all' });
    expect(jobs).toStrictEqual([]);

    await rollup.gotoManagement();
    await expect(rollup.managementSidebarLink('index_management')).toBeVisible();
    await expect(rollup.managementSidebarLink('rollup_jobs')).toHaveCount(0);
  });
});
