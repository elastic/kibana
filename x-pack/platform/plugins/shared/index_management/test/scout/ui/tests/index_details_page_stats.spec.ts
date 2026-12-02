/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { test } from '../fixtures';

const testIndexName = `index-details-page-stats-test-${randomUUID()}`;

const A11Y_SELECTORS = ['.kbnAppWrapper'];

// Stateful only, and in its own file so it can carry a narrower tag than its
// `index_details_page.spec.ts` sibling: the stats tab is gated behind `enableIndexStats`, which is
// off on serverless, so it never renders there.
test.describe('Index details page stats tab', { tag: tags.stateful.classic }, () => {
  test.beforeEach(async ({ pageObjects, browserAuth }) => {
    await browserAuth.loginAsIndexManagementUser();
    await pageObjects.indexManagement.goto();
  });

  test.afterEach(async ({ esClient }) => {
    await esClient.indices.delete({ index: testIndexName }, { ignore: [404] });
  });

  test('Stats tab has no a11y violations for a fresh index', async ({
    pageObjects,
    esClient,
    page,
  }) => {
    const { indexManagement } = pageObjects;

    await esClient.indices.create({ index: testIndexName });
    // Opened directly: the indices table only lists its first page, which may not include this index.
    await page.gotoApp('management/data/index_management/indices/index_details', {
      params: { indexName: testIndexName },
      readyWhen: page.testSubj.locator('indexDetailsContent'),
    });

    await indexManagement.indexDetailsPage.changeTab('stats');
    const { violations } = await page.checkA11y({ include: A11Y_SELECTORS });
    expect(violations).toStrictEqual([]);
  });
});
