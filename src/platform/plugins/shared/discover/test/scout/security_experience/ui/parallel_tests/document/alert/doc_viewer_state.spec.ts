/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import {
  spaceTest,
  setupSecurityExperience,
  teardownSecurityExperience,
  PUSH_FLYOUT_VIEWPORT,
} from '../../../fixtures';

// A reload reopens Discover, its doc viewer, then the stored flyout chain.
const CHAIN_RESTORE_TIMEOUT_MS = 30_000;

/**
 * In Discover, the flyouts opened from the alert's Overview tab are stored in the doc view's state
 * (`docViewerState` in the app state) instead of the `flyoutV2` URL param, so a reload reopens them.
 */
spaceTest.describe(
  'Security in Discover - Alert flyout chain state',
  { tag: tags.stateful.all },
  () => {
    // Force a wide viewport so the doc viewer flyout (pushMinBreakpoint="xl") renders in push mode.
    spaceTest.use({ viewport: PUSH_FLYOUT_VIEWPORT });

    spaceTest.beforeAll(async ({ scoutSpace }) => {
      await setupSecurityExperience(scoutSpace);
    });

    spaceTest.beforeEach(async ({ browserAuth, pageObjects }) => {
      await browserAuth.loginAsPrivilegedUser();
      await pageObjects.securityDiscoverFlyout.openAlertFlyoutFromDiscover();
      await pageObjects.securityDiscoverFlyout.waitForDocumentHeader();
    });

    spaceTest.afterAll(async ({ scoutSpace }) => {
      await teardownSecurityExperience(scoutSpace);
    });

    spaceTest(
      'a host flyout opened from the Overview tab is kept in the doc view state and reopened on reload',
      async ({ page, pageObjects }) => {
        const { securityDiscoverFlyout } = pageObjects;

        await securityDiscoverFlyout.highlightedFieldFlyoutLink('host.name').click();
        await expect(securityDiscoverFlyout.hostFlyoutHeader).toBeVisible();
        await expect.poll(() => page.url()).toContain('docViewerState');
        expect(new URL(page.url()).searchParams.has('flyoutV2')).toBe(false);

        await page.reload();
        await expect(securityDiscoverFlyout.hostFlyoutHeader).toBeVisible({
          timeout: CHAIN_RESTORE_TIMEOUT_MS,
        });
      }
    );
  }
);
