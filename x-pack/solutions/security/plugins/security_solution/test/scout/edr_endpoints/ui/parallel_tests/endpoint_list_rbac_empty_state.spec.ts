/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PACKAGE_POLICY_SAVED_OBJECT_TYPE } from '@kbn/fleet-plugin/common';
import type { KbnClient } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { fetchIntegrationPolicyList } from '../../../../../scripts/endpoint/common/fleet_services';
import { scopeKbnClientToSpace } from '../../../edr_response_actions/common/scope_kbn_client_to_space';
import { assertNoEndpointHost } from '../fixtures/assert_no_endpoint_host';
import { FEATURE_PRIVILEGES, getEndpointListRole } from '../fixtures/roles';
import { spaceTest, tags } from '../fixtures';

const assertNoDefendPolicy = async (kbnClient: KbnClient, spaceId: string): Promise<void> => {
  const policies = await fetchIntegrationPolicyList(scopeKbnClientToSpace(kbnClient, spaceId), {
    kuery: `${PACKAGE_POLICY_SAVED_OBJECT_TYPE}.package.name: endpoint`,
    perPage: 100,
  });
  if (policies.total > 0) {
    const names = policies.items.map(({ id, name }) => `${name} (${id})`).join(', ');
    throw new Error(
      `Space "${spaceId}" must hold no Defend policy for the endpoint list to show the policy ` +
        `onboarding empty state, but it has ${policies.total} Endpoint package policies: ${names}`
    );
  }
};

/**
 * Only the `ui:` mapping of deprecated feature versions is version-independent on the client, and
 * `edr_rbac/api/tests/siem_deprecated_ui_actions.spec.ts` asserts it, so these cases use the
 * current version. The `app:`/`api:` actions of deprecated versions stay covered by the
 * `endpoints_rbac_mocked_data_{hosts_exist,policies_exist}_siem_v1.cy.ts` Cypress specs.
 */
spaceTest.describe(
  'Endpoint list RBAC with neither a Defend policy nor hosts',
  { tag: tags.stateful.classic },
  () => {
    spaceTest.beforeAll(async ({ kbnClient, scoutSpace }) => {
      await Promise.all([
        assertNoDefendPolicy(kbnClient, scoutSpace.id),
        assertNoEndpointHost(kbnClient, scoutSpace.id),
      ]);
    });

    for (const fleet of FEATURE_PRIVILEGES) {
      for (const integrations of FEATURE_PRIVILEGES) {
        const canOnboard = fleet === 'all' && integrations === 'all';
        // `noFleetAccess` renders under the same loaded-privileges condition as the button, so
        // each case waits for a visible outcome before asserting the other one is absent.
        const [shown, absent] = canOnboard
          ? (['onboardingStartButton', 'noFleetAccess'] as const)
          : (['noFleetAccess', 'onboardingStartButton'] as const);

        spaceTest(
          `${
            canOnboard ? 'shows' : 'hides'
          } Add Elastic Defend with fleet ${fleet} and integrations ${integrations}`,
          async ({ browserAuth, pageObjects }) => {
            const { endpointListEmptyState } = pageObjects;

            await browserAuth.loginWithCustomRole(getEndpointListRole({ fleet, integrations }));
            await endpointListEmptyState.goto();

            await expect(endpointListEmptyState.policyOnboardingInstructions).toBeVisible();
            await expect(endpointListEmptyState[shown]).toBeVisible();
            await expect(endpointListEmptyState[absent]).toBeHidden();
          }
        );
      }
    }
  }
);
