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

// the versions differ in the query too, which is what the open session shows once restored
const VERSIONS = [
  { title: 'History v1', query: 'FROM logstash-* | LIMIT 10' },
  { title: 'History v2', query: 'FROM logstash-* | LIMIT 5' },
] as const;
const [OLDER_VERSION, LATEST_VERSION] = VERSIONS;

const buildVersion = ({ title, query }: (typeof VERSIONS)[number]) => ({
  ...buildSession(title),
  tabs: [{ id: 'main', label: 'Main', data_source: { type: 'esql', query } }],
});

test.describe('Discover session history', { tag: HISTORY_TEST_TAGS }, () => {
  let sessionId: string;

  // the worker's space starts without data views, and Discover shows its no-data prompt instead of the app
  test.beforeAll(async ({ discoverScoutSpace }) => {
    await discoverScoutSpace.setupDiscoverDefaults();
  });

  test.beforeEach(async ({ kbnClient, esClient, config, browserAuth, scoutSpace }) => {
    sessionId = createId('discover-history-ui');

    // every update of the session is recorded as a version of its history
    for (const version of VERSIONS) {
      await kbnClient.request({
        method: 'PUT',
        path: `${spacePrefix(
          scoutSpace.id
        )}${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/${sessionId}`,
        headers: { ...BASE_HEADERS, 'elastic-api-version': '1' },
        body: buildVersion(version),
      });
    }
    await getDiscoverSessionHistoryService({
      esClient,
      config,
    }).waitForAtLeast(sessionId, VERSIONS.length, scoutSpace.id);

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
      await expect.poll(() => discover.getEsqlQueryValue()).toContain(LATEST_VERSION.query);

      await discover.clickAppMenuItem('discoverHistoryButton');

      await expect(modal).toBeVisible();
      await expect(versions).toHaveCount(VERSIONS.length);
    });

    await test.step('previews the JSON of an older version', async () => {
      await versions.filter({ hasText: 'v1' }).click();

      await expect(preview).toBeVisible();
      await expect(preview).toContainText(OLDER_VERSION.title);
    });

    await test.step('restores the older version', async () => {
      await page.testSubj.click('changeHistoryRestoreButton');
      await page.testSubj.locator('changeHistoryRestoreConfirmModal').waitFor();
      await page.testSubj.click('confirmModalConfirmButton');

      // the confirmation closes, and restoring adds a new version to the history
      await expect(page.testSubj.locator('changeHistoryRestoreConfirmModal')).toBeHidden();
      await expect(versions).toHaveCount(VERSIONS.length + 1);

      const { data } = await kbnClient.request<{ data: { title: string } }>({
        method: 'GET',
        path: `${spacePrefix(
          scoutSpace.id
        )}${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/${sessionId}`,
        headers: { ...BASE_HEADERS, 'elastic-api-version': '1' },
      });
      expect(data.data.title).toBe(OLDER_VERSION.title);
    });

    await test.step('shows the restored version in the open session', async () => {
      await page.keyboard.press('Escape');
      await expect(modal).toBeHidden();

      // no reload: the open session is reset to the restored version
      await expect.poll(() => discover.getEsqlQueryValue()).toContain(OLDER_VERSION.query);
    });
  });

  test('hides the history entry for a session that is not saved', async ({ pageObjects }) => {
    const { discover, appMenu } = pageObjects;

    await discover.goto({ queryMode: 'esql' });
    await discover.waitUntilTabIsLoaded();

    // `hasItem` also looks inside the overflow popover, where the entry would be if it was registered
    expect(await appMenu.hasItem('openInspectorButton')).toBe(true);
    expect(await appMenu.hasItem('discoverHistoryButton')).toBe(false);
  });
});
