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

  describe('package policy deployment modes', () => {
    let mockApiServer: http.Server;
    skipIfNoDockerRegistry(providerContext);

    before(async () => {
      mockApiServer = await mockAgentlessApiService.listen(8089); // Start the agentless api mock server on port 8089
      await esArchiver.loadIfNeeded(
        'x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server'
      );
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
    });

    after(async () => {
      await supertest
        .delete(`/api/fleet/fleet_server_hosts/fleet-default-fleet-server-host`)
        .set('kbn-xsrf', 'xxxx');
      await esArchiver.unload('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
      mockApiServer.close();
    });

    describe('deployment_modes support', () => {
      let agentPolicyId: string;
      const managedIntegrationIds = new Set<string>();

      // Every input of the deployment_modes_test package, keyed as in the simplified package policy format.
      const ALL_INPUT_KEYS = [
        'mixed_modes-logs',
        'mixed_modes-metrics',
        'mixed_modes-http_endpoint',
        'mixed_modes-winlog',
        'agentless_only-cloudwatch',
        'agentless_only-s3',
        'default_only-filestream',
        'default_only-system',
        'no_deployment_mode_default_only-cloudwatch',
      ] as const;
      type InputKey = (typeof ALL_INPUT_KEYS)[number];

      const buildManagedIntegrationBody = (
        name: string,
        enabledInputKeys: readonly InputKey[]
      ) => ({
        name,
        namespace: 'default',
        package: {
          name: 'deployment_modes_test',
          version: '1.0.0',
        },
        // Unlisted inputs default to enabled, so disable every input that is not explicitly enabled.
        inputs: Object.fromEntries(
          ALL_INPUT_KEYS.map((key) => [key, { enabled: enabledInputKeys.includes(key) }])
        ),
      });

      // Package policies can only be deployed as agentless through the managed integrations API.
      const createManagedIntegration = (name: string, enabledInputKeys: readonly InputKey[]) =>
        supertest
          .post(`/api/fleet/managed_integrations`)
          .set('kbn-xsrf', 'xxxx')
          .send(buildManagedIntegrationBody(name, enabledInputKeys));

      // The managed integrations API disables any requested input that the deployment mode does not allow.
      const expectManagedIntegrationInputEnabled = async (
        id: string,
        inputKey: InputKey,
        enabled: boolean
      ) => {
        const [policyTemplate, type] = inputKey.split(/-(.*)/s);
        const inputs = await getManagedIntegrationInputs(id);
        const input = inputs.find(
          (packagePolicyInput) =>
            packagePolicyInput.policy_template === policyTemplate &&
            packagePolicyInput.type === type
        );
        expect(input?.enabled).to.be(enabled);
      };

      const getManagedIntegrationInputs = async (id: string) => {
        managedIntegrationIds.add(id);
        const {
          body: { item },
        } = await supertest.get(`/api/fleet/package_policies/${id}`).expect(200);
        return item.inputs as Array<{ type: string; policy_template: string; enabled: boolean }>;
      };

      before(async () => {
        // Install test package with deployment_modes
        await supertest
          .post(`/api/fleet/epm/packages/deployment_modes_test/1.0.0`)
          .set('kbn-xsrf', 'xxxx')
          .expect(200);

        // Create regular agent policy
        const {
          body: {
            item: { id: regularPolicyId },
          },
        } = await supertest
          .post(`/api/fleet/agent_policies`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `Test policy ${uuidv4()}`,
            namespace: 'default',
            monitoring_enabled: [],
          })
          .expect(200);
        agentPolicyId = regularPolicyId;
      });

      after(async () => {
        // Clean up agent policies
        if (agentPolicyId) {
          await supertest
            .post(`/api/fleet/agent_policies/delete`)
            .send({ agentPolicyId })
            .set('kbn-xsrf', 'xxxx')
            .expect(200);
        }
        for (const managedIntegrationId of managedIntegrationIds) {
          await supertest
            .delete(`/api/fleet/managed_integrations/${managedIntegrationId}`)
            .set('kbn-xsrf', 'xxxx')
            .expect(200);
        }

        // Uninstall test package
        await supertest
          .delete(`/api/fleet/epm/packages/deployment_modes_test/1.0.0`)
          .set('kbn-xsrf', 'xxxx')
          .send({ force: true })
          .expect(200);
      });

      describe('mixed_modes policy template', () => {
        it('should allow logs input for both default and agentless deployment modes', async () => {
          // Test default deployment mode
          const { body: defaultResponse } = await supertest
            .post(`/api/fleet/package_policies`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: `deployment-test-logs-default-${uuidv4()}`,
              description: 'Test logs input in default mode',
              namespace: 'default',
              policy_id: agentPolicyId,
              package: {
                name: 'deployment_modes_test',
                version: '1.0.0',
              },
              inputs: [
                {
                  type: 'logs',
                  policy_template: 'mixed_modes',
                  enabled: true,
                  streams: [],
                },
              ],
            })
            .expect(200);

          expect(defaultResponse.item.inputs).to.have.length(1);
          expect(defaultResponse.item.inputs[0].type).to.be('logs');
          expect(defaultResponse.item.inputs[0].enabled).to.be(true);

          // Test agentless deployment mode
          const { body: agentlessResponse } = await createManagedIntegration(
            `deployment-test-logs-agentless-${uuidv4()}`,
            ['mixed_modes-logs']
          ).expect(200);

          const agentlessInputs = await getManagedIntegrationInputs(agentlessResponse.item.id);
          const enabledAgentlessInputs = agentlessInputs.filter((input) => input.enabled);
          expect(enabledAgentlessInputs).to.have.length(1);
          expect(enabledAgentlessInputs[0].type).to.be('logs');
        });

        it('should allow metrics input only for default deployment mode', async () => {
          // Test default deployment mode (should succeed)
          const { body: defaultResponse } = await supertest
            .post(`/api/fleet/package_policies`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: `deployment-test-metrics-default-${uuidv4()}`,
              description: 'Test metrics input in default mode',
              namespace: 'default',
              policy_id: agentPolicyId,
              package: {
                name: 'deployment_modes_test',
                version: '1.0.0',
              },
              inputs: [
                {
                  type: 'metrics',
                  policy_template: 'mixed_modes',
                  enabled: true,
                  streams: [],
                },
              ],
            })
            .expect(200);

          expect(defaultResponse.item.inputs).to.have.length(1);
          expect(defaultResponse.item.inputs[0].type).to.be('metrics');
          expect(defaultResponse.item.inputs[0].enabled).to.be(true);

          // Test agentless deployment mode (input is disabled)
          const { body: agentlessResponse } = await createManagedIntegration(
            `deployment-test-metrics-agentless-${uuidv4()}`,
            ['mixed_modes-metrics']
          ).expect(200);
          await expectManagedIntegrationInputEnabled(
            agentlessResponse.item.id,
            'mixed_modes-metrics',
            false
          );
        });

        it('should allow http_endpoint input only for agentless deployment mode', async () => {
          // Test agentless deployment mode (should succeed)
          const { body: agentlessResponse } = await createManagedIntegration(
            `deployment-test-http-agentless-${uuidv4()}`,
            ['mixed_modes-http_endpoint']
          ).expect(200);

          const agentlessInputs = await getManagedIntegrationInputs(agentlessResponse.item.id);
          const enabledAgentlessInputs = agentlessInputs.filter((input) => input.enabled);
          expect(enabledAgentlessInputs).to.have.length(1);
          expect(enabledAgentlessInputs[0].type).to.be('http_endpoint');

          // Test default deployment mode (should fail)
          await supertest
            .post(`/api/fleet/package_policies`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: `deployment-test-http-default-${uuidv4()}`,
              description: 'Test http_endpoint input in default mode',
              namespace: 'default',
              policy_id: agentPolicyId,
              package: {
                name: 'deployment_modes_test',
                version: '1.0.0',
              },
              inputs: [
                {
                  type: 'http_endpoint',
                  policy_template: 'mixed_modes',
                  enabled: true,
                  streams: [],
                },
              ],
            })
            .expect(400)
            .then((response) => {
              expect(response.body.message).to.contain(
                "Input http_endpoint in deployment_modes_test is not allowed for deployment mode 'default'"
              );
            });
        });

        it('should fall back to blocklist for inputs without deployment_modes', async () => {
          // Test winlog input for default mode (should succeed - no blocklist for default)
          const { body: defaultResponse } = await supertest
            .post(`/api/fleet/package_policies`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: `deployment-test-winlog-default-${uuidv4()}`,
              description: 'Test winlog input in default mode (fallback allows all)',
              namespace: 'default',
              policy_id: agentPolicyId,
              package: {
                name: 'deployment_modes_test',
                version: '1.0.0',
              },
              inputs: [
                {
                  type: 'winlog',
                  policy_template: 'mixed_modes',
                  enabled: true,
                  streams: [],
                },
              ],
            })
            .expect(200);

          expect(defaultResponse.item.inputs).to.have.length(1);
          expect(defaultResponse.item.inputs[0].type).to.be('winlog');
          expect(defaultResponse.item.inputs[0].enabled).to.be(true);

          // Test winlog input (blocked by AGENTLESS_DISABLED_INPUTS) for agentless mode (input is disabled)
          const { body: agentlessResponse } = await createManagedIntegration(
            `deployment-test-winlog-agentless-${uuidv4()}`,
            ['mixed_modes-winlog']
          ).expect(200);
          await expectManagedIntegrationInputEnabled(
            agentlessResponse.item.id,
            'mixed_modes-winlog',
            false
          );
        });
      });

      describe('agentless_only policy template', () => {
        it('should allow agentless inputs only for agentless deployment mode', async () => {
          // Test agentless deployment mode (should succeed)
          const { body: agentlessResponse } = await createManagedIntegration(
            `deployment-test-cloudwatch-agentless-${uuidv4()}`,
            ['agentless_only-cloudwatch']
          ).expect(200);

          const agentlessInputs = await getManagedIntegrationInputs(agentlessResponse.item.id);
          const enabledAgentlessInputs = agentlessInputs.filter((input) => input.enabled);
          expect(enabledAgentlessInputs).to.have.length(1);
          expect(enabledAgentlessInputs[0].type).to.be('cloudwatch');
          expect(enabledAgentlessInputs[0].policy_template).to.be('agentless_only');

          // Test default deployment mode (should fail)
          await supertest
            .post(`/api/fleet/package_policies`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: `deployment-test-cloudwatch-default-${uuidv4()}`,
              description: 'Test cloudwatch input in default mode',
              namespace: 'default',
              policy_id: agentPolicyId,
              package: {
                name: 'deployment_modes_test',
                version: '1.0.0',
              },
              inputs: [
                {
                  type: 'cloudwatch',
                  policy_template: 'agentless_only',
                  enabled: true,
                  streams: [],
                },
              ],
            })
            .expect(400)
            .then((response) => {
              expect(response.body.message).to.contain(
                "Input cloudwatch in deployment_modes_test is not allowed for deployment mode 'default'"
              );
            });
        });
      });

      describe('default_only policy template', () => {
        it('should allow default inputs only for default deployment mode', async () => {
          // Test default deployment mode (should succeed)
          const { body: defaultResponse } = await supertest
            .post(`/api/fleet/package_policies`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: `deployment-test-filestream-default-${uuidv4()}`,
              description: 'Test filestream input in default mode',
              namespace: 'default',
              policy_id: agentPolicyId,
              package: {
                name: 'deployment_modes_test',
                version: '1.0.0',
              },
              inputs: [
                {
                  type: 'filestream',
                  policy_template: 'default_only',
                  enabled: true,
                  streams: [],
                },
              ],
            })
            .expect(200);

          expect(defaultResponse.item.inputs).to.have.length(1);
          expect(defaultResponse.item.inputs[0].type).to.be('filestream');

          // Test agentless deployment mode (input is disabled)
          const { body: agentlessResponse } = await createManagedIntegration(
            `deployment-test-filestream-agentless-${uuidv4()}`,
            ['default_only-filestream']
          ).expect(200);
          await expectManagedIntegrationInputEnabled(
            agentlessResponse.item.id,
            'default_only-filestream',
            false
          );
        });
      });

      describe('multiple inputs with mixed deployment modes', () => {
        it('should disable incompatible inputs and keep compatible inputs enabled', async () => {
          // Create a package policy with both valid and invalid inputs for agentless
          const { body: response } = await createManagedIntegration(
            `deployment-test-mixed-invalid-${uuidv4()}`,
            ['mixed_modes-logs', 'mixed_modes-metrics']
          ).expect(200);

          await expectManagedIntegrationInputEnabled(response.item.id, 'mixed_modes-logs', true);
          await expectManagedIntegrationInputEnabled(
            response.item.id,
            'mixed_modes-metrics',
            false
          );
        });

        it('should succeed when all inputs are compatible with deployment mode', async () => {
          // Create a package policy with only compatible inputs for agentless
          const { body: response } = await createManagedIntegration(
            `deployment-test-mixed-valid-${uuidv4()}`,
            ['mixed_modes-logs', 'mixed_modes-http_endpoint']
          ).expect(200);

          const inputs = await getManagedIntegrationInputs(response.item.id);
          const enabledInputTypes = inputs.filter((input) => input.enabled).map(({ type }) => type);
          expect(enabledInputTypes).to.have.length(2);
          expect(enabledInputTypes).to.contain('logs');
          expect(enabledInputTypes).to.contain('http_endpoint');
        });
      });

      describe('disabled inputs', () => {
        it('should allow disabled inputs even if they are not compatible with deployment mode', async () => {
          // Create a package policy with a disabled metrics input for agentless (should succeed)
          const { body: response } = await createManagedIntegration(
            `deployment-test-disabled-${uuidv4()}`,
            ['mixed_modes-logs']
          ).expect(200);

          const inputs = await getManagedIntegrationInputs(response.item.id);
          const metricsInput = inputs.find((input) => input.type === 'metrics');
          expect(metricsInput?.enabled).to.be(false);
        });
      });

      describe('package policy updates', () => {
        let packagePolicyId: string;
        let managedIntegrationId: string;

        beforeEach(async () => {
          // Create a package policy for testing updates
          const { body: response } = await supertest
            .post(`/api/fleet/package_policies`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: `deployment-test-update-${uuidv4()}`,
              description: 'Test package policy for updates',
              namespace: 'default',
              policy_id: agentPolicyId,
              package: {
                name: 'deployment_modes_test',
                version: '1.0.0',
              },
              inputs: [
                {
                  type: 'logs',
                  policy_template: 'mixed_modes',
                  enabled: true,
                  streams: [],
                },
              ],
            })
            .expect(200);

          packagePolicyId = response.item.id;

          const { body: managedResponse } = await createManagedIntegration(
            `deployment-test-update-agentless-${uuidv4()}`,
            ['mixed_modes-logs']
          ).expect(200);
          managedIntegrationId = managedResponse.item.id;
          managedIntegrationIds.add(managedIntegrationId);
        });

        it('should reject moving a package policy to an agentless agent policy', async () => {
          // A managed integration's agent policy shares its ID.
          await supertest
            .put(`/api/fleet/package_policies/${packagePolicyId}`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: `deployment-test-update-${uuidv4()}`,
              description: 'Updated package policy moved to an agentless agent policy',
              namespace: 'default',
              policy_id: managedIntegrationId,
              package: {
                name: 'deployment_modes_test',
                version: '1.0.0',
              },
              inputs: [
                {
                  type: 'logs',
                  policy_template: 'mixed_modes',
                  enabled: true,
                  streams: [],
                },
              ],
            })
            .expect(400)
            .then((response) => {
              expect(response.body.message).to.be(
                `To add integrations to a managed integration, use the managed integrations API. Offending IDs: ${managedIntegrationId}.`
              );
            });
        });

        it('should disable incompatible inputs when updating managed integration inputs', async () => {
          // Try to update to add an incompatible input
          await supertest
            .put(`/api/fleet/managed_integrations/${managedIntegrationId}`)
            .set('kbn-xsrf', 'xxxx')
            .send(
              buildManagedIntegrationBody(`deployment-test-update-agentless-${uuidv4()}`, [
                'mixed_modes-logs',
                'mixed_modes-metrics', // Not allowed for agentless
              ])
            )
            .expect(200);

          await expectManagedIntegrationInputEnabled(
            managedIntegrationId,
            'mixed_modes-logs',
            true
          );
          await expectManagedIntegrationInputEnabled(
            managedIntegrationId,
            'mixed_modes-metrics',
            false
          );
        });
      });

      describe('default_only policy template with no deployment mode', () => {
        it('should allow default inputs only for default deployment mode', async () => {
          // Test default deployment mode (should succeed)
          const { body: defaultResponse } = await supertest
            .post(`/api/fleet/package_policies`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: `deployment-test-cloudwatch-default-${uuidv4()}`,
              description:
                'Test input in default mode without explicit policy template deployment mode declaration',
              namespace: 'default',
              policy_id: agentPolicyId,
              package: {
                name: 'deployment_modes_test',
                version: '1.0.0',
              },
              inputs: [
                {
                  type: 'cloudwatch',
                  policy_template: 'no_deployment_mode_default_only',
                  enabled: true,
                  streams: [],
                },
              ],
            })
            .expect(200);

          expect(defaultResponse.item.inputs).to.have.length(1);
          expect(defaultResponse.item.inputs[0].type).to.be('cloudwatch');

          // Test agentless deployment mode (input is disabled)
          const { body: agentlessResponse } = await createManagedIntegration(
            `deployment-test-cloudwatch-agentless-${uuidv4()}`,
            ['no_deployment_mode_default_only-cloudwatch']
          ).expect(200);
          await expectManagedIntegrationInputEnabled(
            agentlessResponse.item.id,
            'no_deployment_mode_default_only-cloudwatch',
            false
          );
        });
      });
    });
  });
}
