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
import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { skipIfNoDockerRegistry } from '../../helpers';

const HOSTMETRICS_PKG = 'hostmetrics_input_otel';

export default function (providerContext: FtrProviderContext) {
  describe('system monitoring with an OTLP data output', () => {
    const { getService } = providerContext;
    const supertest = getService('supertest');

    skipIfNoDockerRegistry(providerContext);

    const outputIds: string[] = [];
    const agentPolicyIds: string[] = [];

    const createOutput = async (fields: Record<string, unknown>): Promise<string> => {
      const { body } = await supertest
        .post('/api/fleet/outputs')
        .set('kbn-xsrf', 'xxxx')
        .send({ name: `sys-monitoring-output-${uuidv4()}`, ...fields })
        .expect(200);
      outputIds.push(body.item.id);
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
      for (const outputId of outputIds) {
        await supertest.delete(`/api/fleet/outputs/${outputId}`).set('kbn-xsrf', 'xxxx');
      }
      await supertest
        .delete(`/api/fleet/epm/packages/${HOSTMETRICS_PKG}`)
        .set('kbn-xsrf', 'xxxx')
        .send({ force: true });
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
