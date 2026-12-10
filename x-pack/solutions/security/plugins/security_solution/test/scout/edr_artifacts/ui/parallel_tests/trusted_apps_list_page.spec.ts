/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest, tags } from '../fixtures';
import { describeArtifactListPageItemScoped } from '../fixtures/artifact_list_item_scoped_suite';
import { getArtifactTabCase } from '../fixtures/artifact_tabs_test_data';
import { mockEmptyArtifactList } from '../fixtures/empty_artifact_list_mock';
import { getArtifactReadOnlyRole } from '../fixtures/roles';

const trustedApps = getArtifactTabCase('trustedApps');

// The agnostic `endpoint_trusted_apps` list is also written by
// `trusted_apps_policy_tab.spec.ts` and `trusted_apps_conditions.spec.ts`,
// which may run on another worker at the same time. This suite never wipes
// the list: it creates uniquely named, per-policy items, deletes only those,
// and mocks the empty states.
describeArtifactListPageItemScoped(trustedApps, { minimalWriteRole: true });

const { pagePrefix, listId, entries, osTypes, urlPath, privilegePrefix } = trustedApps;

// Stateful only, as the Cypress READ case was: custom roles cannot be
// created on serverless, and no predefined serverless role has read-only
// access to trusted applications.
spaceTest.describe(
  'Artifact list page — Trusted applications read-only role',
  { tag: tags.stateful.classic },
  () => {
    spaceTest(
      'a user with only trusted applications read can view items but cannot add, edit, or delete',
      async ({ browserAuth, page, pageObjects, endpointArtifactItems, endpointPolicy }) => {
        const { artifactListPage } = pageObjects;
        const name = await endpointArtifactItems.create({
          listId,
          name: trustedApps.artifactName,
          entries,
          osTypes,
          policyId: endpointPolicy.id,
        });
        await browserAuth.loginWithCustomRole(getArtifactReadOnlyRole(privilegePrefix));

        await spaceTest.step('the list shows the item without actions', async () => {
          await artifactListPage.goto(urlPath);
          await artifactListPage.waitForList(pagePrefix);

          await expect(artifactListPage.noPrivilegesPage).toHaveCount(0);
          await expect(artifactListPage.cardByName(pagePrefix, name)).toBeVisible();
          await expect(artifactListPage.pageAddButton(pagePrefix)).toHaveCount(0);
          await expect(artifactListPage.cardActionsButtonByName(pagePrefix, name)).toHaveCount(0);
          await expect(artifactListPage.cardEditAction(pagePrefix)).toHaveCount(0);
          await expect(artifactListPage.cardDeleteAction(pagePrefix)).toHaveCount(0);
        });

        await spaceTest.step('the empty state has no add button', async () => {
          await mockEmptyArtifactList(page, listId);
          await artifactListPage.goto(urlPath);
          await artifactListPage.waitForEmpty(pagePrefix);

          await expect(artifactListPage.emptyState(pagePrefix)).toBeVisible();
          await expect(artifactListPage.emptyStateAddButton(pagePrefix)).toHaveCount(0);
        });
      }
    );
  }
);
