/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import expect from '@kbn/expect';
import type {
  NewPackagePolicy,
  PackagePolicyInput,
  PackagePolicyInputStream,
} from '@kbn/fleet-plugin/common';
import {
  LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
} from '@kbn/fleet-plugin/common';
import { omit, sortBy } from 'lodash';
import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import {
  skipIfNoDockerRegistry,
  isDockerRegistryEnabledOrSkipped,
  enableSecrets,
} from '../../helpers';
import { getInstallationInfo } from './helper';

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const kibanaServer = getService('kibanaServer');
  const esArchiver = getService('esArchiver');
  const es = getService('es');
  const retry = getService('retry');

  const expectIdArraysEqual = (arr1: any[], arr2: any[]) => {
    expect(sortBy(arr1, 'id')).to.eql(sortBy(arr2, 'id'));
  };

  const getPackagePolicyById = async (id: string) => {
    const { body } = await supertest.get(`/api/fleet/package_policies/${id}`);
    return body;
  };

  const getComponentTemplate = async (name: string) => {
    try {
      const { component_templates: templates } = await es.cluster.getComponentTemplate({ name });

      return templates?.[0] || null;
    } catch (e) {
      if (e.statusCode === 404) {
        return null;
      }

      throw e;
    }
  };

  // use function () {} and not () => {} here
  // because `this` has to point to the Mocha context
  // see https://mochajs.org/#arrow-functions

  describe('Package Policy - update', function () {
    skipIfNoDockerRegistry(providerContext);
    let agentPolicyId: string;
    let packagePolicyId: string;
    let packagePolicyId2: string;
    let packagePolicyId3: string;
    let managedAgentPolicyId: string;
    let packagePolicySecrets: any;
    let packagePolicySecretsId: string;
    let endpointPackagePolicyId: string;
    let inputOnlyPackagePolicyId: string;
    let inputOnlyBasePackagePolicy: NewPackagePolicy;

    before(async function () {
      await esArchiver.load('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
      await kibanaServer.savedObjects.cleanStandardList();
      if (!isDockerRegistryEnabledOrSkipped(providerContext)) {
        return;
      }

      await enableSecrets(providerContext);

      await supertest.delete(`/api/fleet/epm/packages/endpoint/8.6.1`).set('kbn-xsrf', 'xxxx');
      const [{ body: agentPolicyResponse }, { body: managedAgentPolicyResponse }] =
        await Promise.all([
          supertest.post(`/api/fleet/agent_policies`).set('kbn-xsrf', 'xxxx').send({
            name: 'Test policy',
            namespace: 'default',
          }),
          supertest.post(`/api/fleet/agent_policies`).set('kbn-xsrf', 'xxxx').send({
            name: 'Test hosted agent policy',
            namespace: 'default',
            is_managed: true,
          }),
        ]);

      agentPolicyId = agentPolicyResponse.item.id;

      // if one already exists, re-use that
      const managedExists = managedAgentPolicyResponse.statusCode === 409;
      if (managedExists) {
        const errorRegex = /^agent policy \'(?<id>[\w,\-]+)\' already exists/i;
        const result = errorRegex.exec(managedAgentPolicyResponse.message);
        if (result?.groups?.id) {
          managedAgentPolicyId = result.groups.id;
        }
      } else {
        managedAgentPolicyId = managedAgentPolicyResponse.item.id;
      }

      inputOnlyBasePackagePolicy = {
        name: 'input-only-test-1',
        description: '',
        namespace: 'default',
        policy_id: agentPolicyId,
        policy_ids: [agentPolicyId],
        enabled: true,
        inputs: [
          {
            type: 'logfile',
            policy_template: 'logs',
            enabled: true,
            streams: [
              {
                enabled: true,
                data_stream: { type: 'logs', dataset: 'input_package.logs' },
                vars: {
                  paths: { type: 'text', value: ['/tmp/test.log'] },
                  tags: { type: 'text', value: ['tag1'] },
                  ignore_older: { value: '72h', type: 'text' },
                  'data_stream.dataset': { type: 'text', value: 'input_package_test' },
                },
              },
            ],
          },
        ],
        package: { name: 'input_package', title: 'Input only package', version: '1.0.0' },
      };

      const { body: packagePolicyResponse } = await supertest
        .post(`/api/fleet/package_policies`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'default',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        });
      packagePolicyId = packagePolicyResponse.item.id;

      const { body: packagePolicyResponse2 } = await supertest
        .post(`/api/fleet/package_policies`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-2',
          description: '',
          namespace: 'default',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        });
      packagePolicyId2 = packagePolicyResponse2.item.id;

      const { body: packagePolicyResponse3 } = await supertest
        .post(`/api/fleet/package_policies`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'update-package-policy-with_required_variables-1',
          description: '',
          namespace: 'default',
          policy_id: agentPolicyId,
          inputs: {
            'with_required_variables-test_input': {
              streams: {
                'with_required_variables.log': {
                  vars: { test_var_required: 'I am required' },
                },
              },
            },
          },
          package: {
            name: 'with_required_variables',
            version: '0.1.0',
          },
        });
      packagePolicyId3 = packagePolicyResponse3.item.id;

      const { body: endpointPackagePolicyResponse } = await supertest
        .post(`/api/fleet/package_policies`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'endpoint-1',
          description: '',
          namespace: 'default',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [
            {
              enabled: true,
              streams: [],
              type: 'endpoint',
            },
          ],
          force: true,
          package: {
            name: 'endpoint',
            title: 'Elastic Defend',
            version: '8.6.1',
          },
        });
      endpointPackagePolicyId = endpointPackagePolicyResponse.item.id;

      const { body: secretsPackagePolicyResponse } = await supertest
        .post(`/api/fleet/package_policies?format=simplified`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'secrets-1',
          description: '',
          namespace: 'default',
          policy_id: agentPolicyId,
          inputs: {
            'secrets-test_input': {
              vars: {
                input_var_secret: 'input_var_secret_value',
              },
            },
          },
          vars: {
            package_var_non_secret: 'package_var_non_secret_value',
            package_var_secret: 'package_var_secret_value',
          },
          force: true,
          package: {
            name: 'secrets',
            version: '1.1.0',
          },
        });
      packagePolicySecrets = secretsPackagePolicyResponse.item;
      packagePolicySecretsId = secretsPackagePolicyResponse.item.id;

      const { body: inputOnlyPolicyResponse } = await supertest
        .post(`/api/fleet/package_policies`)
        .set('kbn-xsrf', 'xxxx')
        .send(inputOnlyBasePackagePolicy);

      inputOnlyPackagePolicyId = inputOnlyPolicyResponse.item.id;
    });

    after(async function () {
      await supertest
        .post(`/api/fleet/agent_policies/delete`)
        .set('kbn-xsrf', 'xxxx')
        .send({ agentPolicyId });
      // uninstall endpoint package
      await supertest
        .delete(`/api/fleet/epm/packages/endpoint/8.6.1`)
        .set('kbn-xsrf', 'xxxx')
        .expect(200);
      await supertest
        .delete(`/api/fleet/epm/packages/input_package/1.0.0`)
        .set('kbn-xsrf', 'xxxx')
        .expect(200);

      await esArchiver.unload('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
      await kibanaServer.savedObjects.cleanStandardList();
    });

    it('should work with valid values on "regular" policies', async function () {
      await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'updated_namespace',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        });
    });

    it('should return a 400 when updating with a path-traversal input id', async function () {
      const { body } = await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'default',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [
            {
              id: '../../../../../../tmp/evil',
              type: 'logfile',
              policy_template: 'template_a',
              enabled: true,
              streams: [],
            },
          ],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        })
        .expect(400);
      expect(body.message).to.contain('path traversal');
    });

    it('should return a 400 when updating with a path-traversal id in overrides.inputs', async function () {
      const { body } = await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'default',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [
            {
              id: 'safe-input-id',
              type: 'logfile',
              policy_template: 'template_a',
              enabled: true,
              streams: [],
            },
          ],
          overrides: {
            inputs: {
              'safe-input-id': { id: '../../../../../../tmp/evil' },
            },
          },
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        })
        .expect(400);
      expect(body.message).to.contain('path traversal');
    });

    it('should return a 400 when updating with a path-traversal nested stream id in overrides.inputs', async function () {
      const { body } = await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'default',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [
            {
              id: 'safe-input-id',
              type: 'logfile',
              policy_template: 'template_a',
              enabled: true,
              streams: [],
            },
          ],
          overrides: {
            inputs: {
              'safe-input-id': {
                streams: [{ id: 'a/../../../../../../tmp/evil' }],
              },
            },
          },
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        })
        .expect(400);
      expect(body.message).to.contain('path traversal');
    });

    it('should work with multiple policy ids', async function () {
      const response = await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'updated_namespace',
          policy_ids: [agentPolicyId, managedAgentPolicyId],
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        });
      expect(response.body.item.policy_ids).to.eql([agentPolicyId, managedAgentPolicyId]);
    });

    it('should work with no policy ids', async function () {
      const { body: packagePolicyResponse } = await supertest
        .post(`/api/fleet/package_policies`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-to-clear-policy',
          description: '',
          namespace: 'default',
          policy_id: agentPolicyId,
          policy_ids: [agentPolicyId],
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        });
      const response = await supertest
        .put(`/api/fleet/package_policies/${packagePolicyResponse.item.id}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          policy_ids: [],
        })
        .expect(200);
      expect(response.body.item.policy_id).to.eql(null);
      expect(response.body.item.policy_ids).to.eql([]);
    });

    it('should trim whitespace from name on update', async function () {
      await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: '  filetest-1  ',
          description: '',
          namespace: 'updated_namespace',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        });

      const { item: policy } = await getPackagePolicyById(packagePolicyId);

      expect(policy.name).to.equal('filetest-1');
    });

    it('should work with valid values on hosted policies', async function () {
      await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'updated_namespace',
          policy_id: managedAgentPolicyId,
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        });
    });

    it('should return a 409 if there is another package policy with the same name', async function () {
      await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId2}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'updated_namespace',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        })
        .expect(409);
    });

    it('should return a 409 if there is another package policy with the same name on a different policy', async function () {
      const { body: agentPolicyResponse } = await supertest
        .post(`/api/fleet/agent_policies`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'Test policy 2',
          namespace: 'default',
        });
      const otherAgentPolicyId = agentPolicyResponse.item.id;

      await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId2}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'updated_namespace',
          policy_id: otherAgentPolicyId,
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        })
        .expect(409);
    });

    it('should work with frozen input vars', async function () {
      await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'updated_namespace',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [
            {
              enabled: true,
              type: 'test-input',
              streams: [],
              vars: {
                frozen_var: {
                  type: 'text',
                  value: 'abc',
                  frozen: true,
                },
                unfrozen_var: {
                  type: 'text',
                  value: 'def',
                },
              },
            },
          ],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        });
    });

    it('should succeed and return formatted inputs when the format=simplified query param is passed', async function () {
      const {
        body: { item },
      } = await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId}?format=simplified`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'updated_namespace',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        })
        .expect(200);

      expect(Array.isArray(item.inputs)).to.be(false);
    });

    it('should succeed and return arrayed inputs when the format=legacy query param is passed', async function () {
      const {
        body: { item },
      } = await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId}?format=legacy`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'updated_namespace',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        })
        .expect(200);

      expect(Array.isArray(item.inputs));
    });

    it('should return 400 if an invalid format query param is passed', async function () {
      await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId}?format=foo`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: 'filetest-1',
          description: '',
          namespace: 'updated_namespace',
          policy_id: agentPolicyId,
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        })
        .expect(400);
    });

    it('should return 200 and disable an input that has all disabled streams', async function () {
      const { body } = await supertest
        .put(`/api/fleet/package_policies/${packagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          enabled: true,
          inputs: [
            {
              enabled: true,
              streams: [
                {
                  enabled: false,
                  data_stream: {
                    type: 'logs',
                    dataset: 'test.some_logs',
                  },
                },
              ],
              type: 'single_input',
            },
          ],
        })
        .expect(200);
      expect(body.item.inputs[0].enabled).to.eql(false);
    });

    it('should allow to override inputs', async function () {
      await supertest
        .put(`/api/fleet/package_policies/${endpointPackagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          overrides: {
            inputs: {
              'policy-id': {
                log_level: 'debug',
              },
            },
          },
        })
        .expect(200);
    });

    it('should not allow to override compiled_streams', async function () {
      await supertest
        .put(`/api/fleet/package_policies/${endpointPackagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          overrides: {
            inputs: {
              compiled_streams: {},
            },
          },
        })
        .expect(400);
    });

    it('should not allow to override compiled_inputs', async function () {
      await supertest
        .put(`/api/fleet/package_policies/${endpointPackagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          overrides: {
            inputs: {
              compiled_inputs: {},
            },
          },
        })
        .expect(400);
    });

    it('should not allow to override properties other than inputs', async function () {
      await supertest
        .put(`/api/fleet/package_policies/${endpointPackagePolicyId}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          overrides: {
            name: 'test',
          },
        })
        .expect(400);
    });

    it('should return 400 when updating an agentless integration policy', async function () {
      const { body: packagePolicyResponse } = await supertest
        .post(`/api/fleet/package_policies`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          name: `agentless-integration-policy-${Date.now()}`,
          description: '',
          namespace: 'default',
          policy_ids: [],
          enabled: true,
          inputs: [],
          package: {
            name: 'filetest',
            title: 'For File Tests',
            version: '0.1.0',
          },
        })
        .expect(200);
      const packagePolicyIdToUpdate = packagePolicyResponse.item.id;
      // The legacy API rejects agentless policies, so flag the policy directly on the saved object.
      const {
        body: { item: settings },
      } = await supertest.get('/api/fleet/settings').expect(200);
      await kibanaServer.savedObjects.update({
        type:
          settings.use_space_awareness_migration_status === 'success'
            ? PACKAGE_POLICY_SAVED_OBJECT_TYPE
            : LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
        id: packagePolicyIdToUpdate,
        attributes: { supports_agentless: true },
      });

      const response = await supertest
        .put(`/api/fleet/package_policies/${packagePolicyIdToUpdate}`)
        .set('kbn-xsrf', 'xxxx')
        .send({
          description: 'updated',
        })
        .expect(400);

      expect(response.body.message).to.eql(
        `To update managed integrations, use the managed integrations API. Offending ID: ${packagePolicyIdToUpdate}.`
      );
    });

    describe('Simplified package policy', () => {
      it('should work with valid values', async function () {
        await supertest
          .put(`/api/fleet/package_policies/${packagePolicyId3}`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `update-simplified-package-policy-with_required_variables-${Date.now()}`,
            description: '',
            namespace: 'default',
            policy_id: agentPolicyId,
            inputs: {
              'with_required_variables-test_input': {
                streams: {
                  'with_required_variables.log': {
                    vars: { test_var_required: 'I am required' },
                  },
                },
              },
            },
            package: {
              name: 'with_required_variables',
              version: '0.1.0',
            },
          })
          .expect(200);
      });

      it('should work with secret values', async function () {
        await supertest
          .put(`/api/fleet/package_policies/${packagePolicySecretsId}`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `update-simplified-package-policy-with_required_variables-${Date.now()}`,
            description: '',
            namespace: 'default',
            policy_id: agentPolicyId,
            inputs: packagePolicySecrets.inputs,
            vars: packagePolicySecrets.vars,
            package: {
              name: 'secrets',
              version: '1.1.0',
            },
          })
          .expect(200);
      });

      it('should return a 400 with invalid inputs', async function () {
        const { body } = await supertest
          .put(`/api/fleet/package_policies/${packagePolicyId3}`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `update-simplified-package-policy-with_required_variables-${Date.now()}`,
            description: '',
            namespace: 'default',
            policy_id: agentPolicyId,
            inputs: {
              'with_required_variables-i-do-not-exists': {},
            },
            package: {
              name: 'with_required_variables',
              version: '0.1.0',
            },
          })
          .expect(400);
        expect(body.message).eql('Input not found: with_required_variables-i-do-not-exists');
      });

      it('should return a 400 if dataset is edited on input only package policy', async function () {
        const updatedPolicy = JSON.parse(JSON.stringify(inputOnlyBasePackagePolicy));

        updatedPolicy.inputs[0].streams[0].vars['data_stream.dataset'].value = 'updated_dataset';

        const { body } = await supertest
          .put(`/api/fleet/package_policies/${inputOnlyPackagePolicyId}`)
          .set('kbn-xsrf', 'xxxx')
          .send(updatedPolicy)
          .expect(400);
        expect(body.message).eql(
          'Package policy dataset cannot be modified, please create a new package policy.'
        );
      });

      it('should succeed and return formatted inputs when the format=simplified query param is passed', async function () {
        const {
          body: { item },
        } = await supertest
          .put(`/api/fleet/package_policies/${packagePolicyId3}?format=simplified`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `update-simplified-package-policy-with_required_variables-${Date.now()}`,
            description: '',
            namespace: 'default',
            policy_id: agentPolicyId,
            inputs: {
              'with_required_variables-test_input': {
                streams: {
                  'with_required_variables.log': {
                    vars: { test_var_required: 'I am required' },
                  },
                },
              },
            },
            package: {
              name: 'with_required_variables',
              version: '0.1.0',
            },
          })
          .expect(200);

        expect(Array.isArray(item.inputs)).to.be(false);
      });

      it('should succeed and return arrayed inputs when the format=legacy query param is passed', async function () {
        const {
          body: { item },
        } = await supertest
          .put(`/api/fleet/package_policies/${packagePolicyId3}?format=legacy`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `update-simplified-package-policy-with_required_variables-${Date.now()}`,
            description: '',
            namespace: 'default',
            policy_id: agentPolicyId,
            inputs: {
              'with_required_variables-test_input': {
                streams: {
                  'with_required_variables.log': {
                    vars: { test_var_required: 'I am required' },
                  },
                },
              },
            },
            package: {
              name: 'with_required_variables',
              version: '0.1.0',
            },
          })
          .expect(200);

        expect(Array.isArray(item.inputs));
      });

      it('should return 400 if an invalid format query param is passed', async function () {
        await supertest
          .put(`/api/fleet/package_policies/${packagePolicyId3}?format=foo`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `update-simplified-package-policy-with_required_variables-${Date.now()}`,
            description: '',
            namespace: 'default',
            policy_id: agentPolicyId,
            inputs: {
              'with_required_variables-test_input': {
                streams: {
                  'with_required_variables.log': {
                    vars: { test_var_required: 'I am required' },
                  },
                },
              },
            },
            package: {
              name: 'with_required_variables',
              version: '0.1.0',
            },
          })
          .expect(400);
      });
      it('should preserve input-level and stream-level config on simplified update and allow clearing via typed update', async function () {
        const inputConfig = {
          custom_input: {
            value: {
              packs: {
                'default--pack-1': {
                  queries: { q1: { query: 'SELECT 1;', interval: 60 } },
                },
              },
            },
          },
        };
        const streamConfig = {
          custom_stream: {
            value: { nested: { flag: true } },
          },
        };

        const createRes = await supertest
          .post(`/api/fleet/package_policies`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `simplified-config-preserve-${Date.now()}`,
            description: '',
            namespace: 'default',
            policy_id: agentPolicyId,
            inputs: {
              'with_required_variables-test_input': {
                streams: {
                  'with_required_variables.log': {
                    vars: { test_var_required: 'initial' },
                  },
                },
              },
            },
            package: {
              name: 'with_required_variables',
              version: '0.1.0',
            },
          })
          .expect(200);

        const createdId = createRes.body.item.id;
        try {
          const { item: fullPolicy } = await getPackagePolicyById(createdId);
          const typedInputs = fullPolicy.inputs.map((input: PackagePolicyInput) => ({
            ...omit(input, ['compiled_input']),
            config: inputConfig,
            streams: input.streams.map((stream: PackagePolicyInputStream) => ({
              ...omit(stream, ['compiled_stream']),
              config: streamConfig,
            })),
          }));

          await supertest
            .put(`/api/fleet/package_policies/${createdId}`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: fullPolicy.name,
              description: fullPolicy.description,
              namespace: fullPolicy.namespace,
              policy_id: agentPolicyId,
              enabled: fullPolicy.enabled,
              inputs: typedInputs,
              package: fullPolicy.package,
            })
            .expect(200);

          // 1. Simplified update with ?format=simplified preserves config
          const updatedName = `simplified-config-preserve-updated-${Date.now()}`;
          const {
            body: { item: simplifiedItem },
          } = await supertest
            .put(`/api/fleet/package_policies/${createdId}?format=simplified`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: updatedName,
              description: 'updated via simplified format',
              namespace: 'default',
              policy_id: agentPolicyId,
              inputs: {
                'with_required_variables-test_input': {
                  streams: {
                    'with_required_variables.log': {
                      vars: { test_var_required: 'updated-value' },
                    },
                  },
                },
              },
              package: {
                name: 'with_required_variables',
                version: '0.1.0',
              },
            })
            .expect(200);

          expect(simplifiedItem.name).to.eql(updatedName);
          expect(Array.isArray(simplifiedItem.inputs)).to.be(false);
          expect(
            simplifiedItem.inputs['with_required_variables-test_input'].streams[
              'with_required_variables.log'
            ].vars.test_var_required
          ).to.eql('updated-value');

          const { item: afterSimplifiedPolicy } = await getPackagePolicyById(createdId);
          expect(afterSimplifiedPolicy.name).to.eql(updatedName);
          expect(afterSimplifiedPolicy.description).to.eql('updated via simplified format');
          expect(afterSimplifiedPolicy.inputs[0].config).to.eql(inputConfig);
          expect(afterSimplifiedPolicy.inputs[0].streams[0].config).to.eql(streamConfig);
          expect(afterSimplifiedPolicy.inputs[0].streams[0].vars.test_var_required.value).to.eql(
            'updated-value'
          );

          // 2. Simplified update without format query param also preserves and returns config
          const {
            body: { item: noFormatItem },
          } = await supertest
            .put(`/api/fleet/package_policies/${createdId}`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: updatedName,
              description: 'updated without format query param',
              namespace: 'default',
              policy_id: agentPolicyId,
              inputs: {
                'with_required_variables-test_input': {
                  streams: {
                    'with_required_variables.log': {
                      vars: { test_var_required: 'updated-again' },
                    },
                  },
                },
              },
              package: {
                name: 'with_required_variables',
                version: '0.1.0',
              },
            })
            .expect(200);

          expect(Array.isArray(noFormatItem.inputs)).to.be(true);
          expect(noFormatItem.inputs[0].config).to.eql(inputConfig);
          expect(noFormatItem.inputs[0].streams[0].config).to.eql(streamConfig);
          expect(noFormatItem.inputs[0].streams[0].vars.test_var_required.value).to.eql(
            'updated-again'
          );

          // 3. Complete (typed array) update without config still clears config intentionally
          const clearedInputs = noFormatItem.inputs.map((input: PackagePolicyInput) => ({
            ...omit(input, ['compiled_input', 'config']),
            streams: input.streams.map((stream: PackagePolicyInputStream) =>
              omit(stream, ['compiled_stream', 'config'])
            ),
          }));
          const {
            body: { item: clearedItem },
          } = await supertest
            .put(`/api/fleet/package_policies/${createdId}`)
            .set('kbn-xsrf', 'xxxx')
            .send({
              name: updatedName,
              description: 'cleared via typed update',
              namespace: 'default',
              policy_id: agentPolicyId,
              enabled: noFormatItem.enabled,
              inputs: clearedInputs,
              package: noFormatItem.package,
            })
            .expect(200);

          expect(clearedItem.inputs[0].config).to.be(undefined);
          expect(clearedItem.inputs[0].streams[0].config).to.be(undefined);

          const { item: afterClearPolicy } = await getPackagePolicyById(createdId);
          expect(afterClearPolicy.inputs[0].config).to.be(undefined);
          expect(afterClearPolicy.inputs[0].streams[0].config).to.be(undefined);
        } finally {
          await supertest
            .delete(`/api/fleet/package_policies/${createdId}`)
            .set('kbn-xsrf', 'xxxx');
        }
      });

      it('should return 400 when converting a package policy to an agentless deployment', async () => {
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

        const createRes = await supertest
          .post(`/api/fleet/package_policies`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: 'test agentless custom package',
            description: '',
            namespace: 'default',
            policy_ids: [agentPolicyId],
            enabled: true,
            inputs: [],
            package: {
              name: testCustomIntegrationName,
              title: 'Test Custom Integration',
              version: '1.0.0',
            },
          });

        expect(createRes.statusCode).equal(200);
        const customPackagePolicyId = createRes.body.item.id;

        const res = await supertest
          .put(`/api/fleet/package_policies/${customPackagePolicyId}`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: 'test agentless custom package',
            description: '',
            namespace: 'default',
            policy_ids: [agentPolicyId],
            enabled: true,
            inputs: [],
            package: {
              name: testCustomIntegrationName,
              title: 'Test Custom Integration',
              version: '1.0.0',
            },
            supports_agentless: true,
          });

        expect(res.statusCode).equal(400);
        expect(res.body.message).equal(
          `To update managed integrations, use the managed integrations API. Offending ID: ${customPackagePolicyId}.`
        );

        // Associated agent policies that existed before agentless deployment update should NOT be deleted
        await supertest.get(`/api/fleet/agent_policies/${agentPolicyId}`).expect(200);
      });
    });

    describe('Package name immutability', () => {
      it('should return 400 when package name is changed', async function () {
        const response = await supertest
          .put(`/api/fleet/package_policies/${packagePolicyId}`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: 'filetest-1',
            description: '',
            namespace: 'default',
            policy_id: agentPolicyId,
            enabled: true,
            inputs: [],
            package: {
              name: 'with_required_variables',
              title: 'With Required Variables',
              version: '0.1.0',
            },
          })
          .expect(400);

        expect(response.body.message).to.eql(
          'Cannot change the package of an existing integration policy. Create a new policy with the desired package.'
        );
      });

      it('should return 200 when package name is unchanged', async function () {
        await supertest
          .put(`/api/fleet/package_policies/${packagePolicyId}`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: 'filetest-1',
            description: 'updated description',
            namespace: 'default',
            policy_id: agentPolicyId,
            enabled: true,
            inputs: [],
            package: {
              name: 'filetest',
              title: 'For File Tests',
              version: '0.1.0',
            },
          })
          .expect(200);
      });
    });

    describe('Agent variable placeholder in data_stream.dataset', () => {
      const placeholder = '${env.LOGS_DATASET}';
      let placeholderPolicyId: string;

      const buildBody = (description: string, dataset: string) => ({
        policy_id: agentPolicyId,
        force: true,
        package: { name: 'integration_to_input', version: '1.0.0' },
        name: 'integration_to_input-placeholder',
        description,
        namespace: 'default',
        inputs: {
          'logs-logfile': {
            enabled: true,
            streams: {
              'integration_to_input.log': {
                enabled: true,
                vars: {
                  paths: ['/tmp/test.log'],
                  'data_stream.dataset': dataset,
                  custom: '',
                },
              },
            },
          },
        },
      });

      before(async () => {
        const { body } = await supertest
          .post(`/api/fleet/package_policies`)
          .set('kbn-xsrf', 'xxxx')
          .send(buildBody('', placeholder))
          .expect(200);
        placeholderPolicyId = body.item.id;
      });

      after(async () => {
        await supertest
          .delete(`/api/fleet/package_policies/${placeholderPolicyId}`)
          .set('kbn-xsrf', 'xxxx');
      });

      it('should allow updating another field while the placeholder is unchanged', async () => {
        const { body } = await supertest
          .put(`/api/fleet/package_policies/${placeholderPolicyId}`)
          .set('kbn-xsrf', 'xxxx')
          .send(buildBody('updated description', placeholder))
          .expect(200);

        expect(body.item.description).to.eql('updated description');
      });

      it('should still reject changing the dataset value', async () => {
        const { body } = await supertest
          .put(`/api/fleet/package_policies/${placeholderPolicyId}`)
          .set('kbn-xsrf', 'xxxx')
          .send(buildBody('updated description', 'somedataset'))
          .expect(400);

        expect(body.message).to.eql(
          'Package policy dataset cannot be modified, please create a new package policy.'
        );
      });
    });

    describe('Input Packages', () => {
      it('should install index templates when upgrading from input package to integration package', async () => {
        const { body: packagePolicyResponse } = await supertest
          .post(`/api/fleet/package_policies`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            policy_id: agentPolicyId,
            force: true,
            package: {
              name: 'integration_to_input',
              version: '1.0.0',
            },
            name: 'integration_to_input-1',
            description: '',
            namespace: 'default',
            inputs: {
              'logs-logfile': {
                enabled: true,
                streams: {
                  'integration_to_input.log': {
                    enabled: true,
                    vars: {
                      paths: ['/tmp/test.log'],
                      'data_stream.dataset': 'somedataset',
                      custom: '',
                    },
                  },
                },
              },
            },
          });

        const inputPackagePolicyId = packagePolicyResponse.item.id;

        // index a document so the data stream is created
        await es.index({
          index: 'logs-somedataset-default',
          body: {
            '@timestamp': new Date().toISOString(),
            message: 'test',
          },
          refresh: 'true',
        });

        await supertest
          .put(`/api/fleet/package_policies/${inputPackagePolicyId}`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            package: {
              name: 'integration_to_input',
              version: '2.0.0',
              experimental_data_stream_features: [],
            },
            name: 'integration_to_input-1',
            namespace: 'default',
            description: '',
            policy_id: agentPolicyId,
            vars: {},
            inputs: {
              'logs-logfile': {
                enabled: true,
                streams: {
                  'integration_to_input.logs': {
                    enabled: true,
                    vars: {
                      paths: ['/tmp/test.log'],
                      'data_stream.dataset': 'somedataset',
                      tags: ['tag1'],
                      ignore_older: '72h',
                    },
                  },
                },
              },
            },
          })
          .expect(200);

        await retry.tryForTime(10000, async () => {
          const installation = await getInstallationInfo(
            supertest,
            'integration_to_input',
            '2.0.0'
          );

          expectIdArraysEqual(
            installation.installed_es.filter((item: any) => item.type !== 'knowledge_base'),
            [
              // assets from version 1.0.0
              { id: 'logs-integration_to_input.log', type: 'index_template' },
              { id: 'logs-integration_to_input.log-1.0.0', type: 'ingest_pipeline' },
              { id: 'logs-integration_to_input.log@custom', type: 'component_template' },
              { id: 'logs-integration_to_input.log@package', type: 'component_template' },
              // assets from version 2.0.0 for new package policy
              { id: 'logs-somedataset-2.0.0', type: 'ingest_pipeline' },
              { id: 'logs-somedataset', type: 'index_template' },
              { id: 'logs-somedataset@package', type: 'component_template' },
              { id: 'logs-somedataset@custom', type: 'component_template' },
              { id: 'logs@custom', type: 'component_template' },
              { id: 'integration_to_input@custom', type: 'component_template' },
            ]
          );
        });

        const dataset3PkgComponentTemplate = await getComponentTemplate('logs-somedataset@package');
        expect(dataset3PkgComponentTemplate).not.to.be(null);
      });
    });
  });
}
