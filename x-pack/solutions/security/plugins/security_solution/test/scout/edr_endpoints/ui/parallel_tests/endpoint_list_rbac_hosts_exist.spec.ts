/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BulkGetPackagePoliciesResponse } from '@kbn/fleet-plugin/common';
import { PACKAGE_POLICY_API_ROUTES } from '@kbn/fleet-plugin/common';
import { APP_LOAD_TIMEOUT_MS, type ScoutPage } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { fetchEndpointMetadata } from '../../../../../scripts/endpoint/common/endpoint_metadata_services';
import {
  seedEndpointHosts,
  type SeededEndpointHosts,
} from '../../../edr_response_actions/common/seed_endpoint_hosts';
import {
  PARALLEL_HOST_SEED_TIMEOUT_MS,
  requireHost,
} from '../../../edr_response_actions/common/get_file_spec_helpers';
import { scopeKbnClientToSpace } from '../../../edr_response_actions/common/scope_kbn_client_to_space';
import { FEATURE_PRIVILEGES, getEndpointListRole } from '../fixtures/roles';
import { spaceTest, tags } from '../fixtures';

const POLICY_MANAGEMENT_READ_OR_ALL = ['read', 'all'] as const;
// Fleet and Integrations only decide whether the page sends `_bulk_get`, never whether the
// policy is a link, and policy management read or all makes it send `_bulk_get` whatever they
// are, so with policy management the none/none and all/all corners cover both code paths.
const FLEET_AND_INTEGRATIONS_CORNERS = ['none', 'all'] as const;

const isPackagePoliciesBulkGet = (url: string): boolean =>
  new URL(url).pathname.endsWith(PACKAGE_POLICY_API_ROUTES.BULK_GET_PATTERN);

const waitForPackagePoliciesBulkGet = (page: ScoutPage): ReturnType<ScoutPage['waitForResponse']> =>
  page.waitForResponse((response) => isPackagePoliciesBulkGet(response.url()), {
    timeout: APP_LOAD_TIMEOUT_MS,
  });

/** Collects the URL of every `_bulk_get` request the page sends from now on. */
const recordPackagePoliciesBulkGetRequests = (page: ScoutPage): string[] => {
  const urls: string[] = [];
  page.on('request', (request) => {
    if (isPackagePoliciesBulkGet(request.url())) {
      urls.push(request.url());
    }
  });
  return urls;
};

