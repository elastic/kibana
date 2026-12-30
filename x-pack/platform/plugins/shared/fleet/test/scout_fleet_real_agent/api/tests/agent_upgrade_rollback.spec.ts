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
import { resolveOlderAgentVersion } from '../fixtures/real_fleet';
import { uploadTestPackage } from '../fixtures/test_package';
import type { UploadedTestPackage } from '../fixtures/test_package';

const API_VERSION_HEADER = { 'elastic-api-version': '2023-10-31' };
const POLL_TIMEOUT_MS = 3 * 60 * 1000;
const POLL_INTERVALS_MS = [2000, 3000, 5000];
const TEST_TIMEOUT_MS = 20 * 60 * 1000;

const PACKAGE_NAME = 'agent_version_condition';
// `agent.version: ^9.3.0` in the manifest: the input is only in the policies of the agents from 9.3 on
const PACKAGE_VERSION = '1.1.0';
const AGENT_VERSION_CONDITION = '^9.3.0';
const INPUT_TYPE = 'test_input';
// The agent runs a component for the input, failed: `test_input` is not a real input
const INPUT_COMPONENT_ID = `${INPUT_TYPE}-default`;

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

interface SwappedAgent {
  title: string;
  /** The version the agent enrolls with, and goes back to on a rollback in the same major. */
  olderVersion: string;
  agent: EnrolledAgent;
}

const getAgentDoc = async (esClient: EsClient, agentId: string) =>
  (await esClient.get<FleetAgentDoc>({ index: '.fleet-agents', id: agentId }))._source!;

const toMinor = (version: string) => {
  const { major, minor } = semver.coerce(version)!;
  return `${major}.${minor}`;
};

/** Whether the condition lets the variant of the version through: Fleet evaluates it at `major.minor.0`. */
const isConditionMet = (version: string) =>
  semver.satisfies(`${toMinor(version)}.0`, AGENT_VERSION_CONDITION);

/**
 * Agents upgraded to the stack version, and rolled back within the major, on the same agent id, as
 * their image is replaced on the same agent state: each version change must move the agent to the policy of its new
 * minor version, with the inputs of that version.
 */
