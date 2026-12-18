/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/ui';

import { test } from '../fixtures';

const USER_WITHOUT_PERMISSIONS = {
  username: 'user_without_permissions',
  password: 'changeme',
} as const;

// The baseline image lives in `reset_session_page.spec.ts-snapshots`. To update it, run the spec
// with `--update-snapshots` and commit the written image.
const MAX_DIFF_PIXEL_RATIO = 0.029;

test.describe('Login selector - reset session page', { tag: ['@local-stateful-classic'] }, () => {
  test.beforeAll(async ({ esClient }) => {
    await esClient.security.putUser({
      username: USER_WITHOUT_PERMISSIONS.username,
      password: USER_WITHOUT_PERMISSIONS.password,
      roles: [],
    });
  });

  test.beforeEach(async ({ page }, testInfo) => {
    // The baseline is shared across platforms, so do not add the platform suffix to its name.
    testInfo.snapshotSuffix = '';
    // A small window keeps the differences across operating systems and browsers small.
    await page.setViewportSize({ width: 1000, height: 500 });
  });

  test.afterAll(async ({ esClient }) => {
    await esClient.security.deleteUser(
      { username: USER_WITHOUT_PERMISSIONS.username },
      { ignore: [404] }
    );
  });

  test('compare screenshot', async ({ page, pageObjects }) => {
    const { loginSelector } = pageObjects;

    await loginSelector.goto();
    await loginSelector.login('basic', 'basic1', {
      credentials: USER_WITHOUT_PERMISSIONS,
      expectedResult: 'error',
    });

    await expect(page).toHaveURL(/\/security\/reset_session/);
    await expect(page).toHaveScreenshot('reset_session_page.png', {
      maxDiffPixelRatio: MAX_DIFF_PIXEL_RATIO,
    });
  });
});
