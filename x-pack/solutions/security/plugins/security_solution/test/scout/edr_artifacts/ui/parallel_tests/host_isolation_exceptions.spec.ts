/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENDPOINT_ARTIFACT_LISTS } from '@kbn/securitysolution-list-constants';
import { expect } from '@kbn/scout-security/ui';
import { spaceTest } from '../fixtures';
import { ARTIFACT_LIST_PAGE_TAGS, describeArtifactListPage } from '../fixtures/artifact_list_suite';
import { describeArtifactTabPolicyDetails } from '../fixtures/artifact_tabs_suite';
import { getArtifactTabCase } from '../fixtures/artifact_tabs_test_data';

const hostIsolationExceptions = getArtifactTabCase('hostIsolationExceptions');

// This is the only spec file that writes the agnostic
// `endpoint_host_isolation_exceptions` list, so it owns the shared-list
// suites: they wipe the list and assert on the empty states.
describeArtifactTabPolicyDetails(hostIsolationExceptions);
describeArtifactListPage(hostIsolationExceptions, { minimalWriteRole: true });

const { pagePrefix, listId, listType, osTypes, entries, urlPath } = hostIsolationExceptions;
const SEEDED_IP = '1.2.3.4';
const EDITED_IP = '2.2.2.2/24';

spaceTest.describe(
  'Host isolation exceptions — edit the IP',
  { tag: ARTIFACT_LIST_PAGE_TAGS },
  () => {
    spaceTest.beforeEach(async ({ apiServices }) => {
      // The shared-list suites above delete the list after each of their tests.
      await apiServices.endpointArtifacts.ensureList({
        listId,
        type: listType,
        name: ENDPOINT_ARTIFACT_LISTS.hostIsolationExceptions.name,
        description: ENDPOINT_ARTIFACT_LISTS.hostIsolationExceptions.description,
      });
    });

    spaceTest(
      'WRITE user can replace the IP with a CIDR range',
      async ({ browserAuth, pageObjects, endpointArtifactItems }) => {
        const { artifactListPage, policyArtifactsPage } = pageObjects;
        const name = await endpointArtifactItems.create({
          listId,
          name: 'Host isolation exception IP edit',
          entries: entries.map((entry) => ({ ...entry, value: SEEDED_IP })),
          osTypes,
        });

        await browserAuth.loginAsEndpointPolicyManager();
        await artifactListPage.goto(urlPath);
        await artifactListPage.waitForList(pagePrefix);
        await artifactListPage.openEditByName(pagePrefix, name);
        // Filling before the form loads the item lets the item's IP overwrite the edit.
        await expect(policyArtifactsPage.hostIsolationExceptionsIpInput).toHaveValue(SEEDED_IP);

        await policyArtifactsPage.replaceHostIsolationExceptionsIp(EDITED_IP);
        await artifactListPage.submitFlyout(pagePrefix);

        await expect(artifactListPage.flyout(pagePrefix)).toBeHidden();
        await expect(artifactListPage.cardCriteriaByName(pagePrefix, name)).toHaveText(
          `AND destination.ipIS ${EDITED_IP}`
        );
      }
    );
  }
);
