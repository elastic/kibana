/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * System monitoring (`sys_monitoring=true`) on agent policies with an OTLP data output.
 *
 * The `system` package uses Beats inputs, which an OTLP output does not accept, so Fleet installs
 * the OTel host metrics input package (`hostmetrics_input_otel`) instead. The package isn't in the
 * test registry distribution, so a minimal copy is served from the test package fixtures.
 */

import expect from '@kbn/expect';
import { v4 as uuidv4 } from 'uuid';
import { GLOBAL_SETTINGS_SAVED_OBJECT_TYPE } from '@kbn/fleet-plugin/common/constants';
import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { skipIfNoDockerRegistry } from '../../helpers';
import { cleanFleetIndices } from '../space_awareness/helpers';

const HOSTMETRICS_PKG = 'hostmetrics_input_otel';

export default function (providerContext: FtrProviderContext) {
  describe('system monitoring with an OTLP data output', () => {
    const { getService } = providerContext;
    const supertest = getService('supertest');
    const es = getService('es');
    const kibanaServer = getService('kibanaServer');

    skipIfNoDockerRegistry(providerContext);

    const agentPolicyIds: string[] = [];

    before(async () => {
      await kibanaServer.savedObjects.cleanStandardList();
      await cleanFleetIndices(es);
      await supertest.post('/api/fleet/setup').set('kbn-xsrf', 'xxxx').send({}).expect(200);
      // OTLP outputs require a Fleet Server version that supports them
      await kibanaServer.savedObjects.create({
        type: GLOBAL_SETTINGS_SAVED_OBJECT_TYPE,
        id: 'fleet-default-settings',
        attributes: {
          output_secret_storage_requirements_met: true,
          otlp_output_requirements_met: true,
          use_space_awareness_migration_status: 'success',
        },
        overwrite: true,
      });
    });

    const createOutput = async (fields: Record<string, unknown>): Promise<string> => {
      const { body } = await supertest
        .post('/api/fleet/outputs')
        .set('kbn-xsrf', 'xxxx')
        .send({ name: `sys-monitoring-output-${uuidv4()}`, ...fields })
        .expect(200);
      return body.item.id;
    };

    const createAgentPolicyWithSysMonitoring = async (dataOutputId: string): Promise<string> => {
      const { body } = await supertest
        .post('/api/fleet/agent_policies?sys_monitoring=true')
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: `sys-monitoring-policy-${uuidv4()}`,
          namespace: 'default',
          data_output_id: dataOutputId,
          force: true, // bypass the package verification error of test registry packages
        })
        .expect(200);
      agentPolicyIds.push(body.item.id);
      return body.item.id;
    };

    const getPackageNamesOfAgentPolicy = async (agentPolicyId: string): Promise<string[]> => {
      const { body } = await supertest
        .get('/api/fleet/package_policies')
        .query({ kuery: `ingest-package-policies.policy_ids:"${agentPolicyId}"` })
        .expect(200);
      return body.items.map((item: { package?: { name: string } }) => item.package?.name);
    };

    after(async () => {
      for (const agentPolicyId of agentPolicyIds) {
        await supertest
          .post('/api/fleet/agent_policies/delete')
          .set('kbn-xsrf', 'xxxx')
          .send({ agentPolicyId, force: true });
      }
      await supertest
        .delete(`/api/fleet/epm/packages/${HOSTMETRICS_PKG}`)
        .set('kbn-xsrf', 'xxxx')
        .send({ force: true });
      await kibanaServer.savedObjects.cleanStandardList();
      await cleanFleetIndices(es);
    });

    it('installs and adds hostmetrics_input_otel instead of system', async () => {
      const otlpOutputId = await createOutput({
        type: 'otlp',
        otlp_exporter: { endpoint: 'https://otlp.example.com:4317', protocol: 'grpc' },
      });

      const agentPolicyId = await createAgentPolicyWithSysMonitoring(otlpOutputId);

      const packageNames = await getPackageNamesOfAgentPolicy(agentPolicyId);
      expect(packageNames).to.eql([HOSTMETRICS_PKG]);

      const { body: packageBody } = await supertest
        .get(`/api/fleet/epm/packages/${HOSTMETRICS_PKG}`)
        .expect(200);
      expect(packageBody.item.status).to.be('installed');
    });

    it('adds system with an Elasticsearch data output', async () => {
      const esOutputId = await createOutput({
        type: 'elasticsearch',
        hosts: ['https://es.example.com:9200'],
      });

      const agentPolicyId = await createAgentPolicyWithSysMonitoring(esOutputId);

      const packageNames = await getPackageNamesOfAgentPolicy(agentPolicyId);
      expect(packageNames).to.eql(['system']);
    });
  });
}
