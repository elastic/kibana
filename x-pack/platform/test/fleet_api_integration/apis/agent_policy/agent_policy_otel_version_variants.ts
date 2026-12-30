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
import {
  getPatchVariantVersionsForMinors,
  supportsOtelFeature,
  type OtelFeature,
} from '@kbn/fleet-plugin/common/services/otel_component_versions';
import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { skipIfNoDockerRegistry } from '../../helpers';

const OTEL_PKG = 'test_otel_dynamic';
const OTEL_PKG_VERSION = '1.0.0';

// Where each gated setting is rendered in the `elasticsearch` exporter
const GATED_EXPORTER_SETTINGS: Partial<
  Record<OtelFeature, (exporter: Record<string, any>) => unknown>
> = {
  retry_on_document_status: (exporter) => exporter.retry?.retry_on_document_status,
  sending_queue_batch_sizer: (exporter) => exporter.sending_queue?.batch?.sizer,
  logs_dynamic_pipeline: (exporter) => exporter.logs_dynamic_pipeline,
  include_source_on_error: (exporter) => exporter.include_source_on_error,
  suppress_conflict_errors: (exporter) => exporter.suppress_conflict_errors,
  bulk_response_filter_path: (exporter) => exporter.bulk_response_filter_path,
};

// Statuses the exporter retries documents on when it has no `retry_on_document_status`: 429 and 5xx only
const DOCUMENT_RETRY_STATUSES = [429, 500, 501, 502, 503, 504, 505, 506, 507, 508, 510, 511];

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

    it('renders only the exporter settings that the agent version of each policy accepts', async () => {
      const docs = await getFleetPolicyDocs();
      const policies: Array<[string | undefined, FleetPolicyDoc | undefined]> = [
        // The base policy is for agents of any version: no gated setting
        [undefined, docs.get(agentPolicyId)],
        ...getVariants(docs),
      ];
      for (const [version, doc] of policies) {
        const exporters = Object.entries<Record<string, any>>(doc?.data.exporters ?? {}).filter(
          ([id]) => id.startsWith('elasticsearch/')
        );
        expect(exporters.length).to.be.greaterThan(0);
        for (const [id, exporter] of exporters) {
          for (const [feature, getSetting] of Object.entries(GATED_EXPORTER_SETTINGS)) {
            const supported = supportsOtelFeature(feature as OtelFeature, version);
            expect(getSetting?.(exporter) !== undefined).to.equal(
              supported,
              `${feature} of ${id} for ${version ?? 'any version'}`
            );
          }
          if (!supportsOtelFeature('retry_on_document_status', version)) {
            expect(exporter.retry.retry_on_status).to.eql(DOCUMENT_RETRY_STATUSES);
          }
        }
      }
    });
  });
}
