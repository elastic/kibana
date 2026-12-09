/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { APP_LOAD_TIMEOUT_MS } from '@kbn/scout-security';
import type { KbnClient } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import type { IndexedFleetEndpointPolicyResponse } from '../../../../../common/endpoint/data_loaders/index_fleet_endpoint_policy';
import { fetchEndpointMetadataList } from '../../../../../scripts/endpoint/common/endpoint_metadata_services';
import { waitForAppliedEndpointPolicyWithKbnClient } from '../../../fixtures/applied_endpoint_policy';
import {
  readPackagePolicyRevision,
  waitForStablePackagePolicyRevision,
} from '../../../fixtures/package_policy_revision';
import { test } from '../fixtures';
import {
  getAgentPolicyId,
  reassignAgentPolicy,
  waitForAppliedAgentPolicy,
} from '../fixtures/agent_policy_reassign';
import { createEndpointPolicy, deleteEndpointPolicy } from '../fixtures/endpoint_policy';

/** Same budget as the applied-policy wait: the list shows what the host reports, on a 10s auto-refresh. */
const ROW_UPDATE_TIMEOUT_MS = 180_000;
const TEST_TIMEOUT_MS = 15 * 60 * 1000;

/** Fails on the known cause of #218441 and #219860 (the host drops out of the list) before any UI assertion. */
const expectHostInMetadataList = async (kbnClient: KbnClient, agentId: string): Promise<void> => {
  const { data } = await fetchEndpointMetadataList(kbnClient, {
    kuery: `united.endpoint.agent.id: "${agentId}"`,
  });
  expect(
    data.map(({ metadata }) => metadata.agent.id),
    `agent ${agentId} in the endpoint metadata list`
  ).toContain(agentId);
};

