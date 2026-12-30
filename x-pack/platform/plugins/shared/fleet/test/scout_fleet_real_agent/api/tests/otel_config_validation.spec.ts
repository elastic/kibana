/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semver from 'semver';
import type { EsClient } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { apiTest } from '../fixtures';
import { getCollectorConfig, validateCollectorConfig } from '../fixtures/otel_validate';
import { resolveOlderAgentVersion } from '../fixtures/real_fleet';
import { uploadTestPackage } from '../fixtures/test_package';
import type { UploadedTestPackage } from '../fixtures/test_package';

const API_VERSION_HEADER = { 'elastic-api-version': '2023-10-31' };
const POLL_TIMEOUT_MS = 2 * 60 * 1000;
const POLL_INTERVALS_MS = [2000, 3000, 5000];
const TEST_TIMEOUT_MS = 15 * 60 * 1000;

/** OpenTelemetry input packages: metrics only, and logs, metrics and traces with dynamic routing. */
const OTEL_PACKAGES = [
  { name: 'hostmetrics_input_otel', version: '0.0.1', policyTemplate: 'hostmetricsreceiver' },
  { name: 'test_otel_dynamic', version: '1.0.0', policyTemplate: 'otlpreceiver' },
];

interface FleetPolicyDoc {
  policy_id: string;
  revision_idx: number;
  data: Record<string, unknown>;
}

/**
 * The OpenTelemetry collector configuration that Fleet renders must be accepted by the agents of
 * every version that get it: a collector fails on keys and components it does not know, which stops
 * all its inputs. Each agent version validates the configuration of the policy it would run with
 * `elastic-agent otel validate`, from its own image.
 */
apiTest.describe(
  'OpenTelemetry collector configuration accepted by the agents of every version',
  { tag: ['@local-stateful-classic'] },
  () => {
    let agentPolicyId: string;
    const packagePolicyIds: string[] = [];
    const uploadedPackages: UploadedTestPackage[] = [];

    /** Latest `.fleet-policies` doc of each policy of the agent policy. */
    const getPolicyDocs = async (esClient: EsClient) => {
      const response = await esClient.search<FleetPolicyDoc>({
        index: '.fleet-policies',
        size: 100,
        query: { term: { policy_base_id: agentPolicyId } },
        sort: [{ revision_idx: 'desc' }],
      });
      const latest = new Map<string, FleetPolicyDoc>();
      for (const { _source: doc } of response.hits.hits) {
        if (doc && !latest.has(doc.policy_id)) {
          latest.set(doc.policy_id, doc);
        }
      }
      return latest;
    };

    /** The policy an agent of the version runs: the variant of its minor, `#sentinel` or the policy. */
    const getPolicyOfVersion = (policies: Map<string, FleetPolicyDoc>, version: string) => {
      const { major, minor } = semver.coerce(version)!;
      return (
        policies.get(`${agentPolicyId}#${major}.${minor}`) ??
        policies.get(`${agentPolicyId}#sentinel`) ??
        policies.get(agentPolicyId)
      );
    };

    apiTest.beforeAll(async ({ kbnClient }) => {
      apiTest.setTimeout(TEST_TIMEOUT_MS);
      const { data: policy } = await kbnClient.request<{ item: { id: string } }>({
        method: 'POST',
        path: '/api/fleet/agent_policies',
        headers: API_VERSION_HEADER,
        body: {
          name: `scout-otel-validation-${Date.now()}`,
          namespace: 'default',
          monitoring_enabled: [],
        },
      });
      agentPolicyId = policy.item.id;

      for (const { name, version, policyTemplate } of OTEL_PACKAGES) {
        const uploadedPackage = await uploadTestPackage(kbnClient as any, name, version);
        uploadedPackages.push(uploadedPackage);
        const { data: packagePolicy } = await kbnClient.request<{ item: { id: string } }>({
          method: 'POST',
          path: '/api/fleet/package_policies',
          headers: API_VERSION_HEADER,
          body: {
            name: `${name}-otel-validation`,
            namespace: 'default',
            policy_ids: [agentPolicyId],
            package: { name: uploadedPackage.name, version },
            inputs: { [`${policyTemplate}-otelcol`]: { enabled: true } },
          },
        });
        packagePolicyIds.push(packagePolicy.item.id);
      }
    });

    apiTest.afterAll(async ({ esClient, kbnClient }) => {
      await kbnClient
        .request({
          method: 'POST',
          path: '/api/fleet/agent_policies/delete',
          headers: API_VERSION_HEADER,
          body: { agentPolicyId, force: true },
        })
        .catch(() => undefined);
      for (const uploadedPackage of uploadedPackages) {
        await uploadedPackage.uninstall(esClient).catch(() => undefined);
      }
    });

    apiTest(
      'the agents of the stack version, the previous minor and the previous major accept it',
      async ({ esClient, realFleet }) => {
        apiTest.setTimeout(TEST_TIMEOUT_MS);
        const current = semver.coerce(realFleet.agentVersion)!;
        // the newest patch of each minor: Kibana renders the same configuration for all patches
        const versions = [
          ...new Set([
            realFleet.agentVersion,
            await resolveOlderAgentVersion(
              realFleet.agentVersion,
              `<${current.major}.${current.minor}.0-0`,
              'FLEET_REAL_AGENT_PREVIOUS_MINOR_VERSION'
            ),
            await resolveOlderAgentVersion(
              realFleet.agentVersion,
              `${current.major - 1}.x`,
              'FLEET_REAL_AGENT_PREVIOUS_MAJOR_VERSION'
            ),
          ]),
        ];

        // the policies of all versions are deployed with the receivers of both package policies
        await expect
          .poll(
            async () => {
              const policies = await getPolicyDocs(esClient);
              return versions.map((version) => {
                const receivers = Object.keys(
                  (getPolicyOfVersion(policies, version)?.data.receivers as object) ?? {}
                );
                return packagePolicyIds.every((id) =>
                  receivers.some((receiver) => receiver.includes(id))
                );
              });
            },
            {
              timeout: POLL_TIMEOUT_MS,
              intervals: POLL_INTERVALS_MS,
              message: 'the policies should have the receivers of the package policies',
            }
          )
          .not.toContain(false);

        const policies = await getPolicyDocs(esClient);
        const results = await Promise.all(
          versions.map(async (version) => {
            const config = getCollectorConfig(getPolicyOfVersion(policies, version)!.data);
            const error = await validateCollectorConfig(version, config);
            return `${version}: ${error ?? 'valid'}`;
          })
        );
        expect(results).toStrictEqual(versions.map((version) => `${version}: valid`));
      }
    );
  }
);
