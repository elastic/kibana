/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import { spaceTest } from '../fixtures';
import { ARTIFACT_LIST_PAGE_TAGS } from '../fixtures/artifact_list_suite';
import { getArtifactTabCase } from '../fixtures/artifact_tabs_test_data';

const { pagePrefix, listId, osTypes, entries, urlPath } =
  getArtifactTabCase('hostIsolationExceptions');
const SEEDED_IP = '1.2.3.4';
const EDITED_IP = '2.2.2.2/24';

// `global.setup.ts` creates the agnostic `endpoint_host_isolation_exceptions`
// list once, and no spec wipes it, so the test only creates and deletes its own
// item. Created without a policy, the item has no policy tag, so it is not
// global and does not show up on any policy tab.
spaceTest.describe(
  'Host isolation exceptions — edit the IP',
  { tag: ARTIFACT_LIST_PAGE_TAGS },
  () => {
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
