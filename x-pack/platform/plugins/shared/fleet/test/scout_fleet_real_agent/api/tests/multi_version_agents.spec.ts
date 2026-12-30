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
  version: string;
  variantPolicyId: string;
  /** Whether the agent version condition of the package lets the input through. */
  conditionMet: boolean;
  agent: EnrolledAgent;
}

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
 */
apiTest.describe(
  'Agents of several versions on one policy with a real Fleet Server',
  { tag: ['@local-stateful-classic'] },
  () => {
    let agentPolicyId: string;
    let packagePolicyId: string;
    let uploadedPackage: UploadedTestPackage;
    let agents: VersionedAgent[] = [];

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
              agents.map(async ({ version, variantPolicyId, agent }) => {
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
                return `${version}: ${isOnLatest}`;
              })
            );
          },
          {
            timeout: POLL_TIMEOUT_MS,
            intervals: POLL_INTERVALS_MS,
            message: 'each agent should acknowledge the latest revision of its variant',
          }
        )
        .toStrictEqual(agents.map(({ version }) => `${version}: true`));
      return getVariantPolicyDocs(esClient);
    };

    apiTest.beforeAll(async ({ kbnClient, realFleet }) => {
      apiTest.setTimeout(TEST_TIMEOUT_MS);
      const current = semver.coerce(realFleet.agentVersion)!;
      const olderVersions = [
        // the minor before the stack version, from the previous major for a `.0` stack
        await resolveOlderAgentVersion(
          realFleet.agentVersion,
          `<${current.major}.${current.minor}.0-0`,
          'FLEET_REAL_AGENT_PREVIOUS_MINOR_VERSION'
        ),
        // the last minor of the previous major
        await resolveOlderAgentVersion(
          realFleet.agentVersion,
          `${current.major - 1}.x`,
          'FLEET_REAL_AGENT_PREVIOUS_MAJOR_VERSION'
        ),
      ];
      const versions = [...new Set([realFleet.agentVersion, ...olderVersions])];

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
        versions.map(async (version) => {
          const { major, minor } = semver.coerce(version)!;
          return {
            version,
            variantPolicyId: `${agentPolicyId}#${major}.${minor}`,
            // Fleet evaluates the condition for the variant, at `major.minor.0`
            conditionMet: semver.satisfies(`${major}.${minor}.0`, AGENT_VERSION_CONDITION),
            agent: await realFleet.enrollAgent(agentPolicyId, { allowUnhealthy: true, version }),
          };
        })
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
        expect(new Set(agents.map(({ variantPolicyId }) => variantPolicyId)).size).toBe(
          agents.length
        );
        expect(agents.some(({ conditionMet }) => conditionMet)).toBe(true);
        expect(agents.some(({ conditionMet }) => !conditionMet)).toBe(true);

        const variants = await expectAgentsOnLatestVariantRevision(esClient);
        for (const { version, variantPolicyId, conditionMet } of agents) {
          expect(
            getPackageInput(variants.get(variantPolicyId)!) !== undefined,
            `the variant of ${version} ${conditionMet ? 'has' : 'does not have'} the input`
          ).toBe(conditionMet);
        }

        // the agents the condition lets through run the input of the package
        await expect
          .poll(
            async () =>
              Promise.all(
                agents
                  .filter(({ conditionMet }) => conditionMet)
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
      }
    );

    apiTest(
      'an integration edit reaches the agents of every version',
      async ({ esClient, kbnClient }) => {
        apiTest.setTimeout(TEST_TIMEOUT_MS);
        const variantsBefore = await expectAgentsOnLatestVariantRevision(esClient);
        const minRevision = Math.max(
          ...agents.map(({ variantPolicyId }) => variantsBefore.get(variantPolicyId)!.revision_idx)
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
          agents.map(({ version, variantPolicyId }) => {
            const input = getPackageInput(variants.get(variantPolicyId)!);
            return `${version}: ${input ? input.streams?.[0]?.interval : 'no input'}`;
          })
        ).toStrictEqual(
          agents.map(
            ({ version, conditionMet }) => `${version}: ${conditionMet ? '10m' : 'no input'}`
          )
        );
      }
    );
  }
);
