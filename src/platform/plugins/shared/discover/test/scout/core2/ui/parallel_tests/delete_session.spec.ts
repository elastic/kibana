/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { expect } from '@kbn/scout/ui';
import { spaceTest, testData } from '../fixtures';

spaceTest.describe('Discover session deletion', { tag: '@local-stateful-classic' }, () => {
  spaceTest.beforeAll(async ({ discoverScoutSpace }) => {
    await discoverScoutSpace.setupDiscoverDefaults();
  });

  spaceTest.afterAll(async ({ discoverScoutSpace }) => {
    await discoverScoutSpace.teardownDiscoverDefaults();
  });

  spaceTest(
    'deletes the open session from the app menu and starts a new session',
    async ({ apiServices, browserAuth, discoverScoutSpace, page, pageObjects }) => {
      const { discover } = pageObjects;
      const sessionName = `Session to delete ${Date.now()}`;

      const sessionId = await apiServices.discover.create(
        {
          title: sessionName,
          tabs: [
            {
              id: 'tab',
              label: 'Tab',
              data_source: {
                type: 'data_view_reference',
                ref_id: discoverScoutSpace.getDataViewId(testData.DEFAULT_DATA_VIEW),
              },
            },
          ],
        },
        discoverScoutSpace.id
      );

      await spaceTest.step('open the session', async () => {
        await browserAuth.loginAsPrivilegedUser();
        await discover.goto({ queryMode: 'classic' });
        await discover.waitUntilTabIsLoaded();
        await discover.loadSavedSearch(sessionName);

        expect(await discover.getCurrentQueryName()).toBe(sessionName);
        await expect(page).toHaveURL(new RegExp(`/view/${sessionId}`));
      });

      await spaceTest.step('delete it after confirming', async () => {
        await discover.clickAppMenuItem('discoverDeleteSessionButton');
        const modal = page.testSubj.locator('deleteDiscoverSessionModal');
        await expect(modal).toContainText(sessionName);

        await page.testSubj.click('confirmModalConfirmButton');

        await expect(modal).toBeHidden();
        await expect(page).not.toHaveURL(new RegExp(`/view/${sessionId}`));
        await discover.waitUntilTabIsLoaded();
        // A new session has no title to show
        await expect(discover.getCurrentQueryNameLocator()).toBeHidden();
      });

      await spaceTest.step('verify it is no longer available to open', async () => {
        await discover.clickAppMenuItem('discoverOpenButton');
        await page.testSubj.waitForSelector('loadSearchForm', { state: 'visible' });
        await page.testSubj.locator('savedObjectFinderSearchInput').fill(`"${sessionName}"`);

        await expect(page.testSubj.locator('savedObjectsFinderTable')).toContainText(
          'No matching Discover sessions found.'
        );
      });
    }
  );
});
