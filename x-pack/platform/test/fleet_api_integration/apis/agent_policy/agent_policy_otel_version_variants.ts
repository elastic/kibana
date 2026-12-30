/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { v4 as uuidv4 } from 'uuid';
import { AGENT_POLICY_VERSION_SEPARATOR } from '@kbn/fleet-plugin/common/constants';
import { hasSentinelVersionSuffix } from '@kbn/fleet-plugin/common/services';
import { getPatchVariantVersionsForMinors } from '@kbn/fleet-plugin/common/services/otel_component_versions';
import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { skipIfNoDockerRegistry } from '../../helpers';

const OTEL_PKG = 'test_otel_dynamic';
const OTEL_PKG_VERSION = '1.0.0';

interface FleetPolicyDoc {
  policy_id: string;
  data: Record<string, any>;
}

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const esArchiver = getService('esArchiver');
  const fleetAndAgents = getService('fleetAndAgents');
  const es = getService('es');
  const retry = getService('retry');

  describe('OTel collector config in version-specific policies', () => {
    skipIfNoDockerRegistry(providerContext);
    let agentPolicyId: string;

    async function getFleetPolicyDocs(): Promise<Map<string, FleetPolicyDoc>> {
      await es.indices.refresh({ index: '.fleet-policies' });
      const { hits } = await es.search<FleetPolicyDoc>({
        index: '.fleet-policies',
        query: { term: { policy_base_id: agentPolicyId } },
        sort: [{ revision_idx: 'desc' }],
        size: 1000,
      });
      // Latest revision per policy id
      const docs = new Map<string, FleetPolicyDoc>();
      for (const { _source: source } of hits.hits) {
        if (source && !docs.has(source.policy_id)) {
          docs.set(source.policy_id, source);
        }
      }
      return docs;
    }

    // Each variant by its version, without the base policy and its `#sentinel` copy
    function getVariants(docs: Map<string, FleetPolicyDoc>): Array<[string, FleetPolicyDoc]> {
      return [...docs.entries()]
        .filter(([policyId]) => policyId !== agentPolicyId && !hasSentinelVersionSuffix(policyId))
        .map(([policyId, doc]): [string, FleetPolicyDoc] => [
          policyId.split(AGENT_POLICY_VERSION_SEPARATOR)[1],
          doc,
        ]);
    }

    before(async () => {
      await esArchiver.load('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
      await fleetAndAgents.setup();
      await supertest
        .post(`/api/fleet/epm/packages/${OTEL_PKG}/${OTEL_PKG_VERSION}`)
        .set('kbn-xsrf', 'xxxx')
        .send({ force: true })
        .expect(200);

      const { body } = await supertest
        .post('/api/fleet/agent_policies')
        .set('kbn-xsrf', 'xxxx')
        .send({ name: `otel-variants-${uuidv4()}`, namespace: 'default' })
        .expect(200);
      agentPolicyId = body.item.id;
      expect(body.item.has_agent_version_conditions).not.to.be(true);

      await supertest
        .post('/api/fleet/package_policies')
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: `otel-pkg-${uuidv4()}`,
          namespace: 'default',
          policy_id: agentPolicyId,
          package: { name: OTEL_PKG, version: OTEL_PKG_VERSION },
          inputs: {
            'otlpreceiver-otelcol': {
              enabled: true,
              streams: { 'test_otel_dynamic.otlpreceiver': { enabled: true, vars: {} } },
            },
          },
        })
        .expect(200);
    });

    after(async () => {
      if (agentPolicyId) {
        await supertest
          .post('/api/fleet/agent_policies/delete')
          .set('kbn-xsrf', 'xxxx')
          .send({ agentPolicyId });
      }
      await supertest
        .delete(`/api/fleet/epm/packages/${OTEL_PKG}/${OTEL_PKG_VERSION}`)
        .set('kbn-xsrf', 'xxxx')
        .send({ force: true });
      await esArchiver.unload('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
    });

    it('sets has_agent_version_conditions for a policy with an OTel input', async () => {
      const { body } = await supertest
        .get(`/api/fleet/agent_policies/${agentPolicyId}`)
        .expect(200);
      expect(body.item.has_agent_version_conditions).to.be(true);
    });

    it('deploys a variant per common minor and per patch variant of those minors', async () => {
      await retry.tryForTime(20000, async () => {
        const versions = getVariants(await getFleetPolicyDocs()).map(([version]) => version);
        const minors = versions.filter((version) => version.split('.').length === 2);
        expect(minors.length).to.be(3);
        expect(versions.filter((version) => !minors.includes(version)).sort()).to.eql(
          [...getPatchVariantVersionsForMinors(minors)].sort()
        );
      });
    });

    it('renders the OTel collector config in every variant', async () => {
      const docs = await getFleetPolicyDocs();
      const baseData = docs.get(agentPolicyId)?.data ?? {};
      expect(baseData.receivers).to.be.ok();
      for (const [version, { data }] of getVariants(docs)) {
        expect(data.id).to.be(`${agentPolicyId}${AGENT_POLICY_VERSION_SEPARATOR}${version}`);
        expect(Object.keys(data.receivers ?? {})).to.eql(Object.keys(baseData.receivers));
        expect(Object.keys(data.exporters ?? {})).to.eql(Object.keys(baseData.exporters));
        expect(data.service?.pipelines).to.be.ok();
      }
    });
  });
}
