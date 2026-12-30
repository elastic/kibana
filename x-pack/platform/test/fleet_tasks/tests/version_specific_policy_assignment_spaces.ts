/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import semver from 'semver';

import { AGENT_POLICY_VERSION_SEPARATOR } from '@kbn/fleet-plugin/common/constants';
import type { FtrProviderContextWithServices } from '../ftr_provider_context';
import { cleanupAgentDocs, createAgentDoc, uploadTestPackage } from '../helpers';

const TASK_INTERVAL_MS = 30000; // as set in the config
// `conditions.agent.version: ^9.3.0` in the manifest: the input is only in the policies of 9.3 on
const PACKAGE_NAME = 'agent_version_condition';
const PACKAGE_VERSION = '1.1.0';
const INPUT_TYPE = 'test_input';

interface FleetPolicyDoc {
  policy_id: string;
  revision_idx: number;
  data: {
    inputs: Array<{ name?: string; type?: string }>;
    agent?: { protection?: { uninstall_token_hash?: string } };
  };
}

export default function (providerContext: FtrProviderContextWithServices) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const es = getService('es');
  const retry = getService('retry');
  const spaces = getService('spaces');
  const kibanaServer = getService('kibanaServer');

  const waitForTask = () => new Promise((resolve) => setTimeout(resolve, TASK_INTERVAL_MS + 5000));

  const getAgentPolicyId = async (agentId: string): Promise<string> =>
    (await es.get<{ policy_id: string }>({ index: '.fleet-agents', id: agentId }))._source!
      .policy_id;

  /** Latest `.fleet-policies` document of the base policy and each of its variants. */
  const getLatestFleetPolicies = async (baseId: string) => {
    await es.indices.refresh({ index: '.fleet-policies' });
    const { hits } = await es.search<FleetPolicyDoc>({
      index: '.fleet-policies',
      query: { term: { policy_base_id: baseId } },
      sort: [{ revision_idx: 'desc' }],
      size: 100,
    });
    const latest = new Map<string, FleetPolicyDoc>();
    for (const { _source: doc } of hits.hits) {
      if (doc && !latest.has(doc.policy_id)) {
        latest.set(doc.policy_id, doc);
      }
    }
    return latest;
  };

  // The task deploys the policies of every space with a client of the default space: the variants of
  // a policy in another space must still be compiled from its own package policies and uninstall token.
  describe('Version specific policy assignment in a non-default space', () => {
    const spaceId = `vsp-space-${Date.now()}`;
    const spaceUrl = `/s/${spaceId}`;
    let policyId: string;
    let packagePolicyId: string;
    let currentVersion: string;
    let currentVariantId: string;
    let olderVariantId: string;

    before(async () => {
      const kibanaVersion = semver.coerce(await kibanaServer.version.get())!;
      currentVersion = `${kibanaVersion.major}.${kibanaVersion.minor}.0`;
      await supertest.post('/api/fleet/setup').set('kbn-xsrf', 'xxxx').expect(200);
      await spaces.createTestSpace(spaceId);
      await uploadTestPackage(providerContext, PACKAGE_NAME, PACKAGE_VERSION, spaceId);

      const { body: agentPolicyResponse } = await supertest
        .post(`${spaceUrl}/api/fleet/agent_policies`)
        .set('kbn-xsrf', 'xxxx')
        .send({ name: `Version Specific Space Policy ${Date.now()}`, namespace: 'default' })
        .expect(200);
      policyId = agentPolicyResponse.item.id;
      currentVariantId = `${policyId}${AGENT_POLICY_VERSION_SEPARATOR}${kibanaVersion.major}.${kibanaVersion.minor}`;
      olderVariantId = `${policyId}${AGENT_POLICY_VERSION_SEPARATOR}8.19`;

      const { body: packagePolicyResponse } = await supertest
        .post(`${spaceUrl}/api/fleet/package_policies`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: `version-condition-${Date.now()}`,
          namespace: 'default',
          policy_ids: [policyId],
          package: { name: PACKAGE_NAME, version: PACKAGE_VERSION },
          inputs: {
            [`${PACKAGE_NAME}-${INPUT_TYPE}`]: {
              enabled: true,
              streams: { [`${PACKAGE_NAME}.test_stream`]: { enabled: true } },
            },
          },
        })
        .expect(200);
      packagePolicyId = packagePolicyResponse.item.id;

      const { body: policyResponse } = await supertest
        .get(`${spaceUrl}/api/fleet/agent_policies/${policyId}`)
        .expect(200);
      expect(policyResponse.item.has_agent_version_conditions).to.be(true);

      await createAgentDoc(providerContext, 'space-agent-current', policyId, currentVersion, true, {
        namespaces: [spaceId],
      });
      await createAgentDoc(providerContext, 'space-agent-8-19', policyId, '8.19.0', true, {
        namespaces: [spaceId],
      });
      await waitForTask();
    });

    after(async () => {
      await cleanupAgentDocs(providerContext);
      if (packagePolicyId) {
        await supertest
          .delete(`${spaceUrl}/api/fleet/package_policies/${packagePolicyId}`)
          .set('kbn-xsrf', 'xxxx')
          .query({ force: true });
      }
      if (policyId) {
        await supertest
          .post(`${spaceUrl}/api/fleet/agent_policies/delete`)
          .set('kbn-xsrf', 'xxxx')
          .send({ agentPolicyId: policyId });
      }
      await supertest
        .delete(`${spaceUrl}/api/fleet/epm/packages/${PACKAGE_NAME}/${PACKAGE_VERSION}`)
        .set('kbn-xsrf', 'xxxx')
        .send({ force: true });
      await spaces.delete(spaceId);
    });

    it('should move the agents to the variant of their version', async () => {
      await retry.tryForTime(60000, async () => {
        expect(await getAgentPolicyId('space-agent-current')).to.be(currentVariantId);
        expect(await getAgentPolicyId('space-agent-8-19')).to.be(olderVariantId);
      });
    });

    it('should compile the variants from the package policies of the space', async () => {
      await retry.tryForTime(60000, async () => {
        const policies = await getLatestFleetPolicies(policyId);
        const currentVariant = policies.get(currentVariantId);
        const olderVariant = policies.get(olderVariantId);
        expect(currentVariant).not.to.be(undefined);
        expect(olderVariant).not.to.be(undefined);
        // the condition lets the input through for the current version only
        expect(currentVariant!.data.inputs.map(({ type }) => type)).to.contain(INPUT_TYPE);
        expect(olderVariant!.data.inputs.some(({ type }) => type === INPUT_TYPE)).to.be(false);
      });
    });

    it('should sign the variants with the uninstall token of the space', async () => {
      const policies = await getLatestFleetPolicies(policyId);
      const baseTokenHash = policies.get(policyId)?.data.agent?.protection?.uninstall_token_hash;
      expect(baseTokenHash).to.be.ok();
      for (const variantId of [currentVariantId, olderVariantId]) {
        expect(policies.get(variantId)?.data.agent?.protection?.uninstall_token_hash).to.be(
          baseTokenHash
        );
      }
    });

    it('should refresh the variants when the integration is edited', async () => {
      const newName = `version-condition-edited-${Date.now()}`;
      const revisionBefore = (await getLatestFleetPolicies(policyId)).get(
        currentVariantId
      )!.revision_idx;

      await supertest
        .put(`${spaceUrl}/api/fleet/package_policies/${packagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: newName,
          namespace: 'default',
          policy_ids: [policyId],
          package: { name: PACKAGE_NAME, version: PACKAGE_VERSION },
          inputs: {
            [`${PACKAGE_NAME}-${INPUT_TYPE}`]: {
              enabled: true,
              streams: { [`${PACKAGE_NAME}.test_stream`]: { enabled: true } },
            },
          },
        })
        .expect(200);

      await retry.tryForTime(60000, async () => {
        const currentVariant = (await getLatestFleetPolicies(policyId)).get(currentVariantId)!;
        expect(currentVariant.revision_idx).to.be.greaterThan(revisionBefore);
        const input = currentVariant.data.inputs.find(({ type }) => type === INPUT_TYPE);
        expect(input?.name).to.be(newName);
      });
    });
  });
}
