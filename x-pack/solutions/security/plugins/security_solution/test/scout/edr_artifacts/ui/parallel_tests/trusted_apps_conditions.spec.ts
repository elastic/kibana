/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { ConditionEntryField } from '@kbn/securitysolution-utils';
import { spaceTest } from '../fixtures';
import { ARTIFACT_LIST_PAGE_TAGS } from '../fixtures/artifact_list_suite';
import { getArtifactTabCase } from '../fixtures/artifact_tabs_test_data';

const trustedApps = getArtifactTabCase('trustedApps');
const { pagePrefix, listId, urlPath } = trustedApps;

const ARTIFACT_NAME = 'Test TrustedApp';
const SIGNATURE = 'TestSignature';
const SIGNATURE_SUFFIX = 'Next';
const HASH = '323769d194406183912bb903e7fe738221543348';
const MAC_PATH = '/dev/null';
// `subject_name` of the Windows Signature condition `artifact_tabs_test_data.ts` seeds.
const WINDOWS_SIGNATURE = 'abcd';
const WINDOWS_PATHS = 'c:\\randomFolder\\randomFile.exe, c:\\randomFolder\\randomFile2.exe';

const macSignatureEntry = {
  entries: [
    { field: 'trusted', operator: 'included', type: 'match', value: 'true' },
    { field: 'subject_name', operator: 'included', type: 'match', value: SIGNATURE },
  ],
  field: ConditionEntryField.SIGNER_MAC,
  type: 'nested',
};
const macHashEntry = {
  field: 'process.hash.sha1',
  operator: 'included',
  type: 'match',
  value: HASH,
};
const macPathEntry = {
  field: ConditionEntryField.PATH,
  operator: 'included',
  type: 'match',
  value: MAC_PATH,
};

const MAC_SIGNATURE_CRITERIA = ` OSIS MacAND process.code_signatureIS ${SIGNATURE}`;
const MAC_SIGNATURE_PATH_CRITERIA = `${MAC_SIGNATURE_CRITERIA}AND process.executable.caselessIS ${MAC_PATH}`;
const MAC_ALL_CONDITIONS_CRITERIA = `${MAC_SIGNATURE_CRITERIA}AND process.hash.*IS ${HASH}AND process.executable.caselessIS ${MAC_PATH}`;

const addedToast = (name: string) => `"${name}" has been added to your trusted applications.`;
const updatedToast = (name: string) => `"${name}" has been updated.`;
const removedToast = (name: string) => `"${name}" has been removed from trusted applications.`;

