/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { expect } from '@kbn/scout/ui';
import { spaceTest, tags } from '../fixtures';

const QUERY = [
  'FROM logstash-*',
  '| WHERE bytes > 200',
  '| STATS requests = COUNT(*) BY geo.dest',
  '| SORT requests DESC',
].join('\n');

const QUERY_WITHOUT_RESULTS = [
  'FROM logstash-*',
  '| WHERE bytes > 200',
  '| WHERE bytes < 0',
  '| KEEP bytes',
].join('\n');

spaceTest.describe('Discover ES|QL step preview', { tag: tags.deploymentAgnostic }, () => {
  spaceTest.beforeAll(async ({ discoverScoutSpace }) => {
    await discoverScoutSpace.setupDiscoverDefaults();
  });

  spaceTest.beforeEach(async ({ browserAuth, pageObjects }) => {
    await browserAuth.loginAsPrivilegedUser();
    await pageObjects.discover.goto({ queryMode: 'esql' });
    await pageObjects.discover.waitUntilTabIsLoaded();
  });

  spaceTest.afterAll(async ({ discoverScoutSpace }) => {
    await discoverScoutSpace.teardownDiscoverDefaults();
  });

  spaceTest(
    'previews a step, moves between steps, and continues in a new tab',
    async ({ page, pageObjects }) => {
      const { discover, esqlEditor, unifiedTabs } = pageObjects;
      const preview = page.testSubj.locator('discoverStepPreview');
      const position = page.testSubj.locator('esqlStepPreviewPosition');
      const previewedColumn = (name: string) =>
        preview.locator(`[data-test-subj="dataGridHeaderCell-${name}"]`);

      await discover.writeAndSubmitEsqlQuery(QUERY);

      await spaceTest.step('nothing is previewed until the user asks for it', async () => {
        await esqlEditor.focus();
        await page.keyboard.press('ControlOrMeta+Home');
        await page.keyboard.press('ArrowDown');
        await expect(esqlEditor.getDecoration('esqlStepPreviewButton')).toBeVisible();
        await expect(preview).toBeHidden();
      });

      await spaceTest.step('the shortcut previews the step under the cursor', async () => {
        await page.keyboard.press('ControlOrMeta+Shift+Enter');
        await expect(position).toHaveText('Step 2 of 4: WHERE');
        await expect(page.testSubj.locator('esqlStepPreviewRowCount')).toHaveText('10+ rows');
      });

      await spaceTest.step('the arrows move between the steps', async () => {
        await page.testSubj.locator('esqlStepPreviewNext').click();
        await expect(position).toHaveText('Step 3 of 4: STATS');
        await expect(previewedColumn('requests')).toBeVisible();
        await page.testSubj.locator('esqlStepPreviewNext').click();
        await expect(position).toHaveText('Step 4 of 4: SORT');
        await expect(page.testSubj.locator('esqlStepPreviewNext')).toBeDisabled();
      });

      await spaceTest.step('going back shows the results again', async () => {
        await page.testSubj.locator('esqlStepPreviewClose').click();
        await expect(preview).toBeHidden();
      });

      await spaceTest.step('the gutter button previews the step too', async () => {
        await esqlEditor.getDecoration('esqlStepPreviewButton').click();
        await expect(position).toHaveText('Step 2 of 4: WHERE');
      });

      await spaceTest.step('a new tab continues from the previewed step', async () => {
        await page.testSubj.locator('esqlStepPreviewContinueInNewTab').click();
        await expect(unifiedTabs.getTabs()).toHaveCount(2);
        await discover.waitUntilTabIsLoaded();
        await expect(preview).toBeHidden();
        await expect.poll(() => esqlEditor.getQuery()).toBe('FROM logstash-*\n| WHERE bytes > 200');
      });
    }
  );

  spaceTest('finds the step where the rows drop out', async ({ page, pageObjects }) => {
    const { discover } = pageObjects;

    await discover.writeAndSubmitEsqlQuery(QUERY_WITHOUT_RESULTS);
    await page.testSubj.locator('discoverNoResultsFindRowsDropOut').click();

    // The second WHERE removes every row, so the step before it is the last one that has some.
    await expect(page.testSubj.locator('esqlStepPreviewPosition')).toHaveText('Step 2 of 4: WHERE');
    await expect(page.testSubj.locator('esqlStepPreviewRowCount')).toHaveText('10+ rows');
  });
});
