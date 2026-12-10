/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { expect } from '@kbn/scout/ui';
import { spaceTest as test } from '../../../common/ui/fixtures';
import { DISCOVER_SESSION_INTERNAL_API_BASE_PATH } from '../../../../../common/constants';
import { getDiscoverSessionHistoryService } from '../../api/fixtures/change_history';
import {
  BASE_HEADERS,
  buildSession,
  cleanUpSessions,
  createId,
  HISTORY_TEST_TAGS,
} from '../../api/fixtures/constants';

// the session and its history live in the worker's space
const spacePrefix = (spaceId: string) => `/s/${spaceId}`;
const TITLES = ['History v1', 'History v2'];

test.describe('Discover session history', { tag: HISTORY_TEST_TAGS }, () => {
  let sessionId: string;

  // the worker's space starts without data views, and Discover shows its no-data prompt instead of the app
  test.beforeAll(async ({ discoverScoutSpace }) => {
    await discoverScoutSpace.setupDiscoverDefaults();
  });

  test.beforeEach(async ({ kbnClient, esClient, config, browserAuth, scoutSpace }) => {
    sessionId = createId('discover-history-ui');

    // every update of the session is recorded as a version of its history
    for (const title of TITLES) {
      await kbnClient.request({
        method: 'PUT',
        path: `${spacePrefix(
          scoutSpace.id
        )}${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/${sessionId}`,
        headers: { ...BASE_HEADERS, 'elastic-api-version': '1' },
        body: buildSession(title),
      });
    }
    await getDiscoverSessionHistoryService({
      esClient,
      config,
    }).waitForAtLeast(sessionId, TITLES.length, scoutSpace.id);

    await browserAuth.loginAsPrivilegedUser();
  });

  test.afterEach(async ({ kbnClient, esClient, config, scoutSpace }) => {
    await cleanUpSessions({
      kbnClient,
      history: getDiscoverSessionHistoryService({ esClient, config }),
      sessionIds: [sessionId],
      space: scoutSpace.id,
    });
  });

  test.afterAll(async ({ discoverScoutSpace }) => {
    await discoverScoutSpace.teardownDiscoverDefaults();
  });

  test('lists the versions, previews an older one and restores it', async ({
    page,
    pageObjects,
    kbnClient,
    scoutSpace,
  }) => {
    const { discover } = pageObjects;
    const modal = page.testSubj.locator('changeHistoryModal');
    // each version row has a `changeHistoryItem-<id>` test subject
    const versions = page.locator('[data-test-subj^="changeHistoryItem-"]');
    const preview = page.testSubj.locator('changeHistoryMonacoPreview');

    await test.step('lists the versions of the session', async () => {
      await discover.goto({ queryMode: 'esql', savedSearchId: sessionId });
      await discover.waitUntilTabIsLoaded();
      await discover.clickAppMenuItem('discoverHistoryButton');

      await expect(modal).toBeVisible();
      await expect(versions).toHaveCount(TITLES.length);
    });

    await test.step('previews the JSON of an older version', async () => {
      await versions.filter({ hasText: 'v1' }).click();

      await expect(preview).toBeVisible();
      await expect(preview).toContainText(TITLES[0]);
    });

    await test.step('restores the older version', async () => {
      await page.testSubj.click('changeHistoryRestoreButton');
      await page.testSubj.locator('changeHistoryRestoreConfirmModal').waitFor();
      await page.testSubj.click('confirmModalConfirmButton');

      // the confirmation closes, and restoring adds a new version to the history
      await expect(page.testSubj.locator('changeHistoryRestoreConfirmModal')).toBeHidden();
      await expect(versions).toHaveCount(TITLES.length + 1);

      const { data } = await kbnClient.request<{ data: { title: string } }>({
        method: 'GET',
        path: `${spacePrefix(
          scoutSpace.id
        )}${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/${sessionId}`,
        headers: { ...BASE_HEADERS, 'elastic-api-version': '1' },
      });
      expect(data.data.title).toBe(TITLES[0]);
    });
  });

  test('hides the history entry for a session that is not saved', async ({ pageObjects, page }) => {
    const { discover } = pageObjects;

    await discover.goto({ queryMode: 'esql' });
    await discover.waitUntilTabIsLoaded();

    await expect(page.testSubj.locator('discoverHistoryButton')).toBeHidden();
  });
});
