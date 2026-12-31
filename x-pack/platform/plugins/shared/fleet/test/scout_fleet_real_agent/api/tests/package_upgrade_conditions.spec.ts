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
import type { EnrolledAgent } from '../fixtures';
import { uploadTestPackage } from '../fixtures/test_package';
import type { UploadedTestPackage } from '../fixtures/test_package';
import {
  getVariantPolicyId,
  getVariantVersion,
  isConditionMetForVariant,
} from '../fixtures/variants';

const API_VERSION_HEADER = { 'elastic-api-version': '2023-10-31' };
const POLL_TIMEOUT_MS = 3 * 60 * 1000;
const POLL_INTERVALS_MS = [2000, 3000, 5000];
const TEST_TIMEOUT_MS = 25 * 60 * 1000;

const PACKAGE_NAME = 'agent_version_condition';
const INPUT_TYPE = 'test_input';
// The agent runs a component for the input, failed: `test_input` is not a real input
const INPUT_COMPONENT_ID = `${INPUT_TYPE}-default`;

/** The versions of the test package, with the agent version condition of their manifest. */
const PACKAGE_VERSIONS: Array<{ version: string; condition?: string; title: string }> = [
  { version: '1.0.0', title: 'without a condition' },
  { version: '1.1.0', condition: '^9.3.0', title: 'that adds a condition' },
  // the 9.3 agent is a `.0`: neither its version nor its variant meets a patch-level condition
  { version: '1.2.0', condition: '>=9.3.5', title: 'that changes it to a patch-level condition' },
  { version: '1.3.0', title: 'that drops the condition' },
];

interface FleetAgentDoc {
  policy_id: string;
  agent_policy_id?: string;
  policy_revision_idx?: number;
  components?: Array<{ id: string }>;
}

interface FleetPolicyDoc {
  policy_id: string;
  revision_idx: number;
  data: { inputs: Array<{ type?: string }> };
}

interface VersionedAgent {
  version: string;
  agent: EnrolledAgent;
}

const getAgentDoc = async (esClient: EsClient, agentId: string) =>
  (await esClient.get<FleetAgentDoc>({ index: '.fleet-agents', id: agentId }))._source!;

/** The minor of the version, e.g. `9.3`. */
const toMinor = (version: string) => {
  const { major, minor } = semver.coerce(version)!;
  return `${major}.${minor}`;
};

/**
 * Package upgrades that add, change and drop an agent version condition, with agents of several
 * versions on the agent policy: each upgrade must move the agents to the right policy, and the agents
 * must run the input only when the condition lets their version through.
 */