test.describe(
  'Endpoint list policy',
  { tag: ['@local-stateful-classic', '@local-serverless-security_complete'] },
  () => {
    test.setTimeout(TEST_TIMEOUT_MS);

    let reassignment:
      | { originalAgentPolicyId: string; targetPolicy?: IndexedFleetEndpointPolicyResponse }
      | undefined;

    test.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPlatformEngineer();
    });

    test.afterEach(async ({ kbnClient, enrolledEndpoint }) => {
      const current = reassignment;
      reassignment = undefined;
      if (!current) {
        return;
      }

      const { agentId } = enrolledEndpoint;
      const { originalAgentPolicyId, targetPolicy } = current;
      try {
        // Later specs of this worker share the host: put it back on its policy before they run.
        if ((await getAgentPolicyId(kbnClient, agentId)) !== originalAgentPolicyId) {
          await reassignAgentPolicy(kbnClient, agentId, originalAgentPolicyId);
        }
        await waitForAppliedAgentPolicy(kbnClient, agentId, originalAgentPolicyId);
      } finally {
        if (targetPolicy) {
          await deleteEndpointPolicy(kbnClient, targetPolicy);
        }
      }
    });

    test('a policy saved from the endpoint list is applied by the host and shown on its row', async ({
      page,
      pageObjects,
      kbnClient,
      log,
      enrolledEndpoint,
    }) => {
      const { agentId, hostname, packagePolicyId } = enrolledEndpoint;
      const { endpointList, policySettings } = pageObjects;
      const blocklistSwitch = policySettings.blocklistSwitch('windows');
      const readRevision = () => readPackagePolicyRevision(kbnClient, packagePolicyId);

      const baselineRevision = await test.step('the host applies the settled policy', async () => {
        const settled = await waitForStablePackagePolicyRevision(readRevision);
        await waitForAppliedEndpointPolicyWithKbnClient(kbnClient, agentId, {
          minimumRevision: settled,
          packagePolicyId,
          log,
        });
        return settled;
      });

      const openPolicyFromRow = async () => {
        await endpointList.goto();
        await endpointList.policyLinkFor(hostname).click();
        await blocklistSwitch.waitFor({ state: 'visible', timeout: APP_LOAD_TIMEOUT_MS });
      };

      await test.step('the enrolled host is on the list', async () => {
        await endpointList.goto();
        await expect(endpointList.rowFor(hostname)).toBeVisible();
      });

      const blocklistEnabled = await test.step('open the policy from the host row', async () => {
        await endpointList.policyLinkFor(hostname).click();
        await expect(page).toHaveURL(
          (url) =>
            url.pathname === `/app/security/administration/policy/${packagePolicyId}/settings`
        );
        await expect(blocklistSwitch).toBeVisible({ timeout: APP_LOAD_TIMEOUT_MS });
        return blocklistSwitch.isChecked();
      });

      await test.step('toggle the Windows blocklist and save', async () => {
        await blocklistSwitch.setChecked(!blocklistEnabled);
        await expect(blocklistSwitch).toBeChecked({ checked: !blocklistEnabled });
        await expect(policySettings.saveButton).toBeEnabled();
        // A reload by URL would drop the endpoint list back link, so a redo reopens the policy from the row.
        await policySettings.saveAndRedoOnConflict(packagePolicyId, async () => {
          await openPolicyFromRow();
          await blocklistSwitch.setChecked(!blocklistEnabled);
        });
      });

      await test.step('the back link returns to the endpoint list', async () => {
        await policySettings.backLink.click();
        await expect(page).toHaveURL(
          (url) => url.pathname === '/app/security/administration/endpoints'
        );
        await expect(endpointList.table).toBeVisible({ timeout: APP_LOAD_TIMEOUT_MS });
      });

      const savedRevision = await waitForStablePackagePolicyRevision(readRevision);
      expect(savedRevision).toBeGreaterThan(baselineRevision);

      await test.step('the host is still in the endpoint metadata list', async () => {
        await expectHostInMetadataList(kbnClient, agentId);
      });

      const appliedRevision = await test.step('the host applies the saved policy', async () => {
        const applied = await waitForAppliedEndpointPolicyWithKbnClient(kbnClient, agentId, {
          minimumRevision: savedRevision,
          packagePolicyId,
          failOnUnacceptedStatus: true,
          log,
        });
        expect(applied).toBeGreaterThanOrEqual(savedRevision);
        return applied;
      });

      await test.step('the host row shows the applied revision and a successful status', async () => {
        await expect(endpointList.policyRevisionFor(hostname)).toHaveText(
          `rev. ${appliedRevision}`,
          { timeout: ROW_UPDATE_TIMEOUT_MS }
        );
        await expect(endpointList.policyStatusFor(hostname)).toHaveText('Success', {
          timeout: ROW_UPDATE_TIMEOUT_MS,
        });
        // Out-of-date shows only in the seconds before the host applies, so this cannot be made to fail here.
        await expect(endpointList.policyOutOfDateFor(hostname)).toBeHidden();
      });
    });

    test('an endpoint reassigned to another agent policy from the endpoint list applies it', async ({
      page,
      pageObjects,
      kbnClient,
      log,
      enrolledEndpoint,
    }) => {
      const { agentId, hostname } = enrolledEndpoint;
      const { endpointList, fleetAgentReassign } = pageObjects;

      reassignment = { originalAgentPolicyId: await getAgentPolicyId(kbnClient, agentId) };
      const targetPolicy = await createEndpointPolicy(
        kbnClient,
        log,
        `endpoint-list-reassign-${Date.now()}`
      );
      reassignment.targetPolicy = targetPolicy;
      const [{ id: targetAgentPolicyId, name: targetAgentPolicyName }] = targetPolicy.agentPolicies;

      await test.step('open Reassign agent policy from the host row', async () => {
        await endpointList.goto();
        await endpointList.openRowActions(hostname);
        await expect(endpointList.reassignPolicyMenuItem).toHaveText('Reassign agent policy');
        await endpointList.reassignPolicyMenuItem.click();
        await expect(page).toHaveURL((url) => url.pathname === `/app/fleet/agents/${agentId}`);
        await expect(fleetAgentReassign.modal).toBeVisible({ timeout: APP_LOAD_TIMEOUT_MS });
      });

      await test.step('assign the new agent policy', async () => {
        await fleetAgentReassign.selectAgentPolicy(targetAgentPolicyName);
        await expect(fleetAgentReassign.confirmButton).toBeEnabled();
        await fleetAgentReassign.confirm();
      });

      await test.step('the host is still in the endpoint metadata list', async () => {
        await expectHostInMetadataList(kbnClient, agentId);
      });

      await test.step('the host reports the new agent policy applied', async () => {
        await waitForAppliedAgentPolicy(kbnClient, agentId, targetAgentPolicyId);
      });
    });
  }
);
