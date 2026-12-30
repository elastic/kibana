/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type * as http from 'http';
import expect from '@kbn/expect';
import { v4 as uuidv4 } from 'uuid';
import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { skipIfNoDockerRegistry } from '../../helpers';
import { setupMockServer } from '../agents/helpers/mock_agentless_api';

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const esArchiver = getService('esArchiver');
  const fleetAndAgents = getService('fleetAndAgents');
  const mockAgentlessApiService = setupMockServer();

  // Package policy validations that only the managed integrations API can reach, since the legacy
  // package policy API rejects agentless package policies.
  describe('Package Policy - managed integrations', () => {
    let mockApiServer: http.Server;
    let fleetServerAgentPolicyId: string;
    const managedIntegrationIds: string[] = [];
    skipIfNoDockerRegistry(providerContext);

    before(async () => {
      mockApiServer = await mockAgentlessApiService.listen(8089); // Start the agentless api mock server on port 8089
      await esArchiver.load('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
      await fleetAndAgents.setup();

      // Set up default Fleet Server host, needed during agentless agent creation
      await supertest
        .post(`/api/fleet/fleet_server_hosts`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          id: 'fleet-default-fleet-server-host',
          name: 'Default',
          is_default: true,
          host_urls: ['https://test.com:8080', 'https://test.com:8081'],
        });

      // Cloud connectors are only created when secret storage is enabled, which requires a
      // fleet_server package policy with no enrolled agents.
      const fleetServerPkgRes = await supertest
        .get('/api/fleet/epm/packages/fleet_server')
        .set('kbn-xsrf', 'xxxx')
        .expect(200);
      const fleetServerVersion: string = fleetServerPkgRes.body.item.version;

      const fleetServerAgentPolicyRes = await supertest
        .post('/api/fleet/agent_policies')
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: `Fleet Server Policy ${uuidv4()}`,
          namespace: 'default',
        })
        .expect(200);
      fleetServerAgentPolicyId = fleetServerAgentPolicyRes.body.item.id;

      await supertest
        .post('/api/fleet/package_policies')
        .set('kbn-xsrf', 'xxxx')
        .send({
          force: true,
          package: { name: 'fleet_server', version: fleetServerVersion },
          name: `Fleet Server ${uuidv4()}`,
          namespace: 'default',
          policy_id: fleetServerAgentPolicyId,
          vars: {},
          inputs: {
            'fleet_server-fleet-server': {
              enabled: true,
              vars: { custom: '' },
              streams: {},
            },
          },
        })
        .expect(200);

      await supertest
        .post(`/api/fleet/epm/packages/cspm/1.0.0`)
        .set('kbn-xsrf', 'xxxx')
        .send({ force: true })
        .expect(200);
    });

    after(async () => {
      for (const managedIntegrationId of managedIntegrationIds) {
        await supertest
          .delete(`/api/fleet/managed_integrations/${managedIntegrationId}`)
          .set('kbn-xsrf', 'xxxx')
          .expect(200);
      }
      await supertest
        .post(`/api/fleet/agent_policies/delete`)
        .set('kbn-xsrf', 'xxxx')
        .send({ agentPolicyId: fleetServerAgentPolicyId });
      await esArchiver.unload('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
      mockApiServer.close();
    });

    const createCspmManagedIntegration = async (cloudConnector: {
      enabled: boolean;
      target_csp?: 'aws';
    }) => {
      const id = uuidv4();
      const { body } = await supertest
        .post(`/api/fleet/managed_integrations`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          id,
          package: {
            name: 'cspm',
            version: '1.0.0',
          },
          name: `cspm-aws-${id}`,
          namespace: 'default',
          cloud_connector: cloudConnector,
          inputs: {
            'cis_aws-cloudbeat/cis_aws': {
              enabled: true,
              streams: {
                'cspm.findings': {
                  enabled: true,
                  vars: {
                    role_arn: `arn:aws:iam::123456789012:role/TestRole-${id.slice(0, 8)}`,
                  },
                },
              },
            },
          },
        })
        .expect(200);
      managedIntegrationIds.push(body.item.id);

      const {
        body: { item: packagePolicy },
      } = await supertest.get(`/api/fleet/package_policies/${body.item.id}`).expect(200);
      return packagePolicy;
    };

    it('should return 400 for custom packages and not leave an agent policy behind', async () => {
      const testCustomIntegrationName = 'test-custom-integration';
      await supertest
        .post('/api/fleet/epm/custom_integrations')
        .set('kbn-xsrf', 'xxxx')
        .send({
          integrationName: testCustomIntegrationName,
          force: true,
          datasets: [{ type: 'logs', name: testCustomIntegrationName }],
        })
        .expect(200);

      const id = uuidv4();
      const res = await supertest
        .post(`/api/fleet/managed_integrations`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          id,
          package: {
            name: testCustomIntegrationName,
            version: '1.0.0',
          },
          name: `test-custom-${id}`,
          namespace: 'default',
        });

      expect(res.statusCode).equal(400);
      expect(res.body.message).equal(
        'Cannot perform that action in Fleet because custom packages are not allowed to be deployed as agentless. Please choose a different deployment mode.'
      );

      // The agent policy created for the managed integration is rolled back
      await supertest.get(`/api/fleet/agent_policies/${id}`).expect(404);

      await supertest
        .delete(`/api/fleet/epm/packages/${testCustomIntegrationName}/1.0.0`)
        .set('kbn-xsrf', 'xxxx')
        .send({ force: true })
        .expect(200);
    });

    it('should create package policy with cloud connector when cloud connectors are enabled', async () => {
      const packagePolicy = await createCspmManagedIntegration({
        enabled: true,
        target_csp: 'aws',
      });

      expect(packagePolicy.supports_agentless).to.be(true);
      expect(packagePolicy.supports_cloud_connector).to.be(true);
      expect(packagePolicy).to.have.property('cloud_connector_id');
    });

    it('should not create cloud connector when cloud connectors are disabled', async () => {
      const packagePolicy = await createCspmManagedIntegration({ enabled: false });

      expect(packagePolicy.supports_agentless).to.be(true);
      expect(packagePolicy.supports_cloud_connector).not.to.be(true);
      expect(packagePolicy).not.to.have.property('cloud_connector_id');
    });
  });
}
