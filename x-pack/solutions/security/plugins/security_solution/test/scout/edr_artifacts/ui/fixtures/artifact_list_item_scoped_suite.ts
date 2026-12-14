/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SecurityParallelWorkerFixtures } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { spaceTest } from '.';
import type { ArtifactTabTestFixtures } from '.';
import { ARTIFACT_LIST_PAGE_LOCAL_TAGS, ARTIFACT_LIST_PAGE_TAGS } from './artifact_list_suite';
import type { ArtifactTabCase } from './artifact_tabs_test_data';
import { mockEmptyArtifactList } from './empty_artifact_list_mock';
import { getArtifactMinimalWriteRole, getArtifactRole } from './roles';

const STATEFUL_ONLY_REASON =
  'There is no serverless role that can read artifacts without write privilege';

const MINIMAL_WRITE_STATEFUL_ONLY_REASON =
  'No predefined serverless role has only Security read plus the artifact all privilege (Cypress on serverless used the predefined endpoint_policy_manager)';

// Create + edit + delete after a role login. Precautionary, not measured
// flake; the shorter policy-tab ALL path uses 90s.
const WRITE_FLOW_TIMEOUT_MS = 120_000;

type WriteFlowFixtures = Pick<
  ArtifactTabTestFixtures,
  'page' | 'pageObjects' | 'endpointArtifactItems'
> &
  Pick<SecurityParallelWorkerFixtures, 'apiServices'>;

/**
 * Administration list-page RBAC for one artifact type whose agnostic list is
 * shared with other spec files. Item-scoped variant of
 * `describeArtifactListPage`: it never calls `deleteList` / `createList`,
 * so it cannot delete items another worker is asserting on.
 *
 * What changes versus the shared-list suite:
 * - every item gets a unique name and assertions target that card;
 * - the empty states are reached with `mockEmptyArtifactList`, which makes
 *   only the browser see the list as empty. The WRITE flow stops the mock
 *   before it submits, so the page refetches the real list and switches from
 *   the empty state to the created card;
 * - items are created per policy, never global: the item-scoped policy-tab
 *   suite needs the list to hold no global item while it runs, possibly on
 *   another worker;
 * - `endpointArtifactItems` deletes only what the test created.
 *
 * The list must already exist: items cannot be created through the API
 * before that, and `global.setup.ts` creates it once so workers do not race
 * the create POST.
 */
