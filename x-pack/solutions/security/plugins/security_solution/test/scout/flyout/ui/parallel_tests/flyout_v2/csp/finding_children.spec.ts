/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spaceTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { FLYOUT_V2_URL_PARAM, encodeFlyoutV2, getFlyoutV2Kinds } from '../../../fixtures/alerts';
import {
  MISCONFIGURATION,
  VULNERABILITY,
  deleteCspFindings,
  indexCspFindings,
} from '../../../fixtures/csp_findings';
import { ENTITY_STORE_TYPES, indexStoreEntity } from '../../../fixtures/entity_store';

const ALERTS_APP = 'security/alerts';
// A URL-restored flyout opens once the whole page has loaded.
const FLYOUT_OPEN_TIMEOUT_MS = 30_000;
// The tools query the findings once the host's entity store record has loaded.
const TOOL_LOAD_TIMEOUT_MS = 30_000;

/**
 * The CSP finding flyouts opened as children of the host flyout's Misconfigurations and
 * Vulnerabilities tools.
 *
 * The tools list findings only for an entity with an entity store v2 record, so the specs install
 * the store, which makes them stateful classic only, like the other entity store specs. CSP on
 * serverless Scout isn't verified either.
 */
spaceTest.describe(
  'CSP finding flyouts v2 — host tool children',
  { tag: [...tags.stateful.classic] },
  () => {
    let hostName: string;
    let entityId: string;

    spaceTest.beforeAll(async ({ apiServices, esClient, scoutSpace }) => {
      await apiServices.entityAnalytics.installEntityStoreV2(ENTITY_STORE_TYPES);
      hostName = `scout-csp-host-${scoutSpace.id}`;
      entityId = await indexStoreEntity(esClient, scoutSpace.id, { type: 'host', name: hostName });
      await indexCspFindings(esClient, scoutSpace.id, hostName);
    });

    spaceTest.beforeEach(async ({ browserAuth, page, pageObjects }) => {
      await browserAuth.loginAsPlatformEngineer();
      await page.gotoApp(ALERTS_APP, {
        params: {
          [FLYOUT_V2_URL_PARAM]: encodeFlyoutV2([{ kind: 'host', hostName, entityId }]),
        },
      });
      await expect(pageObjects.hostFlyout.title).toHaveText(hostName, {
        timeout: FLYOUT_OPEN_TIMEOUT_MS,
      });
    });

    spaceTest.afterAll(async ({ apiServices, esClient, scoutSpace }) => {
      await deleteCspFindings(esClient, scoutSpace.id);
      await apiServices.entityAnalytics.deleteEntityStoreEntries([entityId]);
      await apiServices.entityAnalytics.uninstallEntityStoreV2(ENTITY_STORE_TYPES);
    });

    spaceTest(
      'a Misconfigurations tool row opens the misconfiguration flyout as a child, and Escape closes only the child',
      async ({ page, pageObjects }) => {
        const { cspFindingFlyouts } = pageObjects;
        await cspFindingFlyouts.misconfigurationsInsightLink.click();
        const preview = cspFindingFlyouts.misconfigurationPreviewButton(MISCONFIGURATION.ruleName);
        await expect(preview).toBeVisible({ timeout: TOOL_LOAD_TIMEOUT_MS });

        await preview.click();
        const title = cspFindingFlyouts.findingTitle(MISCONFIGURATION.ruleName);
        await expect(title).toBeVisible();
        await expect.poll(() => getFlyoutV2Kinds(page.url()).at(-1)).toBe('cspMisconfiguration');

        await page.keyboard.press('Escape');
        await expect(title).toBeHidden();
        await expect(cspFindingFlyouts.misconfigurationsTool).toBeVisible();
      }
    );

    spaceTest(
      'a Vulnerabilities tool row opens the vulnerability flyout as a child, and Escape closes only the child',
      async ({ page, pageObjects }) => {
        const { cspFindingFlyouts } = pageObjects;
        await cspFindingFlyouts.vulnerabilitiesInsightLink.click();
        const preview = cspFindingFlyouts.vulnerabilityPreviewButton(VULNERABILITY.id);
        await expect(preview).toBeVisible({ timeout: TOOL_LOAD_TIMEOUT_MS });

        await preview.click();
        const title = cspFindingFlyouts.findingTitle(VULNERABILITY.title);
        await expect(title).toBeVisible();
        await expect.poll(() => getFlyoutV2Kinds(page.url()).at(-1)).toBe('cspVulnerability');

        await page.keyboard.press('Escape');
        await expect(title).toBeHidden();
        await expect(cspFindingFlyouts.vulnerabilitiesTool).toBeVisible();
      }
    );
  }
);
