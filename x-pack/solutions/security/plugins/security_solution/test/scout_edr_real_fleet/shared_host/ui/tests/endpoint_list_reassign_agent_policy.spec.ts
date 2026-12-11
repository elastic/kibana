/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { APP_LOAD_TIMEOUT_MS } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import type { IndexedFleetEndpointPolicyResponse } from '../../../../../common/endpoint/data_loaders/index_fleet_endpoint_policy';
import { waitForAppliedEndpointPolicyWithKbnClient } from '../../../fixtures/applied_endpoint_policy';
import { readPackagePolicyRevision } from '../../../fixtures/package_policy_revision';
import { test } from '../fixtures';
import {
  getAgentPolicyId,
  reassignAgentPolicy,
  waitForAssignedAgentPolicy,
} from '../fixtures/agent_policy_reassign';
import { expectHostInMetadataList } from '../fixtures/endpoint_metadata_list';
import {
  createEndpointPolicy,
  deleteEndpointPolicy,
  getCreatedPackagePolicy,
} from '../fixtures/endpoint_policy';

const TEST_TIMEOUT_MS = 15 * 60 * 1000;

test.describe(
  'Endpoint list agent policy reassignment',
  { tag: ['@local-stateful-classic', '@local-serverless-security_complete'] },
  () => {
    test.setTimeout(TEST_TIMEOUT_MS);

    let reassignment:
      | { originalAgentPolicyId: string; targetPolicy?: IndexedFleetEndpointPolicyResponse }
      | undefined;

    test.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsPlatformEngineer();
    });

    test.afterEach(async ({ kbnClient, log, enrolledEndpoint }) => {
      const current = reassignment;
      reassignment = undefined;
      if (!current) {
        return;
      }

      const { agentId, packagePolicyId } = enrolledEndpoint;
      const { originalAgentPolicyId, targetPolicy } = current;
      // Later specs of this worker share the host: put it back on its policy before they run.
      if ((await getAgentPolicyId(kbnClient, agentId)) !== originalAgentPolicyId) {
        await reassignAgentPolicy(kbnClient, agentId, originalAgentPolicyId);
      }
      await waitForAssignedAgentPolicy(kbnClient, agentId, originalAgentPolicyId);
      await waitForAppliedEndpointPolicyWithKbnClient(kbnClient, agentId, {
        packagePolicyId,
        minimumRevision: await readPackagePolicyRevision(kbnClient, packagePolicyId),
        failOnUnacceptedStatus: true,
        log,
      });

      // Only after the restore: Fleet rejects deleting a policy the agent is still on, and that error would hide the restore failure.
      if (targetPolicy) {
        await deleteEndpointPolicy(kbnClient, targetPolicy);
      }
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
      const { id: targetPackagePolicyId } = getCreatedPackagePolicy(targetPolicy);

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

      await test.step('Fleet records the new agent policy', async () => {
        await waitForAssignedAgentPolicy(kbnClient, agentId, targetAgentPolicyId);
      });

      await test.step('the host applies the new endpoint policy', async () => {
        await waitForAppliedEndpointPolicyWithKbnClient(kbnClient, agentId, {
          packagePolicyId: targetPackagePolicyId,
          minimumRevision: await readPackagePolicyRevision(kbnClient, targetPackagePolicyId),
          failOnUnacceptedStatus: true,
          log,
        });
      });
    });
  }
);
