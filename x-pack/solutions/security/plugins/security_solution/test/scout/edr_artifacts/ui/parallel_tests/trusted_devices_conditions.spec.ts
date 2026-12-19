/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { TrustedDeviceConditionEntryField } from '@kbn/securitysolution-utils';
import { spaceTest } from '../fixtures';
import { ARTIFACT_LIST_PAGE_TAGS } from '../fixtures/artifact_list_suite';
import { getArtifactTabCase } from '../fixtures/artifact_tabs_test_data';

const { pagePrefix, listId, urlPath } = getArtifactTabCase('trustedDevices');

const ARTIFACT_NAME = 'Test Trusted Device';
const USERNAME = 'test-user';
const UPDATED_USERNAME = 'updated-user';

const windowsUsernameEntry = {
  field: TrustedDeviceConditionEntryField.USERNAME,
  operator: 'included',
  type: 'match',
  value: USERNAME,
};

const windowsUsernameCriteria = (value: string) => ` OSIS WindowsAND user.nameIS ${value}`;

const addedToast = (name: string) => `"${name}" has been added to your trusted devices list.`;
const updatedToast = (name: string) => `"${name}" has been updated.`;
const removedToast = (name: string) => `"${name}" has been removed from the trusted devices list`;

// The agnostic `endpoint_trusted_devices` list is also written by
// `trusted_devices_policy_tab.spec.ts`, which may run on another worker at the
// same time. Every item here has a unique name and is deleted by `item_id`
// after the test. The create test saves the form's default assignment, which
// is global for a role that can manage global artifacts; the policy-tab suite
// hides global items from its `_find` requests (`hideGlobalArtifactItems`).
spaceTest.describe('Trusted devices — condition builder', { tag: ARTIFACT_LIST_PAGE_TAGS }, () => {
  spaceTest.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsEndpointPolicyManager();
  });

  // `endpointPolicy` gives the space an Elastic Defend integration, which the
  // value suggestions route needs wherever device events exist.
  spaceTest(
    'creates a Windows trusted device with a Username condition',
    async ({ pageObjects, endpointArtifactItems, endpointPolicy: _endpointPolicy }) => {
      const { artifactListPage, policyArtifactsPage, toasts } = pageObjects;
      const name = endpointArtifactItems.uniqueName(listId, ARTIFACT_NAME);

      await artifactListPage.goto(`${urlPath}?show=create`);
      await expect(artifactListPage.flyoutSubmit(pagePrefix)).toBeVisible();

      await policyArtifactsPage.fillNameAndDescription('trustedDevices', name, 'Test Description');
      await policyArtifactsPage.selectTrustedDevicesOs('Windows');
      await policyArtifactsPage.selectTrustedDevicesConditionField(
        0,
        TrustedDeviceConditionEntryField.USERNAME
      );
      await policyArtifactsPage.selectTrustedDevicesOperator(0, 'is');
      await policyArtifactsPage.typeTrustedDevicesConditionValue(0, USERNAME);
      await expect(policyArtifactsPage.trustedDevicesConditionValueInput(0)).toHaveValue(USERNAME);
      await artifactListPage.submitFlyout(pagePrefix);

      await toasts.waitForToastWithText(addedToast(name));
      const card = artifactListPage.cardByName(pagePrefix, name);
      await expect(card.getByTestId(`${pagePrefix}-card-criteriaConditions`)).toHaveText(
        windowsUsernameCriteria(USERNAME)
      );
      await expect(card.getByTestId(`${pagePrefix}-card-subHeader-effectScope-value`)).toHaveText(
        'Applied globally'
      );
    }
  );

  spaceTest(
    'replaces the Username value of a Windows trusted device on edit',
    async ({ page, pageObjects, endpointArtifactItems, endpointPolicy }) => {
      const { artifactListPage, policyArtifactsPage, toasts } = pageObjects;
      const name = await endpointArtifactItems.create({
        listId,
        name: ARTIFACT_NAME,
        entries: [windowsUsernameEntry],
        osTypes: ['windows'],
        policyId: endpointPolicy.id,
      });

      await artifactListPage.goto(urlPath);
      await artifactListPage.waitForList(pagePrefix);
      await artifactListPage.openEditByName(pagePrefix, name);
      const valueInput = policyArtifactsPage.trustedDevicesConditionValueInput(0);
      await expect(valueInput).toHaveValue(USERNAME);
      // The card menu put `show=edit&itemId=` in the URL. Reloading drops the
      // item the page holds in memory, so the flyout fetches it by `itemId`,
      // as when the edit link is opened directly.
      await page.reload();
      await artifactListPage.waitForList(pagePrefix);
      // The submit button renders only after the fetched item is in the form;
      // typing before that is lost.
      await expect(artifactListPage.flyoutSubmit(pagePrefix)).toBeVisible();
      await expect(valueInput).toHaveValue(USERNAME);

      await policyArtifactsPage.clearTrustedDevicesConditionValue(0);
      await expect(valueInput).toHaveValue('');
      await policyArtifactsPage.typeTrustedDevicesConditionValue(0, UPDATED_USERNAME);
      await expect(valueInput).toHaveValue(UPDATED_USERNAME);
      await artifactListPage.submitFlyout(pagePrefix);

      await toasts.waitForToastWithText(updatedToast(name));
      await expect(artifactListPage.flyout(pagePrefix)).toBeHidden();
      await expect(
        artifactListPage
          .cardByName(pagePrefix, name)
          .getByTestId(`${pagePrefix}-card-criteriaConditions`)
      ).toHaveText(windowsUsernameCriteria(UPDATED_USERNAME));
    }
  );

  spaceTest(
    'deletes a trusted device from the card menu',
    async ({ pageObjects, endpointArtifactItems, endpointPolicy }) => {
      const { artifactListPage, toasts } = pageObjects;
      const name = await endpointArtifactItems.create({
        listId,
        name: ARTIFACT_NAME,
        entries: [windowsUsernameEntry],
        osTypes: ['windows'],
        policyId: endpointPolicy.id,
      });

      await artifactListPage.goto(urlPath);
      await artifactListPage.waitForList(pagePrefix);
      await expect(artifactListPage.cardByName(pagePrefix, name)).toBeVisible();
      await artifactListPage.deleteArtifactByName(pagePrefix, name);

      await toasts.waitForToastWithText(removedToast(name));
      await expect(artifactListPage.cardByName(pagePrefix, name)).toHaveCount(0);
    }
  );
});
