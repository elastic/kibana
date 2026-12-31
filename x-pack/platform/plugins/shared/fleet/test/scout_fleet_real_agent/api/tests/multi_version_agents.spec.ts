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
const TEST_TIMEOUT_MS = 15 * 60 * 1000;

// `agent.version: ^9.3.0` in the manifest of the test package: the input of the package is only in
// the policies of the agents from 9.3 on
const AGENT_VERSION_CONDITION = '^9.3.0';
const PACKAGE_NAME = 'abnormal_security';
const PACKAGE_VERSION = '1.12.0';
const PACKAGE_POLICY_NAME = 'abnormal_security-multi-version';
const INPUT_TYPE = 'cel';

interface FleetAgentDoc {
  policy_id: string;
  agent_policy_id?: string;
  policy_revision_idx?: number;
  components?: Array<{ type: string }>;
}

interface PolicyInput {
  name?: string;
  streams?: Array<{ interval?: string }>;
}

interface FleetPolicyDoc {
  policy_id: string;
  revision_idx: number;
  data: { inputs: PolicyInput[] };
}

interface VersionedAgent {
  /** The version the agent enrolled with, which names it in the assertions. */
  enrolledVersion: string;
  /** The version the agent runs, changed by upgrades and rollbacks. */
  version: string;
  agent: EnrolledAgent;
}

const toMinor = (version: string) => {
  const { major, minor } = semver.coerce(version)!;
  return `${major}.${minor}`;
};

/** Whether the condition lets the input into the variant of the version, e.g. `9.4` or `9.4.6`. */
const isConditionMet = (variantVersion: string) =>
  isConditionMetForVariant(variantVersion, AGENT_VERSION_CONDITION);

const getPackagePolicyBody = (agentPolicyId: string, packageName: string, interval: string) => ({
  name: PACKAGE_POLICY_NAME,
  namespace: 'default',
  policy_id: agentPolicyId,
  enabled: true,
  inputs: [
    {
      policy_template: PACKAGE_NAME,
      type: INPUT_TYPE,
      enabled: true,
      vars: {
        url: { value: 'https://api.abnormalplatform.com', type: 'text' },
        access_token: { value: 'token', type: 'password' },
      },
      streams: [
        {
          enabled: true,
          data_stream: { type: 'logs', dataset: `${packageName}.audit` },
          vars: {
            initial_interval: { value: '24h', type: 'text' },
            interval: { value: interval, type: 'text' },
            page_size: { value: 100, type: 'text' },
            http_client_timeout: { value: '30s', type: 'text' },
            tags: { value: ['forwarded', 'abnormal_security-audit'], type: 'text' },
          },
        },
      ],
    },
  ],
  package: { name: packageName, version: PACKAGE_VERSION },
});

const getAgentDoc = async (esClient: EsClient, agentId: string) =>
  (await esClient.get<FleetAgentDoc>({ index: '.fleet-agents', id: agentId }))._source!;

/**
 * Agents of several minor versions share one agent policy with an agent version condition: each is
 * moved to the policy of its minor version, compiled for its version, and edits reach all of them.
 * Upgrades and rollbacks, done by replacing the image of an agent on the same agent state, move the
 * agent to the policy of its new minor version.
 */