// The agnostic `endpoint_trusted_apps` list is also written by
// `trusted_apps_list_page.spec.ts` and `trusted_apps_policy_tab.spec.ts`,
// which may run on another worker at the same time. Every item here has a
// unique name, is assigned per policy (never global, which the policy tab
// suite needs) and is deleted by `item_id` after the test.
spaceTest.describe(
  'Trusted applications — condition builder',
  { tag: ARTIFACT_LIST_PAGE_TAGS },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsEndpointPolicyManager();
    });

    spaceTest(
      'creates a Mac trusted application with a single Signature condition',
      async ({ pageObjects, endpointArtifactItems }) => {
        const { artifactListPage, policyArtifactsPage, toasts } = pageObjects;
        const name = endpointArtifactItems.uniqueName(listId, ARTIFACT_NAME);

        await artifactListPage.goto(`${urlPath}?show=create`);
        await expect(artifactListPage.flyoutSubmit(pagePrefix)).toBeVisible();

        await policyArtifactsPage.fillNameAndDescription('trustedApps', name, 'Test Description');
        await policyArtifactsPage.selectTrustedAppsOs('macos');
        await policyArtifactsPage.selectTrustedAppsConditionField(
          0,
          ConditionEntryField.SIGNER_MAC
        );
        await policyArtifactsPage.typeInTrustedAppsConditionValue(0, SIGNATURE);
        await policyArtifactsPage.selectPerPolicyAssignment();
        await artifactListPage.submitFlyout(pagePrefix);

        await toasts.waitForToastWithText(addedToast(name));
        const card = artifactListPage.cardByName(pagePrefix, name);
        await expect(card.getByTestId(`${pagePrefix}-card-criteriaConditions`)).toHaveText(
          MAC_SIGNATURE_CRITERIA
        );
        await expect(card.getByTestId(`${pagePrefix}-card-subHeader-effectScope-value`)).toHaveText(
          'Applied to 0 policies'
        );
      }
    );

    spaceTest(
      'appends to the Signature value of a Mac trusted application on edit',
      async ({ pageObjects, endpointArtifactItems, endpointPolicy }) => {
        const { artifactListPage, policyArtifactsPage, toasts } = pageObjects;
        const name = await endpointArtifactItems.create({
          listId,
          name: ARTIFACT_NAME,
          entries: [macSignatureEntry],
          osTypes: ['macos'],
          policyId: endpointPolicy.id,
        });

        await artifactListPage.goto(urlPath);
        await artifactListPage.waitForList(pagePrefix);
        await artifactListPage.openEditByName(pagePrefix, name);
        // The edit form loads the item after it opens; typing before that is lost.
        await expect(policyArtifactsPage.trustedAppsConditionValueInput(0)).toHaveValue(SIGNATURE);

        await policyArtifactsPage.typeInTrustedAppsConditionValue(0, SIGNATURE_SUFFIX);
        await expect(policyArtifactsPage.trustedAppsConditionValueInput(0)).toHaveValue(
          `${SIGNATURE}${SIGNATURE_SUFFIX}`
        );
        await artifactListPage.submitFlyout(pagePrefix);

        await toasts.waitForToastWithText(updatedToast(name));
        await expect(artifactListPage.flyout(pagePrefix)).toBeHidden();
        await expect(
          artifactListPage
            .cardByName(pagePrefix, name)
            .getByTestId(`${pagePrefix}-card-criteriaConditions`)
        ).toHaveText(`${MAC_SIGNATURE_CRITERIA}${SIGNATURE_SUFFIX}`);
      }
    );

    spaceTest(
      'deletes a trusted application from the card menu',
      async ({ pageObjects, endpointArtifactItems, endpointPolicy }) => {
        const { artifactListPage, toasts } = pageObjects;
        const name = await endpointArtifactItems.create({
          listId,
          name: ARTIFACT_NAME,
          entries: [macSignatureEntry],
          osTypes: ['macos'],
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

    spaceTest(
      'creates a Mac trusted application with Signature, Hash and Path conditions',
      async ({ pageObjects, endpointArtifactItems }) => {
        const { artifactListPage, policyArtifactsPage, toasts } = pageObjects;
        const name = endpointArtifactItems.uniqueName(listId, ARTIFACT_NAME);

        await artifactListPage.goto(`${urlPath}?show=create`);
        await expect(artifactListPage.flyoutSubmit(pagePrefix)).toBeVisible();

        await policyArtifactsPage.fillNameAndDescription('trustedApps', name, 'Test Description');
        await policyArtifactsPage.selectTrustedAppsOs('macos');
        await policyArtifactsPage.selectTrustedAppsConditionField(
          0,
          ConditionEntryField.SIGNER_MAC
        );
        await policyArtifactsPage.typeInTrustedAppsConditionValue(0, SIGNATURE);
        await policyArtifactsPage.addTrustedAppsAndCondition();
        await policyArtifactsPage.selectTrustedAppsConditionField(1, ConditionEntryField.HASH);
        await policyArtifactsPage.typeInTrustedAppsConditionValue(1, HASH);
        await policyArtifactsPage.addTrustedAppsAndCondition();
        await policyArtifactsPage.selectTrustedAppsConditionField(2, ConditionEntryField.PATH);
        await policyArtifactsPage.typeInTrustedAppsConditionValue(2, MAC_PATH);
        await policyArtifactsPage.selectPerPolicyAssignment();
        await artifactListPage.submitFlyout(pagePrefix);

        await toasts.waitForToastWithText(addedToast(name));
        const card = artifactListPage.cardByName(pagePrefix, name);
        await expect(card.getByTestId(`${pagePrefix}-card-criteriaConditions`)).toHaveText(
          MAC_ALL_CONDITIONS_CRITERIA
        );
        await expect(card.getByTestId(`${pagePrefix}-card-subHeader-effectScope-value`)).toHaveText(
          'Applied to 0 policies'
        );
      }
    );

    spaceTest(
      'removes the Hash condition of a Mac trusted application on edit',
      async ({ pageObjects, endpointArtifactItems, endpointPolicy }) => {
        const { artifactListPage, policyArtifactsPage, toasts } = pageObjects;
        const name = await endpointArtifactItems.create({
          listId,
          name: ARTIFACT_NAME,
          entries: [macSignatureEntry, macHashEntry, macPathEntry],
          osTypes: ['macos'],
          policyId: endpointPolicy.id,
        });

        await artifactListPage.goto(urlPath);
        await artifactListPage.waitForList(pagePrefix);
        await artifactListPage.openEditByName(pagePrefix, name);
        await expect(policyArtifactsPage.trustedAppsConditionValueInput(1)).toHaveValue(HASH);

        await policyArtifactsPage.removeTrustedAppsCondition(1);
        await expect(policyArtifactsPage.trustedAppsConditionValueInput(1)).toHaveValue(MAC_PATH);
        await artifactListPage.submitFlyout(pagePrefix);

        await toasts.waitForToastWithText(updatedToast(name));
        await expect(artifactListPage.flyout(pagePrefix)).toBeHidden();
        await expect(
          artifactListPage
            .cardByName(pagePrefix, name)
            .getByTestId(`${pagePrefix}-card-criteriaConditions`)
        ).toHaveText(MAC_SIGNATURE_PATH_CRITERIA);
      }
    );

    spaceTest(
      'changes the condition field of a Windows trusted application from Signature to Path',
      async ({ pageObjects, endpointArtifactItems, endpointPolicy }) => {
        const { artifactListPage, policyArtifactsPage } = pageObjects;
        const name = await endpointArtifactItems.create({
          listId,
          name: trustedApps.artifactName,
          entries: trustedApps.entries,
          osTypes: trustedApps.osTypes,
          policyId: endpointPolicy.id,
        });

        await artifactListPage.goto(urlPath);
        await artifactListPage.waitForList(pagePrefix);
        await artifactListPage.openEditByName(pagePrefix, name);
        await expect(policyArtifactsPage.trustedAppsConditionValueInput(0)).toHaveValue(
          WINDOWS_SIGNATURE
        );

        await policyArtifactsPage.selectTrustedAppsConditionField(0, ConditionEntryField.PATH);
        await policyArtifactsPage.replaceTrustedAppsConditionValue(0, WINDOWS_PATHS);
        await expect(policyArtifactsPage.trustedAppsConditionValueInput(0)).toHaveValue(
          WINDOWS_PATHS
        );
        await artifactListPage.submitFlyout(pagePrefix);

        await expect(artifactListPage.flyout(pagePrefix)).toBeHidden();
        await expect(
          artifactListPage
            .cardByName(pagePrefix, name)
            .getByTestId(`${pagePrefix}-card-criteriaConditions`)
        ).toHaveText(` OSIS WindowsAND process.executable.caselessIS ${WINDOWS_PATHS}`);
      }
    );
  }
);