apiTest.describe(
  'Package upgrades with agent version conditions and a real Fleet Server',
  { tag: ['@local-stateful-classic'] },
  () => {
    let agentPolicyId: string;
    let packagePolicyId: string;
    const uploadedPackages: UploadedTestPackage[] = [];
    let agents: VersionedAgent[] = [];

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

    /**
     * Waits until each agent runs the latest revision of the policy expected for the package
     * version, compiled with the input only when the condition lets the agent through.
     */
    const expectAgentsOnPackageVersion = async (
      esClient: EsClient,
      { version: packageVersion, condition }: (typeof PACKAGE_VERSIONS)[number]
    ) => {
      await expect
        .poll(
          async () => {
            const policies = await getPolicyDocs(esClient);
            const mismatches = await Promise.all(
              agents.map(async ({ version, agent }) => {
                // the variant of the agent version: of its minor, or a patch variant
                const variantVersion = getVariantVersion(policies.keys(), agentPolicyId, version);
                const conditionMet = isConditionMetForVariant(variantVersion, condition);
                const expected = {
                  policyId:
                    condition === undefined
                      ? `${agentPolicyId}#sentinel`
                      : getVariantPolicyId(policies.keys(), agentPolicyId, version),
                  hasInput: conditionMet,
                  runsInput: conditionMet,
                };

                const doc = await getAgentDoc(esClient, agent.agentId);
                const policy = policies.get(doc.policy_id);
                const actual = {
                  // the agent acknowledged the latest revision of its policy. Agents before 9.0 do
                  // not report the policy they run (`agent_policy_id`).
                  policyId:
                    policy &&
                    (doc.agent_policy_id === undefined || doc.agent_policy_id === doc.policy_id) &&
                    doc.policy_revision_idx === policy.revision_idx
                      ? doc.policy_id
                      : `${doc.policy_id} (not acknowledged)`,
                  hasInput: policy?.data.inputs.some(({ type }) => type === INPUT_TYPE) ?? false,
                  runsInput: (doc.components ?? []).some(({ id }) => id === INPUT_COMPONENT_ID),
                };
                return JSON.stringify(actual) === JSON.stringify(expected)
                  ? undefined
                  : `${version}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(
                      actual
                    )}`;
              })
            );
            return mismatches.filter((mismatch) => mismatch !== undefined);
          },
          {
            timeout: POLL_TIMEOUT_MS,
            intervals: POLL_INTERVALS_MS,
            message: `the agents should run the policy of package ${packageVersion}`,
          }
        )
        .toStrictEqual([]);
    };

    apiTest.beforeAll(async ({ kbnClient, realFleet }) => {
      apiTest.setTimeout(TEST_TIMEOUT_MS);
      const versions = [
        realFleet.agentVersion,
        // the minor of the conditions: met by `^9.3.0`, not by the patch-level `>=9.3.5`. A `.0`, so
        // that it is not on a patch variant that meets `>=9.3.5`, such as `9.3.6`
        await realFleet.resolveOlderVersion('9.3.0', 'FLEET_REAL_AGENT_CONDITION_MINOR_VERSION'),
        // a minor that no condition lets through
        await realFleet.previousMajorVersion,
      ];

      const { version: firstVersion } = PACKAGE_VERSIONS[0];
      const firstPackage = await uploadTestPackage(kbnClient as any, PACKAGE_NAME, firstVersion);
      uploadedPackages.push(firstPackage);
      const { data: policy } = await kbnClient.request<{ item: { id: string } }>({
        method: 'POST',
        path: '/api/fleet/agent_policies',
        headers: API_VERSION_HEADER,
        body: {
          name: `scout-package-upgrade-${Date.now()}`,
          namespace: 'default',
          monitoring_enabled: [],
        },
      });
      agentPolicyId = policy.item.id;
      const { data: packagePolicy } = await kbnClient.request<{ item: { id: string } }>({
        method: 'POST',
        path: '/api/fleet/package_policies',
        headers: API_VERSION_HEADER,
        body: {
          name: `${PACKAGE_NAME}-upgrade`,
          namespace: 'default',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [
            {
              policy_template: PACKAGE_NAME,
              type: INPUT_TYPE,
              enabled: true,
              streams: [
                {
                  enabled: true,
                  data_stream: { type: 'logs', dataset: `${firstPackage.name}.test_stream` },
                },
              ],
            },
          ],
          package: { name: firstPackage.name, version: firstVersion },
        },
      });
      packagePolicyId = packagePolicy.item.id;

      // the agents cannot run the test input: they are in error
      agents = await Promise.all(
        [...new Set(versions)].map(async (version) => ({
          version,
          agent: await realFleet.enrollAgent(agentPolicyId, { allowUnhealthy: true, version }),
        }))
      );
    });

    apiTest.afterAll(async ({ esClient, kbnClient }) => {
      await Promise.all(agents.map(({ agent }) => agent.stop().catch(() => undefined)));
      await kbnClient
        .request({
          method: 'POST',
          path: '/api/fleet/agents/bulk_unenroll',
          headers: API_VERSION_HEADER,
          body: { agents: `policy_base_id:"${agentPolicyId}"`, force: true, revoke: true },
        })
        .catch(() => undefined);
      await kbnClient
        .request({
          method: 'POST',
          path: '/api/fleet/agent_policies/delete',
          headers: API_VERSION_HEADER,
          body: { agentPolicyId, force: true },
        })
        .catch(() => undefined);
      // the latest version is the installed one
      await uploadedPackages
        .at(-1)
        ?.uninstall(esClient)
        .catch(() => undefined);
    });

    apiTest(
      'moves the agents to the policy of each package version, with the inputs of their version',
      async ({ esClient, kbnClient }) => {
        apiTest.setTimeout(TEST_TIMEOUT_MS);
        // the agents are on both sides of every condition
        for (const { condition } of PACKAGE_VERSIONS.filter((v) => v.condition)) {
          const met = agents.map(({ version }) =>
            isConditionMetForVariant(toMinor(version), condition)
          );
          expect(met).toContain(true);
          expect(met).toContain(false);
        }

        await apiTest.step(`package ${PACKAGE_VERSIONS[0].title}`, () =>
          expectAgentsOnPackageVersion(esClient, PACKAGE_VERSIONS[0])
        );

        for (const packageVersion of PACKAGE_VERSIONS.slice(1)) {
          await apiTest.step(`package upgrade ${packageVersion.title}`, async () => {
            uploadedPackages.push(
              await uploadTestPackage(kbnClient as any, PACKAGE_NAME, packageVersion.version)
            );
            const { data: results } = await kbnClient.request<
              Array<{ id: string; success: boolean }>
            >({
              method: 'POST',
              path: '/api/fleet/package_policies/upgrade',
              headers: API_VERSION_HEADER,
              // the agents the condition does not let through lose the input: the upgrade is blocked
              // unless acknowledged
              body: {
                packagePolicyIds: [packagePolicyId],
                acknowledge_agent_version_incompatibility: true,
              },
            });
            expect(results).toStrictEqual([
              expect.objectContaining({ id: packagePolicyId, success: true }),
            ]);

            await expectAgentsOnPackageVersion(esClient, packageVersion);
          });
        }
      }
    );
  }
);