export const describeArtifactListPageItemScoped = (
  artifact: ArtifactTabCase,
  options?: { tag?: string[]; minimalWriteRole?: boolean }
): void => {
  const { pagePrefix, listId, entries, osTypes } = artifact;
  const editedDescription = 'Edited description';

  spaceTest.describe(
    `Artifact list page — ${artifact.title}`,
    {
      tag:
        options?.tag ??
        (artifact.kind === 'endpointExceptions'
          ? ARTIFACT_LIST_PAGE_LOCAL_TAGS
          : ARTIFACT_LIST_PAGE_TAGS),
    },
    () => {
      if (artifact.kind === 'endpointExceptions') {
        spaceTest.beforeAll(async ({ apiServices }) => {
          await apiServices.endpointArtifacts.optInEndpointExceptionsPerPolicy();
        });
      }

      spaceTest(
        `T1 analyst sees no privileges on the list page`,
        async ({ browserAuth, pageObjects }) => {
          // T1 is Security-read with no artifact sub-privilege. If it ever
          // gained one, waitForNoPrivileges / noPrivilegesPage would fail.
          await browserAuth.loginAsT1Analyst();

          await pageObjects.artifactListPage.goto(artifact.urlPath);
          await pageObjects.artifactListPage.waitForNoPrivileges();

          await expect(pageObjects.artifactListPage.noPrivilegesPage).toBeVisible();
          await expect(pageObjects.artifactListPage.emptyPageFeatureAction).toBeVisible();
          await expect(pageObjects.artifactListPage.emptyState(pagePrefix)).toHaveCount(0);
          await expect(pageObjects.artifactListPage.emptyStateAddButton(pagePrefix)).toHaveCount(0);
        }
      );

      spaceTest(
        `READ user sees empty state without add`,
        async ({ browserAuth, page, pageObjects, config }) => {
          spaceTest.skip(Boolean(config.serverless), STATEFUL_ONLY_REASON);

          await mockEmptyArtifactList(page, listId);
          await browserAuth.loginWithCustomRole(getArtifactRole(artifact.privilegePrefix, 'read'));
          await pageObjects.artifactListPage.goto(artifact.urlPath);
          await pageObjects.artifactListPage.waitForEmpty(pagePrefix);

          await expect(pageObjects.artifactListPage.emptyState(pagePrefix)).toBeVisible();
          await expect(pageObjects.artifactListPage.emptyStateAddButton(pagePrefix)).toHaveCount(0);
        }
      );

      spaceTest(
        `READ user can view artifacts but cannot add, edit, or delete`,
        async ({ browserAuth, pageObjects, endpointArtifactItems, endpointPolicy, config }) => {
          spaceTest.skip(Boolean(config.serverless), STATEFUL_ONLY_REASON);

          const name = await endpointArtifactItems.create({
            listId,
            name: artifact.artifactName,
            entries,
            osTypes,
            policyId: endpointPolicy.id,
          });

          await browserAuth.loginWithCustomRole(getArtifactRole(artifact.privilegePrefix, 'read'));
          await pageObjects.artifactListPage.goto(artifact.urlPath);
          await pageObjects.artifactListPage.waitForList(pagePrefix);

          await expect(pageObjects.artifactListPage.cardByName(pagePrefix, name)).toBeVisible();
          await expect(pageObjects.artifactListPage.pageAddButton(pagePrefix)).toHaveCount(0);
          await expect(
            pageObjects.artifactListPage.cardActionsButtonByName(pagePrefix, name)
          ).toHaveCount(0);
          await expect(pageObjects.artifactListPage.cardEditAction(pagePrefix)).toHaveCount(0);
          await expect(pageObjects.artifactListPage.cardDeleteAction(pagePrefix)).toHaveCount(0);
        }
      );

      /**
       * `selectPerPolicy`: the policy manager can manage global artifacts, so
       * its form defaults to global and the flow selects per policy. A role
       * without global artifact management already defaults to per policy
       * and passes nothing.
       */
      const assertWriteFlow = async (
        { page, pageObjects, endpointArtifactItems, apiServices }: WriteFlowFixtures,
        login: () => Promise<void>,
        selectPerPolicy?: () => Promise<void>
      ): Promise<void> => {
        const name = endpointArtifactItems.uniqueName(listId, artifact.artifactName);
        const editedName = `${name} edited`;
        endpointArtifactItems.trackName(listId, editedName);

        const stopEmptyListMock = await mockEmptyArtifactList(page, listId);
        await login();
        await pageObjects.artifactListPage.goto(artifact.urlPath);
        await pageObjects.artifactListPage.waitForEmpty(pagePrefix);

        await spaceTest.step('empty state shows add', async () => {
          await expect(pageObjects.artifactListPage.emptyState(pagePrefix)).toBeVisible();
          await expect(pageObjects.artifactListPage.emptyStateAddButton(pagePrefix)).toBeVisible();
        });

        await spaceTest.step('create from the empty state', async () => {
          await pageObjects.artifactListPage.openCreateFromEmpty(pagePrefix);
          await pageObjects.policyArtifactsPage.fillCreateForm(artifact.kind, name);
          await selectPerPolicy?.();
          // From here on the page sees the real list, items from other spec
          // files included, so the assertions target this card by name.
          await stopEmptyListMock();
          await pageObjects.artifactListPage.submitFlyout(pagePrefix);

          const card = pageObjects.artifactListPage.cardByName(pagePrefix, name);
          await expect(card).toBeVisible();
          await expect(card.getByTestId(artifact.createCriteria.selector)).toHaveText(
            artifact.createCriteria.value
          );
          // Per policy with no policy selected, never global (see the suite comment).
          await expect(
            card.getByTestId(`${pagePrefix}-card-subHeader-effectScope-value`)
          ).toHaveText('Applied to 0 policies');
          await pageObjects.toasts.dismissAll();
        });

        await spaceTest.step('update name and description', async () => {
          await pageObjects.artifactListPage.openEditByName(pagePrefix, name);
          await pageObjects.policyArtifactsPage.fillNameAndDescription(
            artifact.kind,
            editedName,
            editedDescription
          );
          await pageObjects.artifactListPage.submitFlyout(pagePrefix);

          const card = pageObjects.artifactListPage.cardByName(pagePrefix, editedName);
          await expect(card).toBeVisible();
          await expect(card.getByTestId(`${pagePrefix}-card-description`)).toHaveText(
            editedDescription
          );
          await pageObjects.toasts.dismissAll();
        });

        await spaceTest.step('delete the artifact', async () => {
          await pageObjects.artifactListPage
            .cardActionsButtonByName(pagePrefix, editedName)
            .click();
          await pageObjects.artifactListPage.cardDeleteAction(pagePrefix).click();
          // Deleting the last item shows the empty state again. Other spec files
          // may still have items on the list, so the mock makes the refetch after
          // the delete empty, and the API confirms the item is really gone.
          const stopEmptyListMockAfterDelete = await mockEmptyArtifactList(page, listId);
          await pageObjects.artifactListPage.deleteModalSubmit(pagePrefix).click();

          await expect(pageObjects.artifactListPage.emptyState(pagePrefix)).toBeVisible();
          await stopEmptyListMockAfterDelete();
          expect(
            await apiServices.endpointArtifacts.findItemIds({ listId, name: editedName })
          ).toHaveLength(0);
        });
      };

      spaceTest(
        `WRITE user can create, update, and delete`,
        async ({ browserAuth, page, pageObjects, endpointArtifactItems, apiServices }) => {
          spaceTest.setTimeout(WRITE_FLOW_TIMEOUT_MS);

          await assertWriteFlow(
            { page, pageObjects, endpointArtifactItems, apiServices },
            () => browserAuth.loginAsEndpointPolicyManager(),
            () => pageObjects.policyArtifactsPage.selectPerPolicyAssignment()
          );
        }
      );

      if (options?.minimalWriteRole) {
        spaceTest(
          `WRITE user with only Security read and artifact all can create, update, and delete`,
          async ({
            browserAuth,
            page,
            pageObjects,
            endpointArtifactItems,
            apiServices,
            config,
          }) => {
            spaceTest.skip(Boolean(config.serverless), MINIMAL_WRITE_STATEFUL_ONLY_REASON);
            spaceTest.setTimeout(WRITE_FLOW_TIMEOUT_MS);

            await assertWriteFlow({ page, pageObjects, endpointArtifactItems, apiServices }, () =>
              browserAuth.loginWithCustomRole(getArtifactMinimalWriteRole(artifact.privilegePrefix))
            );
          }
        );
      }

      const { updateCriteria } = artifact;
      if (updateCriteria) {
        spaceTest(
          `WRITE user can change the condition field`,
          async ({ browserAuth, pageObjects, endpointArtifactItems }) => {
            // No `policyId`: an unassigned per-policy item, never global.
            const name = await endpointArtifactItems.create({
              listId,
              name: artifact.artifactName,
              entries,
              osTypes,
            });

            await browserAuth.loginAsEndpointPolicyManager();
            await pageObjects.artifactListPage.goto(artifact.urlPath);
            await pageObjects.artifactListPage.waitForList(pagePrefix);
            await expect(pageObjects.artifactListPage.cardByName(pagePrefix, name)).toBeVisible();

            await pageObjects.artifactListPage.openEditByName(pagePrefix, name);
            await pageObjects.policyArtifactsPage.replaceEventFiltersCondition(
              updateCriteria.field,
              updateCriteria.value
            );
            await pageObjects.artifactListPage.submitFlyout(pagePrefix);

            await expect(
              pageObjects.artifactListPage
                .cardByName(pagePrefix, name)
                .getByTestId(updateCriteria.selector)
            ).toHaveText(updateCriteria.expected);
          }
        );
      }
    }
  );
};
