/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import type { IndexedFleetEndpointPolicyResponse } from '../../../../../common/endpoint/data_loaders/index_fleet_endpoint_policy';
import { fetchEndpointMetadataList } from '../../../../../scripts/endpoint/common/endpoint_metadata_services';
import {
  createScoutEndpointPolicy,
  deleteScoutEndpointPolicy,
} from '../../../edr_artifacts/ui/fixtures/endpoint_policy';
import { scopeKbnClientToSpace } from '../../../edr_response_actions/common/scope_kbn_client_to_space';
import { getEndpointListRole } from '../fixtures/roles';
import { spaceTest, tags } from '../fixtures';

const assertNoHost = async (kbnClient: KbnClient, spaceId: string): Promise<void> => {
  const hosts = await fetchEndpointMetadataList(scopeKbnClientToSpace(kbnClient, spaceId), {
    pageSize: 100,
  });
  if (hosts.total > 0) {
    const agentIds = hosts.data.map(({ metadata }) => metadata.agent.id).join(', ');
    throw new Error(
      `Space "${spaceId}" must hold no host for the endpoint list to show an onboarding empty ` +
        `state, but it has ${hosts.total} endpoint metadata hosts, agent ids: ${agentIds}`
    );
  }
};

spaceTest.describe(
  'Endpoint list RBAC with a Defend policy and no hosts',
  { tag: tags.stateful.classic },
  () => {
    let indexedPolicy: IndexedFleetEndpointPolicyResponse | undefined;

    spaceTest.beforeAll(async ({ kbnClient, log, scoutSpace }) => {
      await assertNoHost(kbnClient, scoutSpace.id);
      indexedPolicy = await createScoutEndpointPolicy(
        kbnClient,
        log,
        `Scout policies exist ${scoutSpace.id} ${Date.now()}`,
        scoutSpace.id
      );
    });

    spaceTest.afterAll(async ({ kbnClient, log, scoutSpace }) => {
      if (indexedPolicy) {
        await deleteScoutEndpointPolicy(kbnClient, log, indexedPolicy, scoutSpace.id);
      }
    });

    for (const integrations of ['all', 'read'] as const) {
      spaceTest(
        `shows the hosts onboarding with fleet all and integrations ${integrations}`,
        async ({ browserAuth, pageObjects }) => {
          const { endpointListEmptyState } = pageObjects;

          await browserAuth.loginWithCustomRole(
            getEndpointListRole({ fleet: 'all', integrations })
          );
          await endpointListEmptyState.goto(endpointListEmptyState.onboardingSteps);

          await expect(endpointListEmptyState.emptyHostsTable).toBeVisible();
          await expect(endpointListEmptyState.onboardingSteps).toBeVisible();
          await expect(endpointListEmptyState.emptyPolicyTable).toBeHidden();
        }
      );
    }

    // Fleet's `fleet.all` authz needs Fleet `all` and Integrations `read` or `all`; without it the page
    // shows the policy onboarding without Fleet access, even when the Defend policy is listed.
    for (const { fleet, integrations } of [
      { fleet: 'all', integrations: 'none' },
      { fleet: 'read', integrations: 'all' },
    ] as const) {
      spaceTest(
        `hides the hosts onboarding with fleet ${fleet} and integrations ${integrations}`,
        async ({ browserAuth, pageObjects }) => {
          const { endpointListEmptyState } = pageObjects;

          await browserAuth.loginWithCustomRole(getEndpointListRole({ fleet, integrations }));
          await endpointListEmptyState.goto();

          await expect(endpointListEmptyState.emptyPolicyTable).toBeVisible();
          // `noFleetAccess` renders under the same loaded-privileges condition as the button.
          await expect(endpointListEmptyState.noFleetAccess).toBeVisible();
          await expect(endpointListEmptyState.onboardingStartButton).toBeHidden();
        }
      );
    }
  }
);
