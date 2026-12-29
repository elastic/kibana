/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { agentPolicyRouteService } from '@kbn/fleet-plugin/common';
import { PUBLIC_API_HEADERS } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import {
  deleteIndexedFleetEndpointPolicies,
  indexFleetEndpointPolicy,
  type IndexedFleetEndpointPolicyResponse,
} from '../../../../../common/endpoint/data_loaders/index_fleet_endpoint_policy';
import { apiTest, deleteAgentPoliciesNamed, ensureEndpointPackageVersion, tags } from '../fixtures';

// Setup can install the Endpoint package on a cold project.
const SUITE_TIMEOUT_MS = 5 * 60 * 1000;

apiTest.describe(
  'Agent Tamper Protection on agent policies on Security Complete',
  { tag: tags.serverless.security.complete },
  () => {
    const setupPolicyName = `scout-atp-complete-${uuidv4()}`;
    let headers: Record<string, string>;
    let indexedPolicy: IndexedFleetEndpointPolicyResponse | undefined;
    const policyNames: string[] = [];

    const uniquePolicyName = (): string => {
      const name = `scout-atp-complete-${uuidv4()}`;
      policyNames.push(name);
      return name;
    };

    apiTest.beforeAll(async ({ requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKey('platform_engineer');
      headers = { ...PUBLIC_API_HEADERS, 'kbn-xsrf': 'scout', ...apiKeyHeader };
    });

    // Looked up by name so a policy that a regressed create request stored is removed as well.
    // Cleanup failures are logged, not rethrown, so they do not fail a test whose assertions passed.
    apiTest.afterEach(async ({ apiServices, log }) => {
      for (const name of policyNames.splice(0)) {
        try {
          await deleteAgentPoliciesNamed(apiServices, name);
        } catch (error) {
          log.error(`Failed to clean up agent policy "${name}": ${error}`);
        }
      }
    });

    // Cleanup failures are logged, not rethrown, so leaked fixture policies do not fail the last test.
    apiTest.afterAll(async ({ apiServices, kbnClient, log }) => {
      try {
        if (indexedPolicy) {
          await deleteIndexedFleetEndpointPolicies(kbnClient, indexedPolicy);
          return;
        }
        // The loader creates the agent policy before the package policy, so a failed setup can leave it.
        await deleteAgentPoliciesNamed(apiServices, setupPolicyName);
      } catch (error) {
        // Playwright runs afterAll under the last test, so rethrowing would fail it even when every assertion passed.
        log.error(`Failed to clean up agent policy "${setupPolicyName}": ${error}`);
      }
    });

    apiTest(
      'allows enabling tamper protection on an agent policy with Elastic Defend',
      async ({ apiClient, kbnClient, log }) => {
        apiTest.setTimeout(SUITE_TIMEOUT_MS);

        const version = await ensureEndpointPackageVersion(kbnClient, log);
        // Fleet keeps tamper protection only on agent policies that include Elastic Defend.
        // Monitoring is off so the setup does not install or upgrade the elastic_agent package.
        indexedPolicy = await indexFleetEndpointPolicy(
          kbnClient,
          setupPolicyName,
          version,
          setupPolicyName,
          log,
          undefined,
          []
        );
        const [{ id, name }] = indexedPolicy.agentPolicies;

        const response = await apiClient.put(agentPolicyRouteService.getUpdatePath(id), {
          headers,
          body: { name, namespace: 'default', is_protected: true },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        expect(response.body.item.is_protected).toBe(true);
      }
    );

    apiTest(
      'creates an agent policy with tamper protection disabled when it is requested on create',
      async ({ apiClient }) => {
        const response = await apiClient.post(agentPolicyRouteService.getCreatePath(), {
          headers,
          body: {
            name: uniquePolicyName(),
            namespace: 'default',
            is_protected: true,
          },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        expect(response.body.item.is_protected).toBe(false);
      }
    );
  }
);
