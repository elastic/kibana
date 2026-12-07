/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';
import {
  test,
  createMockRollupIndex,
  deleteAllRollupJobs,
  cleanupRollupIndices,
} from '../fixtures';

// Local + cloud stateful: rollup does not exist on serverless.
test.describe(
  'Rollup jobs - visibility',
  { tag: ['@local-stateful-classic', '@cloud-stateful-classic'] },
  () => {
    test.beforeEach(async ({ browserAuth, esClient }) => {
      // Rollup jobs and indices are cluster-global; clear leftovers from other suites and crashed
      // runs, then add a rollup index to show it does not keep the app visible on its own.
      await deleteAllRollupJobs(esClient);
      await cleanupRollupIndices(esClient);
      await createMockRollupIndex(esClient);
      await browserAuth.loginAsAdmin();
    });

    test.afterEach(async ({ esClient }) => {
      await cleanupRollupIndices(esClient);
    });

    test('hides Rollup Jobs from Stack Management when the cluster has no rollup jobs', async ({
      pageObjects,
    }) => {
      const { rollup } = pageObjects;

      await rollup.gotoManagement();
      await expect(rollup.managementSidebarLink('index_management')).toBeVisible();
      await expect(rollup.managementSidebarLink('rollup_jobs')).toHaveCount(0);
    });
  }
);
