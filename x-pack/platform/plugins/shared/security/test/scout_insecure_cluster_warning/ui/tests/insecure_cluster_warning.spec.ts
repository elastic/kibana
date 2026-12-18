/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags, test } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

const USER_INDEX = 'my-index-001';

test.describe(
  'Insecure Cluster Warning',
  // The `insecure_cluster_warning` server config set runs Elasticsearch without security, which
  // is only possible locally and is not supported in FIPS mode.
  { tag: ['@local-stateful-classic', tags.limit.except.fips] },
  () => {
    test.beforeAll(async ({ esClient }) => {
      await esClient.indices.create({ index: USER_INDEX });
      // Refresh so that the document is already counted when Kibana checks the cluster for user data.
      await esClient.index({ index: USER_INDEX, document: { foo: 'bar' }, refresh: 'wait_for' });
    });

    test.afterAll(async ({ esClient }) => {
      await esClient.indices.delete({ index: USER_INDEX }, { ignore: [404] });
    });

    test('will display when ES Security Plugin is disabled and there is at least one user created index with data', async ({
      page,
      pageObjects,
    }) => {
      await pageObjects.home.goto();
      await page.reload();

      const alertText = page.testSubj.locator('insecureClusterAlertText');
      await expect(alertText).toBeVisible();
      // Compare the rendered text with its line breaks, as the FTR suite did.
      await expect
        .poll(() => alertText.innerText())
        .toBe(
          "Don’t lose one bit. Enable our free security features.\nDon't show again\nEnable security\nDismiss"
        );
    });
  }
);