spaceTest.describe(
  'Endpoint list RBAC with a host and its Defend policy',
  { tag: tags.stateful.classic },
  () => {
    let seeded: SeededEndpointHosts | undefined;
    let policyId: string | undefined;

    const requirePolicyId = (): string => {
      if (!policyId) {
        throw new Error('The seeded host has no applied policy id');
      }
      return policyId;
    };

    spaceTest.beforeAll(async ({ esClient, kbnClient, scoutSpace, config }) => {
      spaceTest.setTimeout(PARALLEL_HOST_SEED_TIMEOUT_MS);
      await scoutSpace.setSolutionView('security');
      seeded = await seedEndpointHosts({
        esClient,
        kbnClient,
        spaceId: scoutSpace.id,
        config,
        count: 1,
        isolation: false,
      });
      const { agentId } = requireHost(seeded);
      const { metadata } = await fetchEndpointMetadata(
        scopeKbnClientToSpace(kbnClient, scoutSpace.id),
        agentId
      );
      policyId = metadata.Endpoint.policy.applied.id;
    });

    spaceTest.afterAll(async () => {
      await seeded?.cleanup();
    });

    for (const policyManagement of POLICY_MANAGEMENT_READ_OR_ALL) {
      for (const fleet of FLEET_AND_INTEGRATIONS_CORNERS) {
        spaceTest(
          `shows the policy link with policy management ${policyManagement}, fleet ${fleet} and integrations ${fleet}`,
          async ({ browserAuth, page, pageObjects, scoutSpace }) => {
            const { hostname } = requireHost(seeded);
            const seededPolicyId = requirePolicyId();
            const { endpointList } = pageObjects;

            await browserAuth.loginWithCustomRole(
              getEndpointListRole({ fleet, integrations: fleet, policyManagement })
            );

            await spaceTest.step('Fleet _bulk_get returns the host policy', async () => {
              // The list sends `_bulk_get` to find which host policies still exist. The link
              // renders before it answers, so it only proves the policy exists once the
              // response has been applied.
              const [bulkGet] = await Promise.all([
                waitForPackagePoliciesBulkGet(page),
                endpointList.goto(),
              ]);
              expect(bulkGet.status()).toBe(200);
              const { items }: BulkGetPackagePoliciesResponse = await bulkGet.json();
              expect(items.map(({ id }) => id)).toContain(seededPolicyId);
            });

            await spaceTest.step('the policy name links to the policy', async () => {
              await expect(endpointList.policyNameFor(hostname)).toBeVisible();
              await expect(endpointList.policyNotFoundMessageFor(hostname)).toBeHidden();
              await expect(endpointList.policyLinkFor(hostname)).toBeVisible();
              await expect(endpointList.policyLinkFor(hostname)).toHaveAttribute(
                'href',
                new RegExp(
                  `/s/${scoutSpace.id}/app/security/administration/policy/${seededPolicyId}/settings$`
                )
              );
            });
          }
        );
      }
    }

    for (const fleet of FEATURE_PRIVILEGES) {
      for (const integrations of FEATURE_PRIVILEGES) {
        const title = `hides the policy link with policy management none, fleet ${fleet} and integrations ${integrations}`;
        // Without policy management the page checks the host policy only when the user can read
        // both Fleet and Integrations, and it swallows a failed check, so the recorded requests
        // and the response are the only evidence of it.
        const sendsBulkGet = fleet !== 'none' && integrations !== 'none';

        if (sendsBulkGet) {
          spaceTest(title, async ({ browserAuth, page, pageObjects }) => {
            const { hostname } = requireHost(seeded);
            const seededPolicyId = requirePolicyId();
            const { endpointList } = pageObjects;

            await browserAuth.loginWithCustomRole(getEndpointListRole({ fleet, integrations }));
            const bulkGetRequests = recordPackagePoliciesBulkGetRequests(page);

            await spaceTest.step('Fleet _bulk_get returns the host policy', async () => {
              const [bulkGet] = await Promise.all([
                waitForPackagePoliciesBulkGet(page),
                endpointList.goto(),
              ]);
              expect(bulkGet.status()).toBe(200);
              const { items }: BulkGetPackagePoliciesResponse = await bulkGet.json();
              expect(items.map(({ id }) => id)).toContain(seededPolicyId);
            });

            await spaceTest.step('the policy name is plain text', async () => {
              await expect(endpointList.policyNameFor(hostname)).toBeVisible();
              // Proves the recorder sees the request, so the cases without it are not vacuous.
              expect(bulkGetRequests.length).toBeGreaterThan(0);
              await expect(endpointList.policyNotFoundMessageFor(hostname)).toBeHidden();
              await expect(endpointList.policyCellAnchorsFor(hostname)).toHaveCount(0);
            });
          });
        } else {
          spaceTest(title, async ({ browserAuth, page, pageObjects }) => {
            const { hostname } = requireHost(seeded);
            const { endpointList } = pageObjects;

            await browserAuth.loginWithCustomRole(getEndpointListRole({ fleet, integrations }));
            const bulkGetRequests = recordPackagePoliciesBulkGetRequests(page);
            await endpointList.goto();

            await expect(endpointList.policyNameFor(hostname)).toBeVisible();
            // The page would send `_bulk_get` as soon as the list response arrives, before the
            // row renders, so no request by now means it was skipped.
            expect(bulkGetRequests).toStrictEqual([]);
            await expect(endpointList.policyNotFoundMessageFor(hostname)).toBeHidden();
            await expect(endpointList.policyCellAnchorsFor(hostname)).toHaveCount(0);
          });
        }
      }
    }
  }
);
