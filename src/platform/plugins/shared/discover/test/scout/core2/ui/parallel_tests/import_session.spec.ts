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

spaceTest.describe('Discover session import', { tag: '@local-stateful-classic' }, () => {
  spaceTest.beforeAll(async ({ discoverScoutSpace }) => {
    await discoverScoutSpace.setupDiscoverDefaults();
  });

  spaceTest.afterAll(async ({ discoverScoutSpace }) => {
    await discoverScoutSpace.teardownDiscoverDefaults();
  });

  spaceTest(
    'imports a session from a JSON file and opens it',
    async ({ browserAuth, discoverScoutSpace, page, pageObjects }) => {
      const { discover, toasts } = pageObjects;
      const sessionName = `Imported session ${Date.now()}`;

      await browserAuth.loginAsPrivilegedUser();
      await discover.goto({ queryMode: 'classic' });
      await discover.waitUntilTabIsLoaded();

      await discover.importSessionFromJson({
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
      });

      await toasts.waitForToastWithText(`Discover session "${sessionName}" imported successfully.`);
      await expect(discover.getCurrentQueryNameLocator()).toHaveText(sessionName);
      await expect(page).toHaveURL(/\/view\//);
    }
  );
});
