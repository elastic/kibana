/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';

import { AGENT_POLICY_VERSION_SEPARATOR } from '@kbn/fleet-plugin/common/constants';
import {
  getPatchVariantVersions,
  resolveVariantVersion,
} from '@kbn/fleet-plugin/common/services/otel_component_versions';
import type { FtrProviderContextWithServices } from '../ftr_provider_context';
import { cleanupAgentDocs, createAgentDoc } from '../helpers';

export default function (providerContext: FtrProviderContextWithServices) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const es = getService('es');
  const retry = getService('retry');
  // The task runs every 30s (see config); allow a few cycles for it to pick up the test data.
  const TASK_TIMEOUT = 120000;
  const TASK_INTERVAL = 30000;

  // A patch variant of the feature table, e.g. `9.4.6`, and its minor, e.g. `9.4`
  const [patchVariant] = getPatchVariantVersions();
  const [major, minor] = patchVariant.split('.');
  const minorVersion = `${major}.${minor}`;
  const minorFirstPatch = `${minorVersion}.0`;
  const minorLaterPatch = `${minorVersion}.99`;

  async function getAgent(agentId: string) {
    const res = await supertest.get(`/api/fleet/agents/${agentId}`).set('kbn-xsrf', 'xxx');
    return res.body.item;
  }

  async function getFleetPolicyIds(baseId: string): Promise<Array<string | undefined>> {
    const res = await es.search<{ policy_id: string }>({
      index: '.fleet-policies',
      query: { term: { policy_base_id: baseId } },
      _source: ['policy_id'],
      size: 100,
    });
    return res.hits.hits.map((hit) => hit._source?.policy_id);
  }

  describe('Version specific policy assignment to patch variants', () => {
    let policyId: string;
    const variantId = (version: string) => `${policyId}${AGENT_POLICY_VERSION_SEPARATOR}${version}`;
    const expectedVariantId = (agentVersion: string) =>
      variantId(resolveVariantVersion(agentVersion) ?? agentVersion);

    before(async () => {
      await supertest.post(`/api/fleet/setup`).set('kbn-xsrf', 'xxxx').expect(200);
      const { body } = await supertest
        .post('/api/fleet/agent_policies')
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: `Patch Variant Test Policy ${Date.now()}`,
          namespace: 'default',
          has_agent_version_conditions: true,
        })
        .expect(200);
      policyId = body.item.id;
    });

    afterEach(async () => {
      await cleanupAgentDocs(providerContext);
    });

    after(async () => {
      // Later suites need no policy with version conditions left behind
      if (policyId) {
        await supertest
          .post('/api/fleet/agent_policies/delete')
          .send({ agentPolicyId: policyId })
          .set('kbn-xsrf', 'xxxx')
          .expect(200);
      }
    });

    it('assigns agents of the same minor to the minor variant or to a patch variant', async () => {
      expect(resolveVariantVersion(patchVariant)).to.be(patchVariant);
      await createAgentDoc(providerContext, 'agent-first-patch', policyId, minorFirstPatch);
      await createAgentDoc(providerContext, 'agent-patch-variant', policyId, patchVariant);
      await createAgentDoc(providerContext, 'agent-later-patch', policyId, minorLaterPatch);

      await retry.tryForTime(TASK_TIMEOUT, async () => {
        expect((await getAgent('agent-first-patch')).policy_id).to.be(
          expectedVariantId(minorFirstPatch)
        );
        expect((await getAgent('agent-patch-variant')).policy_id).to.be(variantId(patchVariant));
        expect((await getAgent('agent-later-patch')).policy_id).to.be(
          expectedVariantId(minorLaterPatch)
        );
      });

      const fleetPolicyIds = await getFleetPolicyIds(policyId);
      expect(fleetPolicyIds).to.contain(variantId(patchVariant));
      expect(fleetPolicyIds).to.contain(expectedVariantId(minorFirstPatch));
    });

    it('moves an agent upgraded within its minor to the patch variant', async () => {
      await createAgentDoc(
        providerContext,
        'agent-upgraded-in-minor',
        expectedVariantId(minorFirstPatch),
        patchVariant,
        true,
        { policy_base_id: policyId, upgraded_at: new Date().toISOString() }
      );

      await retry.tryForTime(TASK_TIMEOUT, async () => {
        expect((await getAgent('agent-upgraded-in-minor')).policy_id).to.be(
          variantId(patchVariant)
        );
      });
    });

    it('moves an agent rolled back below the patch variant off it', async () => {
      await createAgentDoc(
        providerContext,
        'agent-rolled-back',
        variantId(patchVariant),
        minorFirstPatch,
        true,
        { policy_base_id: policyId, upgraded_at: new Date().toISOString() }
      );

      await retry.tryForTime(TASK_TIMEOUT, async () => {
        expect((await getAgent('agent-rolled-back')).policy_id).to.be(
          expectedVariantId(minorFirstPatch)
        );
      });
    });

    it('keeps an agent on the patch variant of its version', async () => {
      await createAgentDoc(
        providerContext,
        'agent-on-patch-variant',
        variantId(patchVariant),
        patchVariant,
        true,
        {
          policy_base_id: policyId,
        }
      );

      // Let the task run at least once
      await new Promise((resolve) => setTimeout(resolve, TASK_INTERVAL + 5000));

      expect((await getAgent('agent-on-patch-variant')).policy_id).to.be(variantId(patchVariant));
      const actions = await es.search({
        index: '.fleet-actions',
        q: 'agents:agent-on-patch-variant',
      });
      expect(actions.hits.hits.length).to.be(0);
    });
  });
}
