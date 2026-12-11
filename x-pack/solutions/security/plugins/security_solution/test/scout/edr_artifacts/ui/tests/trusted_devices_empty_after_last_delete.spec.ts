/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import {
  getEndpointArtifactListDefinition,
  getArtifactTabCase,
} from '../fixtures/artifact_tabs_test_data';
import { ARTIFACT_LIST_PAGE_LOCAL_TAGS } from '../fixtures/artifact_list_suite';
import { test } from '../fixtures';

const artifact = getArtifactTabCase('trustedDevices');
const { listId, listType, pagePrefix, urlPath, entries, osTypes } = artifact;

/**
 * The empty state comes back after the last item is deleted, against the real
 * list: no `mockEmptyArtifactList` anywhere. The item-scoped list-page suite
 * cannot show this, because it shares the agnostic list with other spec files
 * and reaches its empty states through that mock.
 *
 * This config is sequential and holds only this spec, so nothing in it writes
 * `endpoint_trusted_devices` while the test runs. The spec never wipes the
 * list (`deleteList`, `createList`, `deleteAll`): if an earlier config left an
 * item behind, the precondition fails instead of deleting it. For that reason
 * it runs on local stacks only, where the list holds nothing but test data.
 */
test.describe(
  'Trusted devices list page - empty state after the last delete',
  { tag: ARTIFACT_LIST_PAGE_LOCAL_TAGS },
  () => {
    test.beforeAll(async ({ apiServices }) => {
      // This config has no global setup, and the parallel config's teardown
      // deletes the endpoint artifact lists, so the list may not exist yet.
      const { name, description } = getEndpointArtifactListDefinition(listId);
      await apiServices.endpointArtifacts.ensureList({
        listId,
        name,
        description,
        type: listType,
      });
    });

    test('shows the empty state again after the last item is deleted', async ({
      browserAuth,
      pageObjects,
      endpointArtifactItems,
    }) => {
      await browserAuth.loginAsEndpointPolicyManager();

      await test.step('the list starts empty', async () => {
        await pageObjects.artifactListPage.goto(urlPath);
        await pageObjects.artifactListPage.waitForEmpty(pagePrefix);
        await expect(pageObjects.artifactListPage.emptyState(pagePrefix)).toBeVisible();
      });

      // No policy tag: the item is global, which is fine because this config
      // owns the list for the whole run and the tracker deletes the item.
      const name = await endpointArtifactItems.create({
        listId,
        name: artifact.artifactName,
        entries,
        osTypes,
      });

      await test.step('the item shows as a card', async () => {
        await pageObjects.artifactListPage.goto(urlPath);
        await pageObjects.artifactListPage.waitForList(pagePrefix);
        await expect(pageObjects.artifactListPage.cardByName(pagePrefix, name)).toBeVisible();
      });

      await test.step('deleting it brings the empty state back', async () => {
        await pageObjects.artifactListPage.cardActionsButtonByName(pagePrefix, name).click();
        await pageObjects.artifactListPage.cardDeleteAction(pagePrefix).click();
        await pageObjects.artifactListPage.deleteModalSubmit(pagePrefix).click();

        await pageObjects.artifactListPage.waitForEmpty(pagePrefix);
        await expect(pageObjects.artifactListPage.emptyState(pagePrefix)).toBeVisible();
        await expect(pageObjects.artifactListPage.cardByName(pagePrefix, name)).toHaveCount(0);
      });
    });
  }
);