apiTest.describe(
  'Agent upgrades and rollbacks with version specific policies and a real Fleet Server',
  { tag: ['@local-stateful-classic'] },
  () => {
    let agentPolicyId: string;
    let uploadedPackage: UploadedTestPackage;
    let agents: SwappedAgent[] = [];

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
     * Waits until each agent runs the latest revision of the variant of its version, compiled with the
     * input only when the condition lets the version through.
     */
    const expectAgentsOnVariants = async (
      esClient: EsClient,
      versions: string[],
      message: string
    ) => {
      const expected = agents.map(({ title }, index) => ({
        title,
        policyId: `${agentPolicyId}#${toMinor(versions[index])}`,
        hasInput: isConditionMet(versions[index]),
        runsInput: isConditionMet(versions[index]),
      }));

      await expect
        .poll(
          async () => {
            const policies = await getPolicyDocs(esClient);
            return Promise.all(
              agents.map(async ({ title, agent }) => {
                const doc = await getAgentDoc(esClient, agent.agentId);
                const policy = policies.get(doc.policy_id);
                return {
                  title,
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
              })
            );
          },
          { timeout: POLL_TIMEOUT_MS, intervals: POLL_INTERVALS_MS, message }
        )
        .toStrictEqual(expected);
    };

    apiTest.beforeAll(async ({ kbnClient, realFleet }) => {
      apiTest.setTimeout(TEST_TIMEOUT_MS);
      const current = semver.coerce(realFleet.agentVersion)!;
      const olderVersions = [
        {
          title: 'previous major',
          version: await resolveOlderAgentVersion(
            realFleet.agentVersion,
            `${current.major - 1}.x`,
            'FLEET_REAL_AGENT_PREVIOUS_MAJOR_VERSION'
          ),
        },
        {
          // from the previous major for a `.0` stack
          title: 'previous minor',
          version: await resolveOlderAgentVersion(
            realFleet.agentVersion,
            `<${current.major}.${current.minor}.0-0`,
            'FLEET_REAL_AGENT_PREVIOUS_MINOR_VERSION'
          ),
        },
      ];

      uploadedPackage = await uploadTestPackage(kbnClient as any, PACKAGE_NAME, PACKAGE_VERSION);
      const { data: policy } = await kbnClient.request<{ item: { id: string } }>({
        method: 'POST',
        path: '/api/fleet/agent_policies',
        headers: API_VERSION_HEADER,
        body: {
          name: `scout-agent-upgrade-${Date.now()}`,
          namespace: 'default',
          monitoring_enabled: [],
        },
      });
      agentPolicyId = policy.item.id;
      await kbnClient.request({
        method: 'POST',
        path: '/api/fleet/package_policies',
        headers: API_VERSION_HEADER,
        body: {
          name: `${PACKAGE_NAME}-agent-upgrade`,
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
                  data_stream: { type: 'logs', dataset: `${uploadedPackage.name}.test_stream` },
                },
              ],
            },
          ],
          package: { name: uploadedPackage.name, version: PACKAGE_VERSION },
        },
      });

      // the agents cannot run the test input: they are in error. With a `.0` stack, the previous
      // minor is the one of the previous major: one agent is enough.
      const uniqueOlderVersions = olderVersions.filter(
        ({ version }, index) =>
          olderVersions.findIndex((other) => other.version === version) === index
      );
      agents = await Promise.all(
        uniqueOlderVersions.map(async ({ title, version }) => ({
          title,
          olderVersion: version,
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
      await uploadedPackage?.uninstall(esClient).catch(() => undefined);
    });

    apiTest(
      'moves upgraded and rolled back agents to the policy of their new version',
      async ({ esClient, realFleet }) => {
        apiTest.setTimeout(TEST_TIMEOUT_MS);
        const stackVersions = agents.map(() => realFleet.agentVersion);
        const olderVersions = agents.map(({ olderVersion }) => olderVersion);
        // the versions are of different minors, and the upgrade across the major adds or removes the input
        expect(new Set([...olderVersions.map(toMinor), toMinor(realFleet.agentVersion)]).size).toBe(
          agents.length + 1
        );
        expect(isConditionMet(agents[0].olderVersion)).not.toBe(
          isConditionMet(realFleet.agentVersion)
        );

        await apiTest.step('agents enrolled with older versions', () =>
          expectAgentsOnVariants(
            esClient,
            olderVersions,
            'the agents should run the variant of their version'
          )
        );

        await apiTest.step('agents upgraded to the stack version', async () => {
          await Promise.all(agents.map(({ agent }) => agent.swapVersion(realFleet.agentVersion)));
          await expectAgentsOnVariants(
            esClient,
            stackVersions,
            'the upgraded agents should run the variant of the stack version'
          );
        });

        // a rollback stays in the major: the agent of the previous major is not rolled back
        const stackMajor = semver.coerce(realFleet.agentVersion)!.major;
        const rolledBack = agents.filter(
          ({ olderVersion }) => semver.coerce(olderVersion)!.major === stackMajor
        );
        if (rolledBack.length === 0) {
          return;
        }

        await apiTest.step('agent rolled back to the previous minor', async () => {
          await Promise.all(
            rolledBack.map(({ agent, olderVersion }) => agent.swapVersion(olderVersion))
          );
          await expectAgentsOnVariants(
            esClient,
            agents.map(({ olderVersion }) =>
              semver.coerce(olderVersion)!.major === stackMajor
                ? olderVersion
                : realFleet.agentVersion
            ),
            'the rolled back agent should run the variant of its version again'
          );
        });
      }
    );
  }
);
