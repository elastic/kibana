/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/ui';
import type { IndexedFleetEndpointPolicyResponse } from '../../../../../common/endpoint/data_loaders/index_fleet_endpoint_policy';
import {
  createScoutEndpointPolicy,
  deleteScoutEndpointPolicy,
} from '../../../edr_response_actions/common/endpoint_policy';
import { assertNoEndpointHost } from '../fixtures/assert_no_endpoint_host';
import { getEndpointListRole } from '../fixtures/roles';
import { spaceTest, tags } from '../fixtures';

spaceTest.describe(
  'Endpoint list RBAC with a Defend policy and no hosts',
  { tag: tags.stateful.classic },
  () => {
    let indexedPolicy: IndexedFleetEndpointPolicyResponse | undefined;

    spaceTest.beforeAll(async ({ kbnClient, log, scoutSpace }) => {
      await assertNoEndpointHost(kbnClient, scoutSpace.id);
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

    // Fleet's `fleet.all` authz needs Fleet `all` and Integrations `read` or `all`; without it the
    // page shows the policy onboarding without Fleet access, even when the Defend policy is listed.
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