apiTest.describe(
  'Agents of several versions on one policy with a real Fleet Server',
  { tag: ['@local-stateful-classic'] },
  () => {
    let agentPolicyId: string;
    let packagePolicyId: string;
    let uploadedPackage: UploadedTestPackage;
    let agents: VersionedAgent[] = [];

    /** The variant of the agent version among the deployed policies: of its minor or a patch variant. */
    const getVariantOf = (variants: Map<string, FleetPolicyDoc>, version: string) => ({
      policyId: getVariantPolicyId(variants.keys(), agentPolicyId, version),
      version: getVariantVersion(variants.keys(), agentPolicyId, version),
    });

    /** Latest `.fleet-policies` doc of every version specific policy of the agent policy. */
    const getVariantPolicyDocs = async (esClient: EsClient) => {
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

    const getPackageInput = (doc: FleetPolicyDoc) =>
      doc.data.inputs.find(({ name }) => name === PACKAGE_POLICY_NAME);

    /** Waits until each agent runs the latest revision of its variant, and returns the variants. */
    const expectAgentsOnLatestVariantRevision = async (esClient: EsClient, minRevision = 0) => {
      await expect
        .poll(
          async () => {
            const variants = await getVariantPolicyDocs(esClient);
            return Promise.all(
              agents.map(async ({ enrolledVersion, version, agent }) => {
                const { policyId: variantPolicyId } = getVariantOf(variants, version);
                const variant = variants.get(variantPolicyId);
                const {
                  policy_id: policyId,
                  agent_policy_id: runningPolicyId,
                  policy_revision_idx: revision,
                } = await getAgentDoc(esClient, agent.agentId);
                // agents before 9.0 do not report the policy they run (`agent_policy_id`)
                const isOnLatest =
                  variant !== undefined &&
                  variant.revision_idx > minRevision &&
                  policyId === variantPolicyId &&
                  (runningPolicyId === undefined || runningPolicyId === variantPolicyId) &&
                  revision === variant.revision_idx;
                return `${enrolledVersion}: ${isOnLatest}`;
              })
            );
          },
          {
            timeout: POLL_TIMEOUT_MS,
            intervals: POLL_INTERVALS_MS,
            message: 'each agent should acknowledge the latest revision of its variant',
          }
        )
        .toStrictEqual(agents.map(({ enrolledVersion }) => `${enrolledVersion}: true`));
      return getVariantPolicyDocs(esClient);
    };

    /**
     * Waits until each agent runs the latest revision of the variant of its version, with the input
     * only when the condition lets its version through, and a component for it.
     */
    const expectAgentsOnTheirVariants = async (esClient: EsClient) => {
      const variants = await expectAgentsOnLatestVariantRevision(esClient);
      const isConditionMetForAgent = (version: string) =>
        isConditionMet(getVariantOf(variants, version).version);
      expect(
        agents.map(
          ({ enrolledVersion, version }) =>
            `${enrolledVersion}: ${
              getPackageInput(variants.get(getVariantOf(variants, version).policyId)!) !== undefined
            }`
        )
      ).toStrictEqual(
        agents.map(
          ({ enrolledVersion, version }) => `${enrolledVersion}: ${isConditionMetForAgent(version)}`
        )
      );

      // the agents the condition lets through run the input of the package
      await expect
        .poll(
          async () =>
            Promise.all(
              agents
                .filter(({ version }) => isConditionMetForAgent(version))
                .map(async ({ agent }) =>
                  ((await getAgentDoc(esClient, agent.agentId)).components ?? []).some(
                    ({ type }) => type === INPUT_TYPE
                  )
                )
            ),
          {
            timeout: POLL_TIMEOUT_MS,
            intervals: POLL_INTERVALS_MS,
            message: `the agents should run a ${INPUT_TYPE} component`,
          }
        )
        .not.toContain(false);
    };

    /** Replaces the image of the agents, as an upgrade or a rollback that keeps their agent id. */
    const swapVersions = async (swaps: Array<{ agent: VersionedAgent; version: string }>) => {
      await Promise.all(swaps.map(({ agent, version }) => agent.agent.swapVersion(version)));
      for (const { agent, version } of swaps) {
        agent.version = version;
      }
    };

    apiTest.beforeAll(async ({ kbnClient, realFleet }) => {
      apiTest.setTimeout(TEST_TIMEOUT_MS);
      const versions = [
        ...new Set([
          realFleet.agentVersion,
          await realFleet.previousMinorVersion,
          await realFleet.previousMajorVersion,
        ]),
      ];

      uploadedPackage = await uploadTestPackage(kbnClient as any, PACKAGE_NAME, PACKAGE_VERSION);
      const { data: policy } = await kbnClient.request<{ item: { id: string } }>({
        method: 'POST',
        path: '/api/fleet/agent_policies',
        headers: API_VERSION_HEADER,
        body: {
          name: `scout-multi-version-${Date.now()}`,
          namespace: 'default',
          monitoring_enabled: [],
        },
      });
      agentPolicyId = policy.item.id;
      const { data: packagePolicy } = await kbnClient.request<{ item: { id: string } }>({
        method: 'POST',
        path: '/api/fleet/package_policies',
        headers: API_VERSION_HEADER,
        body: getPackagePolicyBody(agentPolicyId, uploadedPackage.name, '5m'),
      });
      packagePolicyId = packagePolicy.item.id;

      // the input cannot collect from a real service: the agents can be degraded
      agents = await Promise.all(
        versions.map(async (version) => ({
          enrolledVersion: version,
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
      await uploadedPackage?.uninstall(esClient).catch(() => undefined);
    });

    apiTest(
      'moves each agent to the policy of its minor version, compiled for its version',
      async ({ esClient }) => {
        apiTest.setTimeout(TEST_TIMEOUT_MS);
        // the agents are of at least two minor versions, on both sides of the condition
        expect(new Set(agents.map(({ version }) => toMinor(version))).size).toBe(agents.length);
        expect(agents.some(({ version }) => isConditionMet(toMinor(version)))).toBe(true);
        expect(agents.some(({ version }) => !isConditionMet(toMinor(version)))).toBe(true);

        await expectAgentsOnTheirVariants(esClient);
      }
    );

    apiTest(
      'an integration edit reaches the agents of every version',
      async ({ esClient, kbnClient }) => {
        apiTest.setTimeout(TEST_TIMEOUT_MS);
        const variantsBefore = await expectAgentsOnLatestVariantRevision(esClient);
        const minRevision = Math.max(
          ...agents.map(
            ({ version }) =>
              variantsBefore.get(getVariantOf(variantsBefore, version).policyId)!.revision_idx
          )
        );

        await kbnClient.request({
          method: 'PUT',
          path: `/api/fleet/package_policies/${packagePolicyId}`,
          headers: API_VERSION_HEADER,
          body: getPackagePolicyBody(agentPolicyId, uploadedPackage.name, '10m'),
        });

        const variants = await expectAgentsOnLatestVariantRevision(esClient, minRevision);
        // the edit is in the variants with the input, the others still have no input
        expect(
          agents.map(({ enrolledVersion, version }) => {
            const { policyId } = getVariantOf(variants, version);
            const input = getPackageInput(variants.get(policyId)!);
            return `${enrolledVersion}: ${input ? input.streams?.[0]?.interval : 'no input'}`;
          })
        ).toStrictEqual(
          agents.map(
            ({ enrolledVersion, version }) =>
              `${enrolledVersion}: ${
                isConditionMet(getVariantOf(variants, version).version) ? '10m' : 'no input'
              }`
          )
        );
      }
    );

    apiTest(
      'moves upgraded and rolled back agents to the policy of their new version',
      async ({ esClient, realFleet }) => {
        apiTest.setTimeout(TEST_TIMEOUT_MS);
        const stackMajor = semver.coerce(realFleet.agentVersion)!.major;
        const olderAgents = agents.filter(({ version }) => version !== realFleet.agentVersion);
        // the upgrade across the major adds or removes the input
        expect(
          olderAgents.some(
            ({ version }) =>
              isConditionMet(toMinor(version)) !== isConditionMet(toMinor(realFleet.agentVersion))
          )
        ).toBe(true);

        await apiTest.step('agents upgraded to the stack version', async () => {
          await swapVersions(
            olderAgents.map((agent) => ({ agent, version: realFleet.agentVersion }))
          );
          await expectAgentsOnTheirVariants(esClient);
        });

        // a rollback stays in the major: the agent of the previous major is not rolled back
        const rolledBack = olderAgents.filter(
          ({ enrolledVersion }) => semver.coerce(enrolledVersion)!.major === stackMajor
        );
        if (rolledBack.length === 0) {
          return;
        }

        await apiTest.step('agent rolled back to the previous minor', async () => {
          await swapVersions(
            rolledBack.map((agent) => ({ agent, version: agent.enrolledVersion }))
          );
          await expectAgentsOnTheirVariants(esClient);
        });
      }
    );
  }
);
