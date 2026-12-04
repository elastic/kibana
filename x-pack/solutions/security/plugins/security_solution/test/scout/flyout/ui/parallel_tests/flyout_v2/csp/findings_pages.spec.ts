/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { getFlyoutV2Kinds } from '../../../fixtures/alerts';
import {
  VULNERABILITY,
  deleteCspFindings,
  getVulnerabilityResourceId,
  indexCspFindings,
} from '../../../fixtures/csp_findings';

// The findings pages load their data view and status before the grid.
const PAGE_LOAD_TIMEOUT_MS = 30_000;

/**
 * The vulnerability flyout opened from the Vulnerabilities findings page, and its URL state.
 *
 * Stateful classic only until CSP on serverless Scout is verified.
 */
spaceTest.describe(
  'CSP vulnerability flyout v2 — findings page',
  { tag: [...tags.stateful.classic] },
  () => {
    spaceTest.beforeEach(async ({ browserAuth, esClient, scoutSpace }) => {
      await indexCspFindings(esClient, scoutSpace.id, `scout-csp-page-host-${scoutSpace.id}`);
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ esClient, scoutSpace }) => {
      await deleteCspFindings(esClient, scoutSpace.id);
    });

    spaceTest(
      'a Vulnerabilities page row opens the vulnerability flyout, written to the URL, restored on reload and cleared on close',
      async ({ page, pageObjects, scoutSpace }) => {
        const { cspFindingFlyouts } = pageObjects;
        await cspFindingFlyouts.navigateToVulnerabilitiesPage();
        // The vulnerabilities index is shared by the workers: pick this space's row by resource id.
        const expandButton = cspFindingFlyouts.vulnerabilitiesPageExpandButton(
          getVulnerabilityResourceId(scoutSpace.id)
        );
        await expect(expandButton).toBeVisible({ timeout: PAGE_LOAD_TIMEOUT_MS });
        await expandButton.click();

        const title = cspFindingFlyouts.findingTitle(VULNERABILITY.title);
        await expect(title).toBeVisible();
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual(['cspVulnerability']);

        await page.reload();
        await expect(title).toBeVisible({ timeout: PAGE_LOAD_TIMEOUT_MS });
        expect(getFlyoutV2Kinds(page.url())).toStrictEqual(['cspVulnerability']);

        await page.keyboard.press('Escape');
        await expect(title).toBeHidden();
        await expect.poll(() => getFlyoutV2Kinds(page.url())).toStrictEqual([]);
      }
    );
  }
);
