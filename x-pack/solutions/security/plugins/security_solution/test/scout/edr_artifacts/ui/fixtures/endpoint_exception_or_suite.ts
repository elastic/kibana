/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest } from '.';
import { ARTIFACT_LIST_PAGE_TAGS } from './artifact_list_suite';
import type { ArtifactTabCase } from './artifact_tabs_test_data';
import { mockEmptyArtifactList } from './empty_artifact_list_mock';

const ITEM_NAME = 'Endpoint exception name';
const FIRST_FIELD = 'agent.version';
/** Create or edit fills three comboboxes and submits. Same budget as list-page CRUD. */
const OR_FLOW_TIMEOUT_MS = 120_000;

const OR_CONDITIONS = [
  { field: 'agent.type', value: 'endpoint', cardText: 'AND agent.typeIS endpoint' },
  { field: 'process.name', value: 'notepad.exe', cardText: 'AND process.nameIS notepad.exe' },
] as const;

const CARD_CONDITIONS = [
  'AND agent.versionIS 1234',
  ...OR_CONDITIONS.map((condition) => condition.cardText),
];

/**
 * OR on the endpoint exceptions form saves one artifact per condition group.
 * Request counts for that split live in `use_artifact_update_or_create.test.ts`.
 *
 * The suite never calls `deleteList`: the agnostic endpoint exceptions list is
 * shared with other spec files. Each test gives its items a unique name, so
 * the split artifacts (which keep the name) are the only cards it asserts on
 * and the only items `endpointArtifactItems` deletes. The create test reaches
 * the empty state with `mockEmptyArtifactList`.
 *
 * The items are global: without the per-policy opt-in, endpoint exceptions
 * cannot be assigned to a policy. The item-scoped policy-tab suite breaks
 * while a global item is on the list, so this suite must run in the same spec
 * file as that suite, after it, never on a parallel worker.
 *
 * Tags are `ARTIFACT_LIST_PAGE_TAGS`, not the local-only default. This suite
 * does not call the per-policy opt-in route, which is why the list-page
 * factory keeps endpoint exceptions on `ARTIFACT_LIST_PAGE_LOCAL_TAGS`. Do not
 * copy these tags into a suite that opts in.
 */
export const describeEndpointExceptionOrOperator = (artifact: ArtifactTabCase): void => {
  const { pagePrefix, listId, urlPath, osTypes } = artifact;
  const condition = `${pagePrefix}-card-criteriaConditions-condition`;

  spaceTest.describe('Endpoint exception OR operator', { tag: ARTIFACT_LIST_PAGE_TAGS }, () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsEndpointPolicyManager();
    });

    spaceTest(
      'creates one endpoint exception per OR group',
      async ({ page, pageObjects, endpointArtifactItems }) => {
        spaceTest.setTimeout(OR_FLOW_TIMEOUT_MS);
        const { artifactListPage, policyArtifactsPage } = pageObjects;
        // Every split artifact gets this name; cleanup finds them all by it.
        const name = endpointArtifactItems.uniqueName(listId, ITEM_NAME);

        const stopEmptyListMock = await mockEmptyArtifactList(page, listId);
        await artifactListPage.goto(urlPath);
        await artifactListPage.waitForEmpty(pagePrefix);
        await artifactListPage.openCreateFromEmpty(pagePrefix);
        await policyArtifactsPage.fillCreateForm('endpointExceptions', name);
        await policyArtifactsPage.addEndpointExceptionOrConditions(OR_CONDITIONS);
        // From here on the page sees the real list, items from other spec
        // files included, so the assertions target this test's cards by name.
        await stopEmptyListMock();
        await artifactListPage.submitFlyout(pagePrefix);
        await artifactListPage.flyout(pagePrefix).waitFor({ state: 'hidden' });
        await pageObjects.toasts.dismissAll();

        const cards = artifactListPage.cardByName(pagePrefix, name);
        await expect(cards).toHaveCount(CARD_CONDITIONS.length);
        for (const cardText of CARD_CONDITIONS) {
          await expect(cards.getByTestId(condition).filter({ hasText: cardText })).toHaveText(
            cardText
          );
        }
      }
    );

    spaceTest(
      'splits an edited endpoint exception into one artifact per OR group',
      async ({ pageObjects, endpointArtifactItems }) => {
        spaceTest.setTimeout(OR_FLOW_TIMEOUT_MS);
        const { artifactListPage, policyArtifactsPage } = pageObjects;

        const name = await endpointArtifactItems.create({
          listId,
          name: ITEM_NAME,
          osTypes: [...osTypes],
          policyId: 'all',
          entries: [
            {
              field: FIRST_FIELD,
              operator: 'included',
              type: 'match',
              value: '1234',
            },
          ],
        });
        // The split adds items under the same name; track it so cleanup finds them.
        endpointArtifactItems.trackName(listId, name);

        await artifactListPage.goto(urlPath);
        await artifactListPage.waitForList(pagePrefix);
        const cards = artifactListPage.cardByName(pagePrefix, name);
        await expect(cards).toHaveCount(1);

        await artifactListPage.openEditByName(pagePrefix, name);
        await policyArtifactsPage.addEndpointExceptionOrConditions(OR_CONDITIONS);
        await artifactListPage.submitFlyout(pagePrefix);
        await artifactListPage.flyout(pagePrefix).waitFor({ state: 'hidden' });
        await pageObjects.toasts.dismissAll();

        await expect(cards).toHaveCount(CARD_CONDITIONS.length);
        for (const cardText of CARD_CONDITIONS) {
          await expect(cards.getByTestId(condition).filter({ hasText: cardText })).toHaveText(
            cardText
          );
        }
      }
    );
  });
};
