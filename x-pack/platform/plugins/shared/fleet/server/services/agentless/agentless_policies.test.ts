/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  elasticsearchServiceMock,
  loggingSystemMock,
  savedObjectsClientMock,
} from '@kbn/core/server/mocks';
import { cloudMock } from '@kbn/cloud-plugin/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';

import { createAppContextStartContractMock, createPackagePolicyServiceMock } from '../../mocks';
import { assertSecretIdsReusable, deleteSecretsIfNotReferenced } from '../secrets';
import { getInstallation, getPackageInfo } from '../epm/packages';
import { getPackagePoliciesUpgradeBreakingChanges } from '../epm/packages/breaking_changes';
import { appContextService, cloudConnectorService } from '..';
import { agentPolicyService } from '../agent_policy';
import { agentlessAgentService } from '../agents/agentless_agent';

import { AgentlessPoliciesServiceImpl } from './agentless_policies';

jest.mock('../epm/packages/get');
jest.mock('../epm/packages/breaking_changes', () => ({
  ...jest.requireActual('../epm/packages/breaking_changes'),
  getPackagePoliciesUpgradeBreakingChanges: jest.fn(),
}));

jest.mock('../agent_policy');
jest.mock('../secrets', () => ({
  ...jest.requireActual('../secrets'),
  deleteSecretsIfNotReferenced: jest.fn(),
  assertSecretIdsReusable: jest.fn(),
}));

const buildAgentlessPackagePolicy = (overrides: Record<string, any> = {}): any => ({
  id: 'agentless-policy-id',
  name: 'Test Agentless Policy',
  namespace: 'default',
  description: 'test agentless policy',
  package: { name: 'test_agentless', title: 'Test Agentless', version: '1.0.0' },
  inputs: [],
  vars: {},
  policy_ids: ['agentless-policy-id'],
  revision: 1,
  supports_agentless: true,
  enabled: true,
  created_at: '2024-01-01T00:00:00.000Z',
  created_by: 'system',
  updated_at: '2024-01-01T00:00:00.000Z',
  updated_by: 'system',
  ...overrides,
});

// An input type on the AGENTLESS_DISABLED_INPUTS blocklist, which packages can still allow for
// agentless through the input's `deployment_modes` in the manifest.
const buildAwsS3Input = (): any => ({
  type: 'aws-s3',
  policy_template: 'cloudtrail',
  enabled: true,
  streams: [
    {
      enabled: true,
      data_stream: { type: 'logs', dataset: 'aws.cloudtrail' },
    },
  ],
});

const expectedAwsS3Inputs = {
  'cloudtrail-aws-s3': expect.objectContaining({
    enabled: true,
    streams: { 'aws.cloudtrail': expect.objectContaining({ enabled: true }) },
  }),
};

describe('AgentlessPoliciesService', () => {
  describe('createAgentlessPolicy', () => {
    let packagePolicyService: ReturnType<typeof createPackagePolicyServiceMock>;
    beforeEach(() => {
      const cloudSetup = cloudMock.createSetup();
      cloudSetup.isCloudEnabled = true;

      appContextService.start({
        ...createAppContextStartContractMock({
          agentless: { enabled: true },
        }),
        cloud: cloudSetup,
      });

      jest.resetAllMocks();
      packagePolicyService = createPackagePolicyServiceMock();
      packagePolicyService.create.mockImplementation(async (_, __, policy, opts) => {
        return {
          id: opts?.id || 'new-agentless-package-policy-id',
          name: policy.name,
          package: policy.package,
          inputs: [],
          namespace: policy.namespace,
          revision: 1,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          created_by: 'system',
          updated_by: 'system',
          enabled: true,
          policy_ids: policy.policy_ids || [],
        };
      });

      jest.mocked(agentPolicyService.create).mockImplementationOnce(async (_, __, policy, opts) => {
        return {
          id: opts?.id || 'new-agentless-policy-id',
          status: 'active',
          name: policy.name,
          namespace: policy.namespace,
          is_managed: policy.is_managed || false,
          revision: 1,
          created_at: new Date().toISOString(),
          is_protected: false,
          updated_at: new Date().toISOString(),
          updated_by: 'system',
        };
      });
      jest.mocked(agentPolicyService.delete).mockImplementationOnce(async () => ({}) as any);

      jest.mocked(getPackageInfo).mockImplementation(async ({ pkgName, pkgVersion }) => {
        if (pkgName === 'agentless_integration') {
          return {
            name: 'agentless_integration',
            version: '1.0.0',
            policy_templates: [
              {
                name: 'agentless_template',
                deployment_modes: ['agentless'],
              },
            ],
          } as any;
        }
        throw new Error('Package not found in mock');
      });
    });

    it('should create a new agentless policy', async () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      const result = await agentlessPoliciesService.createAgentlessPolicy({
        name: 'Test Agentless Policy',
        namespace: 'default',
        package: {
          name: 'agentless_integration',
          version: '1.0.0',
        },
        inputs: {},
      });

      expect(result).toBeDefined();

      expect(jest.mocked(agentPolicyService.create)).toHaveBeenCalledTimes(1);
      expect(jest.mocked(agentPolicyService.create)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({
          supports_agentless: true,
          data_output_id: expect.any(String),
          monitoring_output_id: expect.any(String),
        }),
        expect.objectContaining({})
      );
      expect(jest.mocked(packagePolicyService.create)).toHaveBeenCalledTimes(1);
      expect(jest.mocked(packagePolicyService.create)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({
          supports_agentless: true,
        }),
        expect.anything(),
        undefined,
        undefined
      );
      expect(jest.mocked(agentPolicyService.deployPolicy)).toHaveBeenCalledTimes(1);
      expect(jest.mocked(agentPolicyService.deployPolicy)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        undefined,
        expect.objectContaining({
          throwOnAgentlessError: true,
        })
      );
    });

    it('should refresh the agent version conditions of the agent policy before deploying it', async () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();
      jest.mocked(agentPolicyService.update).mockResolvedValue({} as any);

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await agentlessPoliciesService.createAgentlessPolicy({
        id: 'test-agentless-policy-id',
        name: 'Test Agentless Policy',
        namespace: 'default',
        package: {
          name: 'agentless_integration',
          version: '1.0.0',
        },
        inputs: {},
      });

      // The package policy is created without bumping the revision, which is what computes
      // `has_agent_version_conditions` otherwise: it is refreshed without a revision bump or deploy event.
      expect(jest.mocked(agentPolicyService.update)).toHaveBeenCalledTimes(1);
      expect(jest.mocked(agentPolicyService.update)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'test-agentless-policy-id',
        {},
        expect.objectContaining({ bumpRevision: false, skipValidation: true })
      );
      const [updateOrder] = jest.mocked(agentPolicyService.update).mock.invocationCallOrder;
      const [packagePolicyOrder] = jest.mocked(packagePolicyService.create).mock
        .invocationCallOrder;
      const [deployOrder] = jest.mocked(agentPolicyService.deployPolicy).mock.invocationCallOrder;
      expect(packagePolicyOrder).toBeLessThan(updateOrder);
      expect(updateOrder).toBeLessThan(deployOrder);
    });

    it('should delete agent policy if the agent version conditions cannot be refreshed', async () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();
      jest.mocked(agentPolicyService.update).mockRejectedValueOnce(new Error('update failed'));

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await expect(() =>
        agentlessPoliciesService.createAgentlessPolicy({
          id: 'test-agentless-policy-id',
          name: 'Test Agentless Policy',
          namespace: 'default',
          package: {
            name: 'agentless_integration',
            version: '1.0.0',
          },
          inputs: {},
        })
      ).rejects.toThrow('update failed');

      expect(jest.mocked(agentPolicyService.deployPolicy)).not.toHaveBeenCalled();
      expect(jest.mocked(agentPolicyService.delete)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'test-agentless-policy-id',
        expect.objectContaining({ force: true })
      );
    });

    it('should delete agent policy if an error occurs during package policy creation', async () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );
      jest.mocked(packagePolicyService.create).mockImplementationOnce(async () => {
        throw new Error('Error creating package policy');
      });

      await expect(() =>
        agentlessPoliciesService.createAgentlessPolicy({
          id: 'test-agentless-policy-id',
          name: 'Test Agentless Policy',
          namespace: 'default',
          package: {
            name: 'agentless_integration',
            version: '1.0.0',
          },
          inputs: {},
        })
      ).rejects.toThrow('Error creating package policy');

      expect(jest.mocked(agentPolicyService.create)).toHaveBeenCalledTimes(1);

      expect(jest.mocked(agentPolicyService.delete)).toHaveBeenCalledTimes(1);
      expect(jest.mocked(agentPolicyService.delete)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'test-agentless-policy-id',
        expect.objectContaining({
          force: true,
        })
      );
    });

    it('should delete agent policy if an error occurs during deployment', async () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );
      jest.mocked(agentPolicyService.deployPolicy).mockImplementationOnce(async () => {
        throw new Error('Error calling agentless API');
      });

      await expect(() =>
        agentlessPoliciesService.createAgentlessPolicy({
          id: 'test-agentless-policy-id',
          name: 'Test Agentless Policy',
          namespace: 'default',
          package: {
            name: 'agentless_integration',
            version: '1.0.0',
          },
          inputs: {},
        })
      ).rejects.toThrow('Error calling agentless API');

      expect(jest.mocked(agentPolicyService.create)).toHaveBeenCalledTimes(1);
      expect(jest.mocked(packagePolicyService.create)).toHaveBeenCalledTimes(1);

      expect(jest.mocked(agentPolicyService.delete)).toHaveBeenCalledTimes(1);
      expect(jest.mocked(agentPolicyService.delete)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'test-agentless-policy-id',
        expect.objectContaining({
          force: true,
        })
      );
    });
  });

  describe('updateAgentlessPolicy', () => {
    let packagePolicyService: ReturnType<typeof createPackagePolicyServiceMock>;

    const createService = () => {
      const soClient = savedObjectsClientMock.create();
      // Connector-reuse policy-group check queries package policies by cloud_connector_id;
      // default to "no existing usages" (an unattached connector is adoptable by any group).
      soClient.find.mockResolvedValue({
        saved_objects: [],
        total: 0,
        per_page: 1,
        page: 1,
      } as any);
      return new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        elasticsearchServiceMock.createClusterClient().asInternalUser,
        loggingSystemMock.createLogger()
      );
    };

    const buildUpdateRequest = (overrides: Record<string, any> = {}): any => ({
      name: 'Test Agentless Policy',
      namespace: 'default',
      package: { name: 'test_agentless', version: '1.0.0' },
      inputs: {},
      ...overrides,
    });

    beforeEach(() => {
      const cloudSetup = cloudMock.createSetup();
      cloudSetup.isCloudEnabled = true;

      appContextService.start({
        ...createAppContextStartContractMock({
          agentless: { enabled: true },
        }),
        cloud: cloudSetup,
      });

      jest.resetAllMocks();
      packagePolicyService = createPackagePolicyServiceMock();

      // Existing (stored) agentless package + agent policy.
      packagePolicyService.get.mockResolvedValue(buildAgentlessPackagePolicy());
      jest.mocked(agentPolicyService.get).mockResolvedValue({
        id: 'agentless-policy-id',
        name: 'Agentless policy for Test Agentless Policy',
        namespace: 'default',
        supports_agentless: true,
        agentless: { cluster_id: 'cluster-123' },
      } as any);

      // The update echoes back the new package policy so the mapper has a package to read.
      packagePolicyService.update.mockImplementation(async (_, __, id, policy: any) => ({
        id,
        name: policy.name,
        namespace: policy.namespace,
        package: policy.package,
        inputs: [],
        vars: policy.vars,
        revision: 2,
        supports_agentless: true,
        enabled: true,
        policy_ids: policy.policy_ids || [],
        cloud_connector_id: policy.cloud_connector_id,
        created_at: '2024-01-01T00:00:00.000Z',
        created_by: 'system',
        updated_at: '2024-01-02T00:00:00.000Z',
        updated_by: 'system',
      }));

      jest.mocked(agentPolicyService.update).mockResolvedValue({} as any);
      jest.mocked(agentPolicyService.deployPolicy).mockResolvedValue(undefined as any);

      jest.mocked(getPackageInfo).mockImplementation(
        async ({ pkgName, pkgVersion }) =>
          ({
            name: pkgName,
            title: 'Test Agentless',
            version: pkgVersion,
            policy_templates: [
              {
                name: 'test_template',
                deployment_modes: { agentless: { enabled: true, resources: {} } },
              },
            ],
          }) as any
      );
    });

    describe('secret refs in the request', () => {
      it('checks refs the policy does not hold yet, wherever they are in the request', async () => {
        packagePolicyService.get.mockResolvedValue(
          buildAgentlessPackagePolicy({ secret_references: [{ id: 'own-secret' }] })
        );

        // Stop right after the check: this test only looks at what it was asked.
        jest.mocked(assertSecretIdsReusable).mockRejectedValueOnce(new Error('stop here'));

        await expect(
          createService().updateAgentlessPolicy(
            'agentless-policy-id',
            buildUpdateRequest({
              vars: {
                access_key_id: { isSecretRef: true, id: 'own-secret' },
                secret_access_key: { isSecretRef: true, id: 'sibling-secret' },
              },
              inputs: {
                'a-input': {
                  vars: {
                    token: { isSecretRef: true, ids: ['multi-1', 'multi-2'] },
                    headers: {
                      isSecretRef: true,
                      ids: ['yaml-1', 'yaml-2'],
                      yaml: '{"A":"$co.elastic.secret{yaml-1}","B":"$co.elastic.secret{yaml-2}"}',
                    },
                  },
                },
              },
            })
          )
        ).rejects.toThrow('stop here');

        // The policy's own secret is not asked about; the others must be in use by a visible policy.
        expect(jest.mocked(assertSecretIdsReusable).mock.calls[0][1].sort()).toEqual([
          'multi-1',
          'multi-2',
          'sibling-secret',
          'yaml-1',
          'yaml-2',
        ]);
      });

      it('does not touch the policy when a ref is not reusable', async () => {
        jest
          .mocked(assertSecretIdsReusable)
          .mockRejectedValueOnce(new Error('Cannot reuse secret reference(s) [x]'));

        await expect(
          createService().updateAgentlessPolicy(
            'agentless-policy-id',
            buildUpdateRequest({ vars: { secret_access_key: { isSecretRef: true, id: 'x' } } })
          )
        ).rejects.toThrow(/Cannot reuse secret/);
        expect(packagePolicyService.update).not.toHaveBeenCalled();
        expect(jest.mocked(agentPolicyService.update)).not.toHaveBeenCalled();
      });

      it('asks nothing when the request carries no refs', async () => {
        await createService().updateAgentlessPolicy('agentless-policy-id', buildUpdateRequest());
        expect(assertSecretIdsReusable).toHaveBeenCalledWith(expect.anything(), []);
      });
    });

    describe('replaced secrets', () => {
      const withSecretReferences = (ids: string[]) =>
        packagePolicyService.update.mockImplementation(async (_, __, id, policy: any) => ({
          ...buildAgentlessPackagePolicy(),
          id,
          name: policy.name,
          package: policy.package,
          vars: policy.vars,
          secret_references: ids.map((secretId) => ({ id: secretId })),
        }));

      it('deletes the secrets the update replaced once the new revision is deployed', async () => {
        packagePolicyService.get.mockResolvedValue(
          buildAgentlessPackagePolicy({
            secret_references: [{ id: 'old-access-key' }, { id: 'old-secret-key' }],
          })
        );
        withSecretReferences(['new-access-key', 'new-secret-key']);

        await createService().updateAgentlessPolicy('agentless-policy-id', buildUpdateRequest());

        expect(deleteSecretsIfNotReferenced).toHaveBeenCalledTimes(1);
        expect(deleteSecretsIfNotReferenced).toHaveBeenCalledWith(
          expect.objectContaining({
            ids: ['old-access-key', 'old-secret-key'],
            agentPolicyIds: ['agentless-policy-id'],
            // Secrets are global: a policy in another Space may still reference one.
            checkAllSpaces: true,
          })
        );
        // Only after the agent policy bump and deploy: before that the compiled policy still
        // references the old secrets and they would be kept.
        const deleteOrder = jest.mocked(deleteSecretsIfNotReferenced).mock.invocationCallOrder[0];
        expect(jest.mocked(agentPolicyService.update).mock.invocationCallOrder[0]).toBeLessThan(
          deleteOrder
        );
        expect(
          jest.mocked(agentPolicyService.deployPolicy).mock.invocationCallOrder[0]
        ).toBeLessThan(deleteOrder);
      });

      it('keeps the secrets the updated policy still references', async () => {
        packagePolicyService.get.mockResolvedValue(
          buildAgentlessPackagePolicy({
            secret_references: [{ id: 'kept' }, { id: 'replaced' }],
          })
        );
        withSecretReferences(['kept', 'added']);

        await createService().updateAgentlessPolicy('agentless-policy-id', buildUpdateRequest());

        expect(deleteSecretsIfNotReferenced).toHaveBeenCalledWith(
          expect.objectContaining({ ids: ['replaced'] })
        );
      });

      it('deletes nothing when no secret was replaced', async () => {
        packagePolicyService.get.mockResolvedValue(
          buildAgentlessPackagePolicy({ secret_references: [{ id: 'same' }] })
        );
        withSecretReferences(['same']);

        await createService().updateAgentlessPolicy('agentless-policy-id', buildUpdateRequest());

        expect(deleteSecretsIfNotReferenced).not.toHaveBeenCalled();
      });

      it('never deletes the shared secrets of a policy that uses a cloud connector', async () => {
        packagePolicyService.get.mockResolvedValue(
          buildAgentlessPackagePolicy({
            cloud_connector_id: 'connector-1',
            secret_references: [{ id: 'connector-secret' }],
          })
        );
        withSecretReferences([]);

        await createService().updateAgentlessPolicy('agentless-policy-id', buildUpdateRequest());

        expect(deleteSecretsIfNotReferenced).not.toHaveBeenCalled();
      });

      it('does not fail the update when removing the replaced secrets fails', async () => {
        packagePolicyService.get.mockResolvedValue(
          buildAgentlessPackagePolicy({ secret_references: [{ id: 'old' }] })
        );
        withSecretReferences(['new']);
        jest.mocked(deleteSecretsIfNotReferenced).mockRejectedValue(new Error('es down'));

        await expect(
          createService().updateAgentlessPolicy('agentless-policy-id', buildUpdateRequest())
        ).resolves.toBeDefined();
      });
    });

    it('should update the package + agent policy, re-deploy, and return the mapped policy', async () => {
      const result = await createService().updateAgentlessPolicy(
        'agentless-policy-id',
        buildUpdateRequest({
          namespace: 'production',
        })
      );

      // Package policy is updated without bumping its revision (matches create).
      expect(packagePolicyService.update).toHaveBeenCalledTimes(1);
      expect(packagePolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless-policy-id',
        expect.objectContaining({ supports_agentless: true, namespace: 'production' }),
        expect.objectContaining({ bumpRevision: false })
      );

      // Backing agent policy is kept in sync (name derived, namespace mirrored). The agent-policy
      // update must NOT pass `bumpRevision: false`: it owns the single revision bump, which the
      // deployment-sync backstop compares against (`revision_idx < revision`) to self-heal a
      // diverged workload. (The package-policy update above is the one that opts out with
      // `bumpRevision: false`.)
      expect(jest.mocked(agentPolicyService.update)).toHaveBeenCalledTimes(1);
      expect(jest.mocked(agentPolicyService.update)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless-policy-id',
        expect.objectContaining({
          name: 'Agentless policy for Test Agentless Policy',
          namespace: 'production',
        }),
        expect.not.objectContaining({ bumpRevision: false })
      );

      // Live workload reconcile is the final step and surfaces agentless errors.
      expect(jest.mocked(agentPolicyService.deployPolicy)).toHaveBeenCalledTimes(1);
      expect(jest.mocked(agentPolicyService.deployPolicy)).toHaveBeenCalledWith(
        expect.anything(),
        'agentless-policy-id',
        undefined,
        expect.objectContaining({ throwOnAgentlessError: true })
      );

      // Response is the clean agentless contract (no Fleet internals).
      expect(result).toEqual(
        expect.objectContaining({ id: 'agentless-policy-id', namespace: 'production' })
      );
      expect(result).not.toHaveProperty('supports_agentless');
      expect(result).not.toHaveProperty('policy_ids');
      expect(result).not.toHaveProperty('revision');
    });

    it('should preserve the runtime cluster_id on the agent policy across the update', async () => {
      await createService().updateAgentlessPolicy('agentless-policy-id', buildUpdateRequest());

      expect(jest.mocked(agentPolicyService.update)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless-policy-id',
        expect.objectContaining({
          agentless: expect.objectContaining({ cluster_id: 'cluster-123' }),
        }),
        expect.anything()
      );
    });

    it('should preserve input-level and stream-level config across the update', async () => {
      const existingInputConfig = {
        cloud_formation_template_url: { value: 'https://s3.example/template.yaml' },
      };
      const existingStreamConfig = {
        processors: { value: [{ add_tags: { tags: ['managed'] } }] },
      };

      jest.mocked(getPackageInfo).mockResolvedValueOnce({
        name: 'test_agentless',
        title: 'Test Agentless',
        version: '1.0.0',
        policy_templates: [
          {
            name: 'test_template',
            deployment_modes: { agentless: { enabled: true, resources: {} } },
            inputs: [{ type: 'cloudbeat/cis_aws', vars: [] }],
          },
        ],
        data_streams: [
          {
            type: 'logs',
            dataset: 'cloud_security_posture.findings',
            package: 'test_agentless',
            path: 'findings',
            streams: [{ input: 'cloudbeat/cis_aws', vars: [] }],
          },
        ],
      } as any);

      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({
          inputs: [
            {
              type: 'cloudbeat/cis_aws',
              policy_template: 'test_template',
              enabled: true,
              config: existingInputConfig,
              streams: [
                {
                  enabled: true,
                  data_stream: { type: 'logs', dataset: 'cloud_security_posture.findings' },
                  config: existingStreamConfig,
                  vars: {},
                },
              ],
            },
          ],
        })
      );

      await createService().updateAgentlessPolicy(
        'agentless-policy-id',
        buildUpdateRequest({
          inputs: {
            'test_template-cloudbeat/cis_aws': { enabled: true },
          },
        })
      );

      const updatedPayload = packagePolicyService.update.mock.calls[0][3];
      expect(updatedPayload.inputs[0].config).toEqual(existingInputConfig);
      expect(updatedPayload.inputs[0].streams[0].config).toEqual(existingStreamConfig);
    });

    it('should clear omitted optional fields (full-replace semantics)', async () => {
      // Stored policy has description / tags / permissions set...
      packagePolicyService.get.mockReset();
      packagePolicyService.get.mockResolvedValue(
        buildAgentlessPackagePolicy({
          description: 'old description',
          global_data_tags: [{ name: 'team', value: 'old' }],
          additional_datastreams_permissions: ['logs-old-default'],
        })
      );

      // ...but the request omits them, so a full-replace PUT must clear them (not retain). This
      // matters because packagePolicyService.update persists via a partial saved-object update
      // that would otherwise keep the stale values.
      await createService().updateAgentlessPolicy('agentless-policy-id', buildUpdateRequest());

      expect(packagePolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless-policy-id',
        expect.objectContaining({
          description: '',
          global_data_tags: [],
          additional_datastreams_permissions: [],
        }),
        expect.anything()
      );
    });

    it('should throw a not found error when the package policy does not exist', async () => {
      packagePolicyService.get.mockReset();
      packagePolicyService.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('test')
      );

      await expect(() =>
        createService().updateAgentlessPolicy('missing-policy-id', buildUpdateRequest())
      ).rejects.toThrow('Agentless policy missing-policy-id not found');

      expect(packagePolicyService.update).not.toHaveBeenCalled();
      expect(jest.mocked(agentPolicyService.update)).not.toHaveBeenCalled();
    });

    it('should throw a not found error when the package policy is not agentless', async () => {
      packagePolicyService.get.mockReset();
      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ supports_agentless: false })
      );

      await expect(() =>
        createService().updateAgentlessPolicy('regular-policy-id', buildUpdateRequest())
      ).rejects.toThrow('Agentless policy regular-policy-id not found');

      expect(packagePolicyService.update).not.toHaveBeenCalled();
    });

    it('should throw a not found error when the backing agent policy is not agentless', async () => {
      jest.mocked(agentPolicyService.get).mockReset();
      jest.mocked(agentPolicyService.get).mockResolvedValueOnce({
        id: 'agentless-policy-id',
        supports_agentless: false,
      } as any);

      await expect(() =>
        createService().updateAgentlessPolicy('agentless-policy-id', buildUpdateRequest())
      ).rejects.toThrow('Agentless policy agentless-policy-id not found');

      expect(packagePolicyService.update).not.toHaveBeenCalled();
    });

    it('should reject a change to the package name', async () => {
      await expect(() =>
        createService().updateAgentlessPolicy(
          'agentless-policy-id',
          buildUpdateRequest({ package: { name: 'a_different_package', version: '1.0.0' } })
        )
      ).rejects.toThrow(
        'Cannot change the integration package of an agentless policy (from "test_agentless" to "a_different_package").'
      );

      expect(packagePolicyService.update).not.toHaveBeenCalled();
      expect(jest.mocked(agentPolicyService.update)).not.toHaveBeenCalled();
    });

    it('should update a legacy policy whose agent policy ID differs from its package policy ID', async () => {
      // Simulates policies created before the same-ID invariant was introduced: the package
      // policy's policy_ids[0] references a *different* agent policy ID.
      const legacyPackagePolicyId = 'f5ff1997-package-policy-id';
      const legacyAgentPolicyId = '0be3a541-agent-policy-id';

      packagePolicyService.get.mockReset();
      packagePolicyService.get.mockResolvedValue(
        buildAgentlessPackagePolicy({
          id: legacyPackagePolicyId,
          policy_ids: [legacyAgentPolicyId],
        })
      );
      jest.mocked(agentPolicyService.get).mockReset();
      jest.mocked(agentPolicyService.get).mockResolvedValue({
        id: legacyAgentPolicyId,
        name: 'Agentless policy for Test Agentless Policy',
        namespace: 'default',
        supports_agentless: true,
        agentless: { cluster_id: 'cluster-456' },
      } as any);

      await createService().updateAgentlessPolicy(legacyPackagePolicyId, buildUpdateRequest());

      // Package policy is updated using the package policy ID.
      expect(packagePolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        legacyPackagePolicyId,
        expect.objectContaining({ policy_ids: [legacyAgentPolicyId] }),
        expect.anything()
      );

      // Agent policy operations use the *agent* policy ID, not the package policy ID.
      expect(jest.mocked(agentPolicyService.update)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        legacyAgentPolicyId,
        expect.anything(),
        expect.anything()
      );
      expect(jest.mocked(agentPolicyService.deployPolicy)).toHaveBeenCalledWith(
        expect.anything(),
        legacyAgentPolicyId,
        undefined,
        expect.objectContaining({ throwOnAgentlessError: true })
      );
    });

    it('should warn and fall back to the package policy ID when policy_ids is empty on update', async () => {
      packagePolicyService.get.mockReset();
      packagePolicyService.get.mockResolvedValue(
        buildAgentlessPackagePolicy({ id: 'agentless-policy-id', policy_ids: [] })
      );

      const logger = loggingSystemMock.createLogger();
      const service = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        savedObjectsClientMock.create(),
        elasticsearchServiceMock.createClusterClient().asInternalUser,
        logger
      );

      await service.updateAgentlessPolicy('agentless-policy-id', buildUpdateRequest());

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('has no policy_ids entry'));
      // Falls back to policyId — agent policy operations still use that ID.
      expect(jest.mocked(agentPolicyService.update)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless-policy-id',
        expect.anything(),
        expect.anything()
      );
    });

    it('should allow a package version change and re-derive package info from the requested version', async () => {
      await createService().updateAgentlessPolicy(
        'agentless-policy-id',
        buildUpdateRequest({ package: { name: 'test_agentless', version: '2.0.0' } })
      );

      // Package info must be loaded for the requested version, not the stored one.
      expect(jest.mocked(getPackageInfo)).toHaveBeenCalledWith(
        expect.objectContaining({ pkgName: 'test_agentless', pkgVersion: '2.0.0' })
      );
      expect(packagePolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless-policy-id',
        expect.objectContaining({ package: expect.objectContaining({ version: '2.0.0' }) }),
        expect.objectContaining({ bumpRevision: false })
      );
      expect(jest.mocked(agentPolicyService.deployPolicy)).toHaveBeenCalledTimes(1);
    });

    it('should roll back the package and agent policy when the deploy fails', async () => {
      jest
        .mocked(agentPolicyService.deployPolicy)
        .mockRejectedValueOnce(new Error('Error calling agentless API'));

      await expect(() =>
        createService().updateAgentlessPolicy('agentless-policy-id', buildUpdateRequest())
      ).rejects.toThrow('Error calling agentless API');

      // Once for the update, once for the restore.
      expect(packagePolicyService.update).toHaveBeenCalledTimes(2);
      expect(jest.mocked(agentPolicyService.update)).toHaveBeenCalledTimes(2);
      // The restore re-applies the prior agent policy state.
      expect(jest.mocked(agentPolicyService.update)).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless-policy-id',
        expect.objectContaining({
          name: 'Agentless policy for Test Agentless Policy',
          agentless: expect.objectContaining({ cluster_id: 'cluster-123' }),
        }),
        expect.objectContaining({ force: true })
      );
    });

    it('should roll back using the agent policy ID (not package policy ID) for legacy policies', async () => {
      const legacyPackagePolicyId = 'f5ff1997-package-policy-id';
      const legacyAgentPolicyId = '0be3a541-agent-policy-id';

      packagePolicyService.get.mockReset();
      packagePolicyService.get.mockResolvedValue(
        buildAgentlessPackagePolicy({
          id: legacyPackagePolicyId,
          policy_ids: [legacyAgentPolicyId],
        })
      );
      jest.mocked(agentPolicyService.get).mockReset();
      jest.mocked(agentPolicyService.get).mockResolvedValue({
        id: legacyAgentPolicyId,
        name: 'Agentless policy for Test Agentless Policy',
        namespace: 'default',
        supports_agentless: true,
        agentless: { cluster_id: 'cluster-456' },
      } as any);
      jest
        .mocked(agentPolicyService.deployPolicy)
        .mockRejectedValueOnce(new Error('deploy failure'));

      await expect(() =>
        createService().updateAgentlessPolicy(legacyPackagePolicyId, buildUpdateRequest())
      ).rejects.toThrow('deploy failure');

      // Rollback must target the agent policy ID, not the package policy ID.
      expect(jest.mocked(agentPolicyService.update)).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.anything(),
        legacyAgentPolicyId,
        expect.objectContaining({
          agentless: expect.objectContaining({ cluster_id: 'cluster-456' }),
        }),
        expect.objectContaining({ force: true })
      );
    });

    it('should detach the cloud connector when cloud_connector is omitted on update', async () => {
      packagePolicyService.get.mockReset();
      packagePolicyService.get.mockResolvedValue(
        buildAgentlessPackagePolicy({ cloud_connector_id: 'old-connector-id' })
      );
      const createSpy = jest.spyOn(cloudConnectorService, 'create');
      const deleteSpy = jest.spyOn(cloudConnectorService, 'delete');

      const result = await createService().updateAgentlessPolicy(
        'agentless-policy-id',
        buildUpdateRequest()
      );

      expect(createSpy).not.toHaveBeenCalled();
      expect(result.cloud_connector).toBeNull();
      // The connector fields must be sent as explicit clearing values (null / false), NOT omitted:
      // `packagePolicyService.update` persists via a partial saved-object update where an omitted
      // (undefined) field is dropped on serialization and the stale stored value would be retained.
      expect(packagePolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless-policy-id',
        expect.objectContaining({ cloud_connector_id: null, supports_cloud_connector: false }),
        expect.anything()
      );
      // The previously-attached connector saved object is left intact: connectors have an
      // independent, shareable lifecycle and Fleet never garbage-collects them on detach.
      expect(deleteSpy).not.toHaveBeenCalled();
    });

    it('should not delete the previously-attached connector when swapping to a different one', async () => {
      packagePolicyService.get.mockReset();
      packagePolicyService.get.mockResolvedValue(
        buildAgentlessPackagePolicy({
          package: {
            name: 'cloud_security_posture',
            title: 'Cloud Security Posture',
            version: '3.1.1',
          },
          cloud_connector_id: 'old-connector-id',
        })
      );
      jest.mocked(getPackageInfo).mockReset();
      jest.mocked(getPackageInfo).mockResolvedValue({
        name: 'cloud_security_posture',
        title: 'Cloud Security Posture',
        version: '3.1.1',
        type: 'integration',
        data_streams: [
          {
            dataset: 'cloud_security_posture.findings',
            type: 'logs',
            title: 'Findings',
            package: 'cloud_security_posture',
            path: 'findings',
            streams: [
              {
                input: 'cloudbeat/cis_aws',
                enabled: true,
                template_path: 'findings.yml.hbs',
                title: 'Findings',
                vars: [{ name: 'role_arn', type: 'text', default: '' }],
              },
            ],
          },
        ],
        policy_templates: [
          {
            name: 'cspm',
            deployment_modes: { agentless: { enabled: true, resources: {} } },
            inputs: [{ type: 'cloudbeat/cis_aws', title: 'CIS AWS' }],
          },
        ],
      } as any);

      const getByIdSpy = jest.spyOn(cloudConnectorService, 'getById');
      getByIdSpy.mockResolvedValue({
        id: 'new-connector-id',
        name: 'new-connector',
        cloudProvider: 'aws',
        vars: {},
        packagePolicyCount: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any);
      const createSpy = jest.spyOn(cloudConnectorService, 'create');
      const deleteSpy = jest.spyOn(cloudConnectorService, 'delete');

      const result = await createService().updateAgentlessPolicy(
        'agentless-policy-id',
        buildUpdateRequest({
          package: { name: 'cloud_security_posture', version: '3.1.1' },
          cloud_connector: {
            enabled: true,
            target_csp: 'aws',
            cloud_connector_id: 'new-connector-id',
          },
          inputs: {
            'cspm-cloudbeat/cis_aws': {
              enabled: true,
              streams: {
                'cloud_security_posture.findings': {
                  enabled: true,
                  vars: { role_arn: 'arn:aws:iam::123456789012:role/TestRole' },
                },
              },
            },
          },
        })
      );

      // Reused the supplied connector, created nothing, and crucially did NOT delete the old one.
      expect(createSpy).not.toHaveBeenCalled();
      expect(deleteSpy).not.toHaveBeenCalled();
      expect(result.cloud_connector).toEqual({
        enabled: true,
        cloud_connector_id: 'new-connector-id',
      });
    });

    it('should create and wire a cloud connector when enabling it on update', async () => {
      // The stored policy must already be on the cloud_security_posture package: the package
      // name is immutable, so the cloud-connector enable transition happens within it.
      packagePolicyService.get.mockReset();
      packagePolicyService.get.mockResolvedValue(
        buildAgentlessPackagePolicy({
          package: {
            name: 'cloud_security_posture',
            title: 'Cloud Security Posture',
            version: '3.1.1',
          },
        })
      );
      jest.mocked(getPackageInfo).mockReset();
      jest.mocked(getPackageInfo).mockResolvedValue({
        name: 'cloud_security_posture',
        title: 'Cloud Security Posture',
        version: '3.1.1',
        type: 'integration',
        data_streams: [
          {
            dataset: 'cloud_security_posture.findings',
            type: 'logs',
            title: 'Findings',
            package: 'cloud_security_posture',
            path: 'findings',
            streams: [
              {
                input: 'cloudbeat/cis_aws',
                enabled: true,
                template_path: 'findings.yml.hbs',
                title: 'Findings',
                vars: [
                  { name: 'role_arn', type: 'text', default: '' },
                  { name: 'external_id', type: 'text', default: '' },
                ],
              },
            ],
          },
        ],
        policy_templates: [
          {
            name: 'cspm',
            deployment_modes: { agentless: { enabled: true, resources: {} } },
            inputs: [{ type: 'cloudbeat/cis_aws', title: 'CIS AWS' }],
          },
        ],
      } as any);

      const createSpy = jest.spyOn(cloudConnectorService, 'create');
      createSpy.mockResolvedValueOnce({
        id: 'aws-cloud-connector-123',
        name: 'arn:aws:iam::123456789012:role/TestRole',
        cloudProvider: 'aws',
        vars: {
          role_arn: { type: 'text', value: 'arn:aws:iam::123456789012:role/TestRole' },
          external_id: { id: 'ABCDEFGHIJKLMNOPQRST', isSecretRef: true },
        },
        packagePolicyCount: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any);

      const result = await createService().updateAgentlessPolicy(
        'agentless-policy-id',
        buildUpdateRequest({
          package: { name: 'cloud_security_posture', version: '3.1.1' },
          cloud_connector: { enabled: true, target_csp: 'aws' },
          inputs: {
            'cspm-cloudbeat/cis_aws': {
              enabled: true,
              streams: {
                'cloud_security_posture.findings': {
                  enabled: true,
                  vars: {
                    role_arn: 'arn:aws:iam::123456789012:role/TestRole',
                    external_id: { id: 'ABCDEFGHIJKLMNOPQRST', isSecretRef: true },
                  },
                },
              },
            },
          },
        })
      );

      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(result.cloud_connector).toEqual({
        enabled: true,
        cloud_connector_id: 'aws-cloud-connector-123',
      });
      expect(jest.mocked(agentPolicyService.deployPolicy)).toHaveBeenCalledWith(
        expect.anything(),
        'agentless-policy-id',
        undefined,
        expect.objectContaining({ throwOnAgentlessError: true })
      );
    });
  });

  describe('deleteAgentlessPolicy', () => {
    let packagePolicyService: ReturnType<typeof createPackagePolicyServiceMock>;
    beforeEach(() => {
      const cloudSetup = cloudMock.createSetup();
      cloudSetup.isCloudEnabled = true;

      appContextService.start({
        ...createAppContextStartContractMock({
          agentless: { enabled: true },
        }),
        cloud: cloudSetup,
      });

      jest.resetAllMocks();
      packagePolicyService = createPackagePolicyServiceMock();

      jest.mocked(agentPolicyService.delete).mockImplementationOnce(async () => ({}) as any);
    });

    it('should delete an existing agentless policy', async () => {
      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({
          id: 'existing-agentless-policy-id',
          policy_ids: ['existing-agentless-policy-id'],
        })
      );
      jest.mocked(agentPolicyService.get).mockResolvedValueOnce({
        supports_agentless: true,
      } as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await agentlessPoliciesService.deleteAgentlessPolicy('existing-agentless-policy-id');

      expect(jest.mocked(agentPolicyService.delete)).toHaveBeenCalledTimes(1);
      expect(jest.mocked(agentPolicyService.delete)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'existing-agentless-policy-id',
        expect.objectContaining({})
      );
    });

    it('should delete a legacy policy whose agent policy ID differs from its package policy ID', async () => {
      const legacyPackagePolicyId = 'f5ff1997-package-policy-id';
      const legacyAgentPolicyId = '0be3a541-agent-policy-id';

      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({
          id: legacyPackagePolicyId,
          policy_ids: [legacyAgentPolicyId],
        })
      );
      jest.mocked(agentPolicyService.get).mockResolvedValueOnce({
        id: legacyAgentPolicyId,
        supports_agentless: true,
      } as any);
      jest.mocked(agentPolicyService.delete).mockResolvedValueOnce({} as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await agentlessPoliciesService.deleteAgentlessPolicy(legacyPackagePolicyId);

      // Must delete the agent policy using the agent policy ID, not the package policy ID.
      expect(jest.mocked(agentPolicyService.delete)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        legacyAgentPolicyId,
        expect.anything()
      );
    });

    it('should warn and fall back to the package policy ID when policy_ids is empty', async () => {
      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ id: 'corrupt-policy-id', policy_ids: [] })
      );
      jest.mocked(agentPolicyService.get).mockResolvedValueOnce({
        id: 'corrupt-policy-id',
        supports_agentless: true,
      } as any);
      jest.mocked(agentPolicyService.delete).mockResolvedValueOnce({} as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await agentlessPoliciesService.deleteAgentlessPolicy('corrupt-policy-id');

      // When policy_ids is empty the code falls back to policyId and warns.
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('has no policy_ids entry'));
      // The fallback ID (package policy ID) is still used to delete the agent policy.
      expect(jest.mocked(agentPolicyService.delete)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'corrupt-policy-id',
        expect.anything()
      );
    });

    it('should throw a not found error when deleting a non-agentless package policy', async () => {
      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ id: 'non-agentless-policy-id', supports_agentless: false })
      );

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await expect(() =>
        agentlessPoliciesService.deleteAgentlessPolicy('non-agentless-policy-id')
      ).rejects.toThrow('Agentless policy non-agentless-policy-id not found');

      expect(jest.mocked(agentPolicyService.delete)).not.toHaveBeenCalled();
    });

    it('should throw a not found error when the package policy does not exist', async () => {
      packagePolicyService.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('test')
      );

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await expect(() =>
        agentlessPoliciesService.deleteAgentlessPolicy('missing-policy-id')
      ).rejects.toThrow('Agentless policy missing-policy-id not found');

      expect(jest.mocked(agentPolicyService.delete)).not.toHaveBeenCalled();
    });

    it('should rethrow non-404 errors from packagePolicyService.get', async () => {
      const transientError = Object.assign(new Error('transient ES failure'), {
        output: { statusCode: 503 },
      });
      packagePolicyService.get.mockRejectedValueOnce(transientError);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await expect(() =>
        agentlessPoliciesService.deleteAgentlessPolicy('some-policy-id')
      ).rejects.toThrow('transient ES failure');

      expect(jest.mocked(agentPolicyService.delete)).not.toHaveBeenCalled();
    });

    it('should clean up orphaned resources when agent policy is not found (404)', async () => {
      const packagePolicyId = 'orphaned-package-policy-id';
      const agentPolicyId = 'orphaned-agent-policy-id';

      const deleteAgentlessAgentSpy = jest
        .spyOn(agentlessAgentService, 'deleteAgentlessAgent')
        .mockResolvedValueOnce(undefined as any);

      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ id: packagePolicyId, policy_ids: [agentPolicyId] })
      );
      jest
        .mocked(agentPolicyService.get)
        .mockRejectedValueOnce(SavedObjectsErrorHelpers.createGenericNotFoundError('test'));

      packagePolicyService.findAllForAgentPolicy.mockResolvedValueOnce([
        { id: 'orphaned-pp-1', supports_agentless: true },
        { id: 'orphaned-pp-2', supports_agentless: true },
      ] as any);

      packagePolicyService.delete.mockResolvedValueOnce([
        { id: 'orphaned-pp-1', success: true },
        { id: 'orphaned-pp-2', success: true },
      ] as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await agentlessPoliciesService.deleteAgentlessPolicy(packagePolicyId);

      expect(jest.mocked(agentPolicyService.delete)).not.toHaveBeenCalled();
      // Orphan cleanup must use the agent policy ID (resolved from policy_ids[0]), not the
      // package policy ID — findAllForAgentPolicy and deleteAgentlessAgent both treat their
      // argument as an agent policy ID.
      expect(packagePolicyService.findAllForAgentPolicy).toHaveBeenCalledWith(
        soClient,
        agentPolicyId
      );
      expect(packagePolicyService.delete).toHaveBeenCalledWith(
        soClient,
        esClient,
        ['orphaned-pp-1', 'orphaned-pp-2'],
        expect.objectContaining({ force: undefined })
      );
      expect(packagePolicyService.delete).toHaveBeenCalledWith(
        soClient,
        esClient,
        expect.any(Array),
        expect.not.objectContaining({ skipUnassignFromAgentPolicies: true })
      );
      expect(deleteAgentlessAgentSpy).toHaveBeenCalledWith(agentPolicyId);

      deleteAgentlessAgentSpy.mockRestore();
    });

    it('should skip non-agentless sibling package policies and warn', async () => {
      const packagePolicyId = 'orphaned-package-policy-id';
      const agentPolicyId = 'orphaned-agent-policy-id';

      const deleteAgentlessAgentSpy = jest
        .spyOn(agentlessAgentService, 'deleteAgentlessAgent')
        .mockResolvedValueOnce(undefined as any);

      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ id: packagePolicyId, policy_ids: [agentPolicyId] })
      );
      jest
        .mocked(agentPolicyService.get)
        .mockRejectedValueOnce(SavedObjectsErrorHelpers.createGenericNotFoundError('test'));

      packagePolicyService.findAllForAgentPolicy.mockResolvedValueOnce([
        { id: 'agentless-pp', supports_agentless: true },
        { id: 'non-agentless-pp', supports_agentless: false },
      ] as any);

      packagePolicyService.delete.mockResolvedValueOnce([
        { id: 'agentless-pp', success: true },
      ] as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await agentlessPoliciesService.deleteAgentlessPolicy(packagePolicyId);

      // Only the agentless package policy is deleted; the sibling is skipped.
      expect(packagePolicyService.delete).toHaveBeenCalledWith(
        soClient,
        esClient,
        ['agentless-pp'],
        expect.anything()
      );
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('non-agentless-pp'));
      expect(deleteAgentlessAgentSpy).toHaveBeenCalledWith(agentPolicyId);

      deleteAgentlessAgentSpy.mockRestore();
    });

    it('should honour force when deleting orphaned agentless package policies', async () => {
      const packagePolicyId = 'orphaned-package-policy-id';
      const agentPolicyId = 'orphaned-agent-policy-id';

      const deleteAgentlessAgentSpy = jest
        .spyOn(agentlessAgentService, 'deleteAgentlessAgent')
        .mockResolvedValueOnce(undefined as any);

      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ id: packagePolicyId, policy_ids: [agentPolicyId] })
      );
      jest
        .mocked(agentPolicyService.get)
        .mockRejectedValueOnce(SavedObjectsErrorHelpers.createGenericNotFoundError('test'));

      packagePolicyService.findAllForAgentPolicy.mockResolvedValueOnce([
        { id: 'managed-pp', supports_agentless: true, is_managed: true },
      ] as any);

      packagePolicyService.delete.mockResolvedValueOnce([
        { id: 'managed-pp', success: true },
      ] as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await agentlessPoliciesService.deleteAgentlessPolicy(packagePolicyId, { force: true });

      expect(packagePolicyService.delete).toHaveBeenCalledWith(
        soClient,
        esClient,
        ['managed-pp'],
        expect.objectContaining({ force: true })
      );

      deleteAgentlessAgentSpy.mockRestore();
    });

    it('should throw PackagePolicyRestrictionRelatedError for managed agentless package policy without force', async () => {
      const packagePolicyId = 'orphaned-package-policy-id';
      const agentPolicyId = 'orphaned-agent-policy-id';

      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ id: packagePolicyId, policy_ids: [agentPolicyId] })
      );
      jest
        .mocked(agentPolicyService.get)
        .mockRejectedValueOnce(SavedObjectsErrorHelpers.createGenericNotFoundError('test'));

      packagePolicyService.findAllForAgentPolicy.mockResolvedValueOnce([
        { id: 'managed-pp', supports_agentless: true, is_managed: true },
      ] as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await expect(() =>
        agentlessPoliciesService.deleteAgentlessPolicy(packagePolicyId)
      ).rejects.toThrow('Cannot delete managed agentless policies without force');

      expect(packagePolicyService.delete).not.toHaveBeenCalled();
    });

    it('should throw FleetNotFoundError when no agentless package policies are found', async () => {
      const packagePolicyId = 'orphaned-package-policy-id';
      const agentPolicyId = 'orphaned-agent-policy-id';

      const deleteAgentlessAgentSpy = jest
        .spyOn(agentlessAgentService, 'deleteAgentlessAgent')
        .mockResolvedValueOnce(undefined as any);

      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ id: packagePolicyId, policy_ids: [agentPolicyId] })
      );
      jest
        .mocked(agentPolicyService.get)
        .mockRejectedValueOnce(SavedObjectsErrorHelpers.createGenericNotFoundError('test'));

      packagePolicyService.findAllForAgentPolicy.mockResolvedValueOnce([]);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      await expect(
        new AgentlessPoliciesServiceImpl(
          packagePolicyService,
          soClient,
          esClient,
          logger
        ).deleteAgentlessPolicy(packagePolicyId)
      ).rejects.toThrow('No agentless package policies found');

      expect(deleteAgentlessAgentSpy).toHaveBeenCalledWith(agentPolicyId);
      expect(packagePolicyService.delete).not.toHaveBeenCalled();

      deleteAgentlessAgentSpy.mockRestore();
    });

    it('should throw PackagePolicyRequestError and still call deleteAgentlessAgent when delete has per-item failures', async () => {
      const packagePolicyId = 'orphaned-package-policy-id';
      const agentPolicyId = 'orphaned-agent-policy-id';

      const deleteAgentlessAgentSpy = jest
        .spyOn(agentlessAgentService, 'deleteAgentlessAgent')
        .mockResolvedValueOnce(undefined as any);

      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ id: packagePolicyId, policy_ids: [agentPolicyId] })
      );
      jest
        .mocked(agentPolicyService.get)
        .mockRejectedValueOnce(SavedObjectsErrorHelpers.createGenericNotFoundError('test'));

      packagePolicyService.findAllForAgentPolicy.mockResolvedValueOnce([
        { id: 'agentless-pp-1', supports_agentless: true },
        { id: 'agentless-pp-2', supports_agentless: true },
      ] as any);

      packagePolicyService.delete.mockResolvedValueOnce([
        { id: 'agentless-pp-1', success: true },
        { id: 'agentless-pp-2', success: false, body: { message: 'ES unavailable' } },
      ] as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      await expect(
        new AgentlessPoliciesServiceImpl(
          packagePolicyService,
          soClient,
          esClient,
          logger
        ).deleteAgentlessPolicy(packagePolicyId)
      ).rejects.toThrow('Failed to delete some package policies');

      // deployment teardown must still run before the error is thrown
      expect(deleteAgentlessAgentSpy).toHaveBeenCalledWith(agentPolicyId);

      deleteAgentlessAgentSpy.mockRestore();
    });

    it('should use agentPolicyId (not policyId) for orphan cleanup in a legacy policy', async () => {
      const legacyPackagePolicyId = 'f5ff1997-package-policy-id';
      const legacyAgentPolicyId = '0be3a541-agent-policy-id';

      const deleteAgentlessAgentSpy = jest
        .spyOn(agentlessAgentService, 'deleteAgentlessAgent')
        .mockResolvedValueOnce(undefined as any);

      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({
          id: legacyPackagePolicyId,
          policy_ids: [legacyAgentPolicyId],
        })
      );
      jest
        .mocked(agentPolicyService.get)
        .mockRejectedValueOnce(SavedObjectsErrorHelpers.createGenericNotFoundError('test'));

      packagePolicyService.findAllForAgentPolicy.mockResolvedValueOnce([
        { id: 'legacy-agentless-pp', supports_agentless: true },
      ] as any);

      packagePolicyService.delete.mockResolvedValueOnce([
        { id: 'legacy-agentless-pp', success: true },
      ] as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      await new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      ).deleteAgentlessPolicy(legacyPackagePolicyId);

      // Must use the agent policy ID from policy_ids[0], not the package policy ID passed by the
      // caller — otherwise findAllForAgentPolicy finds nothing and the agentless deployment survives.
      expect(packagePolicyService.findAllForAgentPolicy).toHaveBeenCalledWith(
        soClient,
        legacyAgentPolicyId
      );
      expect(deleteAgentlessAgentSpy).toHaveBeenCalledWith(legacyAgentPolicyId);

      deleteAgentlessAgentSpy.mockRestore();
    });

    it('should rethrow non-404 errors from agentPolicyService.get', async () => {
      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ id: 'some-policy-id' })
      );
      jest.mocked(agentPolicyService.get).mockRejectedValueOnce({
        output: { statusCode: 500 },
        message: 'Internal server error',
      });

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await expect(() =>
        agentlessPoliciesService.deleteAgentlessPolicy('some-policy-id')
      ).rejects.toEqual(expect.objectContaining({ output: { statusCode: 500 } }));

      expect(jest.mocked(agentPolicyService.delete)).not.toHaveBeenCalled();
    });
  });

  describe('getAgentlessPolicy', () => {
    let packagePolicyService: ReturnType<typeof createPackagePolicyServiceMock>;

    const createService = () =>
      new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        savedObjectsClientMock.create(),
        elasticsearchServiceMock.createClusterClient().asInternalUser,
        loggingSystemMock.createLogger()
      );

    beforeEach(() => {
      jest.resetAllMocks();
      packagePolicyService = createPackagePolicyServiceMock();
    });

    it('should return the mapped agentless policy when the package policy supports agentless', async () => {
      packagePolicyService.get.mockResolvedValueOnce(buildAgentlessPackagePolicy());

      const result = await createService().getAgentlessPolicy('agentless-policy-id');

      expect(packagePolicyService.get).toHaveBeenCalledWith(
        expect.anything(),
        'agentless-policy-id'
      );
      expect(result).toEqual(
        expect.objectContaining({
          id: 'agentless-policy-id',
          name: 'Test Agentless Policy',
          namespace: 'default',
          package: { name: 'test_agentless', title: 'Test Agentless', version: '1.0.0' },
        })
      );
      // Internal Fleet fields must not leak through the agentless contract
      expect(result).not.toHaveProperty('policy_ids');
      expect(result).not.toHaveProperty('revision');
      expect(result).not.toHaveProperty('supports_agentless');
    });

    it('should return the cloud onboarding instance that manages the policy, if any', async () => {
      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ onboarding_deployment_id: 'deploy-1' })
      );
      expect(await createService().getAgentlessPolicy('agentless-policy-id')).toHaveProperty(
        'onboarding_deployment_id',
        'deploy-1'
      );

      // A policy the instance no longer manages has a cleared (null) value, which is left out.
      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ onboarding_deployment_id: null })
      );
      expect(await createService().getAgentlessPolicy('agentless-policy-id')).not.toHaveProperty(
        'onboarding_deployment_id'
      );
    });

    it('should return the stored enabled state of inputs on the agentless blocklist', async () => {
      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ inputs: [buildAwsS3Input()] })
      );

      const result = await createService().getAgentlessPolicy('agentless-policy-id');

      expect(result?.inputs).toEqual(expectedAwsS3Inputs);
    });

    it('should return null when the package policy is not agentless', async () => {
      packagePolicyService.get.mockResolvedValueOnce(
        buildAgentlessPackagePolicy({ supports_agentless: false })
      );

      const result = await createService().getAgentlessPolicy('regular-policy-id');

      expect(result).toBeNull();
    });

    it('should return null when packagePolicyService.get resolves null', async () => {
      packagePolicyService.get.mockResolvedValueOnce(null);

      const result = await createService().getAgentlessPolicy('missing-policy-id');

      expect(result).toBeNull();
    });

    it('should return null when packagePolicyService.get throws a not found error', async () => {
      packagePolicyService.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('test')
      );

      const result = await createService().getAgentlessPolicy('missing-policy-id');

      expect(result).toBeNull();
    });

    it('should rethrow non not-found errors from packagePolicyService.get', async () => {
      packagePolicyService.get.mockRejectedValueOnce(new Error('boom'));

      await expect(() => createService().getAgentlessPolicy('some-policy-id')).rejects.toThrow(
        'boom'
      );
    });
  });

  describe('listAgentlessPolicies', () => {
    let packagePolicyService: ReturnType<typeof createPackagePolicyServiceMock>;

    const createService = () =>
      new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        savedObjectsClientMock.create(),
        elasticsearchServiceMock.createClusterClient().asInternalUser,
        loggingSystemMock.createLogger()
      );

    beforeEach(() => {
      jest.resetAllMocks();
      packagePolicyService = createPackagePolicyServiceMock();
      packagePolicyService.list.mockResolvedValue({
        items: [buildAgentlessPackagePolicy()],
        total: 1,
        page: 1,
        perPage: 20,
      });
    });

    it('should scope the query to agentless policies and map the results', async () => {
      const result = await createService().listAgentlessPolicies();

      expect(packagePolicyService.list).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          kuery: 'fleet-package-policies.supports_agentless:true',
        })
      );
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toEqual(
        expect.objectContaining({ id: 'agentless-policy-id', name: 'Test Agentless Policy' })
      );
      expect(result.items[0]).not.toHaveProperty('supports_agentless');
      expect(result).toEqual(expect.objectContaining({ total: 1, page: 1, perPage: 20 }));
    });

    it('should return the stored enabled state of inputs on the agentless blocklist', async () => {
      packagePolicyService.list.mockResolvedValueOnce({
        items: [buildAgentlessPackagePolicy({ inputs: [buildAwsS3Input()] })],
        total: 1,
        page: 1,
        perPage: 20,
      });

      const result = await createService().listAgentlessPolicies();

      expect(result.items[0].inputs).toEqual(expectedAwsS3Inputs);
    });

    it('should apply the default paging and sorting contract', async () => {
      await createService().listAgentlessPolicies();

      expect(packagePolicyService.list).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          page: 1,
          perPage: 20,
          sortField: 'updated_at',
          sortOrder: 'desc',
        })
      );
    });

    it('should forward caller paging, sorting and combine the kuery', async () => {
      await createService().listAgentlessPolicies({
        page: 2,
        perPage: 5,
        sortField: 'name',
        sortOrder: 'asc',
        kuery: 'name:foo',
      });

      expect(packagePolicyService.list).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          page: 2,
          perPage: 5,
          sortField: 'name',
          sortOrder: 'asc',
          kuery:
            '(fleet-package-policies.supports_agentless:true) AND (fleet-package-policies.name: foo)',
        })
      );
    });
  });

  describe('bulkUpgradeAgentlessPolicies', () => {
    let packagePolicyService: ReturnType<typeof createPackagePolicyServiceMock>;

    const createService = () =>
      new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        savedObjectsClientMock.create(),
        elasticsearchServiceMock.createClusterClient().asInternalUser,
        loggingSystemMock.createLogger()
      );

    beforeEach(() => {
      jest.resetAllMocks();
      packagePolicyService = createPackagePolicyServiceMock();
      jest.mocked(getPackagePoliciesUpgradeBreakingChanges).mockResolvedValue([]);
    });

    describe('breaking changes', () => {
      const breakingChanges = [
        {
          version: '2.0.0',
          changes: [
            {
              description: 'Removed the foo input.',
              link: 'https://github.com/elastic/integrations/pull/1',
              type: 'breaking-change' as any,
            },
          ],
        },
      ];

      beforeEach(() => {
        jest.mocked(getInstallation).mockResolvedValue({ version: '2.0.0' } as any);
        packagePolicyService.getByIDs.mockResolvedValue([
          buildAgentlessPackagePolicy({ id: 'a' }),
          buildAgentlessPackagePolicy({ id: 'b' }),
        ]);
        packagePolicyService.bulkUpgrade.mockResolvedValue([{ id: 'b', name: 'B', success: true }]);
      });

      it('should report policies with unacknowledged breaking changes as per-policy failures and upgrade the others', async () => {
        jest.mocked(getPackagePoliciesUpgradeBreakingChanges).mockResolvedValue([
          {
            packagePolicy: buildAgentlessPackagePolicy({ id: 'a', name: 'A' }),
            toVersion: '2.0.0',
            breakingChanges,
          },
        ]);

        const result = await createService().bulkUpgradeAgentlessPolicies(['a', 'b']);

        expect(packagePolicyService.bulkUpgrade).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          ['b'],
          expect.objectContaining({})
        );
        expect(result).toEqual([
          {
            id: 'a',
            name: 'A',
            success: false,
            statusCode: 400,
            body: {
              message: expect.stringContaining(
                'Package policy a: Upgrading test_agentless from 1.0.0 to 2.0.0 includes breaking changes'
              ),
            },
          },
          { id: 'b', name: 'B', success: true },
        ]);
      });

      it('should not check breaking changes when acknowledged', async () => {
        packagePolicyService.bulkUpgrade.mockResolvedValue([
          { id: 'a', name: 'A', success: true },
          { id: 'b', name: 'B', success: true },
        ]);

        await createService().bulkUpgradeAgentlessPolicies(['a', 'b'], undefined, {
          acknowledgeBreakingChanges: true,
        });

        expect(getPackagePoliciesUpgradeBreakingChanges).not.toHaveBeenCalled();
        expect(packagePolicyService.bulkUpgrade).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          ['a', 'b'],
          expect.objectContaining({})
        );
      });
    });

    it('should upgrade each agentless policy and let the engine schedule the deploy', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([
        buildAgentlessPackagePolicy({ id: 'a' }),
        buildAgentlessPackagePolicy({ id: 'b' }),
      ]);
      packagePolicyService.bulkUpgrade.mockResolvedValue([
        { id: 'a', name: 'A', success: true },
        { id: 'b', name: 'B', success: true },
      ]);

      const result = await createService().bulkUpgradeAgentlessPolicies(['a', 'b']);

      // Only the (guarded) agentless ids are forwarded to the package-policy engine.
      expect(packagePolicyService.bulkUpgrade).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        ['a', 'b'],
        expect.objectContaining({})
      );
      // The deploy is scheduled asynchronously by the engine (mirrors package-policy),
      // so this path does not deploy synchronously itself.
      expect(jest.mocked(agentPolicyService.deployPolicy)).not.toHaveBeenCalled();
      expect(result).toEqual([
        { id: 'a', name: 'A', success: true },
        { id: 'b', name: 'B', success: true },
      ]);
    });

    it('should collect missing and non-agentless ids as per-policy 404 failures without failing the batch', async () => {
      // 'a' is agentless, 'b' is a regular package policy, 'c' is missing.
      packagePolicyService.getByIDs.mockResolvedValue([
        buildAgentlessPackagePolicy({ id: 'a' }),
        buildAgentlessPackagePolicy({ id: 'b', supports_agentless: false }),
      ]);
      packagePolicyService.bulkUpgrade.mockResolvedValue([{ id: 'a', name: 'A', success: true }]);

      const result = await createService().bulkUpgradeAgentlessPolicies(['a', 'b', 'c']);

      expect(packagePolicyService.bulkUpgrade).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        ['a'],
        expect.objectContaining({})
      );
      // Results are returned in the requested id order, not grouped by guard failures.
      expect(result).toEqual([
        { id: 'a', name: 'A', success: true },
        {
          id: 'b',
          success: false,
          statusCode: 404,
          body: { message: 'Agentless policy b not found' },
        },
        {
          id: 'c',
          success: false,
          statusCode: 404,
          body: { message: 'Agentless policy c not found' },
        },
      ]);
    });

    it('should return results in the requested id order when guard failures are interleaved', async () => {
      // 'missing' fails the guard; 'a' and 'b' are agentless and upgrade successfully.
      packagePolicyService.getByIDs.mockResolvedValue([
        buildAgentlessPackagePolicy({ id: 'a' }),
        buildAgentlessPackagePolicy({ id: 'b' }),
      ]);
      packagePolicyService.bulkUpgrade.mockResolvedValue([
        { id: 'a', name: 'A', success: true },
        { id: 'b', name: 'B', success: true },
      ]);

      const result = await createService().bulkUpgradeAgentlessPolicies(['a', 'missing', 'b']);

      expect(result.map((item) => item.id)).toEqual(['a', 'missing', 'b']);
    });

    it('should pass through a bulkUpgrade per-policy failure without rolling back the saved object', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([buildAgentlessPackagePolicy({ id: 'a' })]);
      packagePolicyService.bulkUpgrade.mockResolvedValue([
        { id: 'a', name: 'A', success: false, statusCode: 400, body: { message: 'ineligible' } },
      ]);

      const result = await createService().bulkUpgradeAgentlessPolicies(['a']);

      // The engine owns the deploy; no synchronous deploy or SO rollback happens here
      // (matches package-policy bulk upgrade).
      expect(jest.mocked(agentPolicyService.deployPolicy)).not.toHaveBeenCalled();
      expect(packagePolicyService.update).not.toHaveBeenCalled();
      expect(result).toEqual([
        { id: 'a', name: 'A', success: false, statusCode: 400, body: { message: 'ineligible' } },
      ]);
    });

    it('should not call bulkUpgrade when every id fails the agentless guard', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([]);

      const result = await createService().bulkUpgradeAgentlessPolicies(['x']);

      expect(packagePolicyService.bulkUpgrade).not.toHaveBeenCalled();
      expect(result).toEqual([
        {
          id: 'x',
          success: false,
          statusCode: 404,
          body: { message: 'Agentless policy x not found' },
        },
      ]);
    });

    it('should short-circuit an already-latest policy to a no-op success without calling bulkUpgrade', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([
        buildAgentlessPackagePolicy({
          id: 'a',
          name: 'A',
          package: { name: 'pkg', version: '1.0.0' },
        }),
      ]);
      // Installed version matches the policy version, so there is nothing to upgrade.
      jest.mocked(getInstallation).mockResolvedValue({ version: '1.0.0' } as any);

      const result = await createService().bulkUpgradeAgentlessPolicies(['a']);

      expect(packagePolicyService.bulkUpgrade).not.toHaveBeenCalled();
      // Idempotent-success without the redeploy churn.
      expect(result).toEqual([{ id: 'a', name: 'A', success: true }]);
    });

    it('should forward only non-latest ids to the engine and keep no-ops in request order', async () => {
      // 'a' is already latest (no-op), 'b' needs an upgrade, 'c' is missing (guard 404).
      packagePolicyService.getByIDs.mockResolvedValue([
        buildAgentlessPackagePolicy({
          id: 'a',
          name: 'A',
          package: { name: 'pkg', version: '1.0.0' },
        }),
        buildAgentlessPackagePolicy({
          id: 'b',
          name: 'B',
          package: { name: 'pkg', version: '0.9.0' },
        }),
      ]);
      jest.mocked(getInstallation).mockResolvedValue({ version: '1.0.0' } as any);
      packagePolicyService.bulkUpgrade.mockResolvedValue([{ id: 'b', name: 'B', success: true }]);

      const result = await createService().bulkUpgradeAgentlessPolicies(['a', 'b', 'c']);

      // Only the non-latest id reaches the shared engine.
      expect(packagePolicyService.bulkUpgrade).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        ['b'],
        expect.objectContaining({})
      );
      expect(result).toEqual([
        { id: 'a', name: 'A', success: true },
        { id: 'b', name: 'B', success: true },
        {
          id: 'c',
          success: false,
          statusCode: 404,
          body: { message: 'Agentless policy c not found' },
        },
      ]);
    });

    it('should forward to the engine when the package is not installed (no resolved version)', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([
        buildAgentlessPackagePolicy({
          id: 'a',
          name: 'A',
          package: { name: 'pkg', version: '1.0.0' },
        }),
      ]);
      // No installation resolved -> let the engine surface its "package not installed" error.
      jest.mocked(getInstallation).mockResolvedValue(undefined as any);
      packagePolicyService.bulkUpgrade.mockResolvedValue([{ id: 'a', name: 'A', success: true }]);

      await createService().bulkUpgradeAgentlessPolicies(['a']);

      expect(packagePolicyService.bulkUpgrade).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        ['a'],
        expect.objectContaining({})
      );
    });

    it('should forward a policy ahead of the installed version to the engine (not a no-op)', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([
        buildAgentlessPackagePolicy({
          id: 'a',
          name: 'A',
          package: { name: 'pkg', version: '2.0.0' },
        }),
      ]);
      // Installed is older than the policy -> engine returns its ineligible-for-upgrade error.
      jest.mocked(getInstallation).mockResolvedValue({ version: '1.0.0' } as any);
      packagePolicyService.bulkUpgrade.mockResolvedValue([
        { id: 'a', name: 'A', success: false, statusCode: 400, body: { message: 'ineligible' } },
      ]);

      const result = await createService().bulkUpgradeAgentlessPolicies(['a']);

      expect(packagePolicyService.bulkUpgrade).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        ['a'],
        expect.objectContaining({})
      );
      expect(result).toEqual([
        { id: 'a', name: 'A', success: false, statusCode: 400, body: { message: 'ineligible' } },
      ]);
    });
  });

  describe('getAgentlessPolicyUpgradeDryRunDiff', () => {
    let packagePolicyService: ReturnType<typeof createPackagePolicyServiceMock>;

    const createService = () =>
      new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        savedObjectsClientMock.create(),
        elasticsearchServiceMock.createClusterClient().asInternalUser,
        loggingSystemMock.createLogger()
      );

    beforeEach(() => {
      jest.resetAllMocks();
      packagePolicyService = createPackagePolicyServiceMock();
    });

    it('should project the diff into a clean, PUT-consumable agentless policy', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([buildAgentlessPackagePolicy({ id: 'a' })]);
      packagePolicyService.getUpgradeDryRunDiff.mockResolvedValue({
        name: 'Test Agentless Policy',
        hasErrors: false,
        diff: [
          buildAgentlessPackagePolicy({ id: 'a' }),
          {
            name: 'Test Agentless Policy',
            namespace: 'default',
            package: { name: 'test_agentless', title: 'Test Agentless', version: '2.0.0' },
            inputs: [],
            vars: {},
          },
        ],
      } as any);

      const result = await createService().getAgentlessPolicyUpgradeDryRunDiff(['a']);

      expect(result).toHaveLength(1);
      expect(result[0]).toEqual(
        expect.objectContaining({
          id: 'a',
          name: 'Test Agentless Policy',
          hasErrors: false,
          currentVersion: '1.0.0',
          proposedVersion: '2.0.0',
          proposedPolicy: expect.objectContaining({
            id: 'a',
            package: expect.objectContaining({ version: '2.0.0' }),
          }),
        })
      );
      // The proposed policy must be the clean agentless shape, never Fleet internals.
      expect(result[0].proposedPolicy).not.toHaveProperty('supports_agentless');
      expect(result[0].proposedPolicy).not.toHaveProperty('policy_ids');
      expect(result[0].proposedPolicy).not.toHaveProperty('revision');
    });

    it('should keep inputs on the agentless blocklist enabled in the proposed policy', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([buildAgentlessPackagePolicy({ id: 'a' })]);
      packagePolicyService.getUpgradeDryRunDiff.mockResolvedValue({
        name: 'Test Agentless Policy',
        hasErrors: false,
        diff: [
          buildAgentlessPackagePolicy({ id: 'a', inputs: [buildAwsS3Input()] }),
          {
            name: 'Test Agentless Policy',
            namespace: 'default',
            package: { name: 'test_agentless', title: 'Test Agentless', version: '2.0.0' },
            inputs: [buildAwsS3Input()],
            vars: {},
          },
        ],
      } as any);

      const result = await createService().getAgentlessPolicyUpgradeDryRunDiff(['a']);

      expect(result[0].proposedPolicy?.inputs).toEqual(expectedAwsS3Inputs);
    });

    it('should surface migration errors and mark the item as having errors', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([buildAgentlessPackagePolicy({ id: 'a' })]);
      packagePolicyService.getUpgradeDryRunDiff.mockResolvedValue({
        name: 'Test Agentless Policy',
        hasErrors: true,
        diff: [
          buildAgentlessPackagePolicy({ id: 'a' }),
          {
            name: 'Test Agentless Policy',
            namespace: 'default',
            package: { name: 'test_agentless', title: 'Test Agentless', version: '2.0.0' },
            inputs: [],
            vars: {},
            errors: [{ key: 'some.input', message: 'bad var' }],
          },
        ],
      } as any);

      const result = await createService().getAgentlessPolicyUpgradeDryRunDiff(['a']);

      expect(result[0].hasErrors).toBe(true);
      // Only the human-readable message is exposed (the internal input key is dropped).
      expect(result[0].errors).toEqual([{ message: 'bad var' }]);
      // Contract: `proposedPolicy` is withheld on any migration error (apply path is
      // "edited payloads only" — the incomplete/unsafe config must not be applied as-is).
      expect(result[0].proposedPolicy).toBeUndefined();
    });

    it('should surface a non-throwing fatal dry-run item statusCode and message', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([buildAgentlessPackagePolicy({ id: 'a' })]);
      // getUpgradeDryRunDiff reports a per-policy fatal error without throwing and without a
      // `diff` pair (e.g. package not installed / ineligible upgrade).
      packagePolicyService.getUpgradeDryRunDiff.mockResolvedValue({
        hasErrors: true,
        statusCode: 400,
        body: { message: 'Package test_agentless is not installed' },
      } as any);

      const result = await createService().getAgentlessPolicyUpgradeDryRunDiff(['a']);

      expect(result).toEqual([
        {
          id: 'a',
          name: undefined,
          hasErrors: true,
          statusCode: 400,
          body: { message: 'Package test_agentless is not installed' },
        },
      ]);
    });

    it('should surface guard failures as dry-run items without calling getUpgradeDryRunDiff', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([]);

      const result = await createService().getAgentlessPolicyUpgradeDryRunDiff(['x']);

      expect(packagePolicyService.getUpgradeDryRunDiff).not.toHaveBeenCalled();
      expect(result).toEqual([
        {
          id: 'x',
          hasErrors: true,
          statusCode: 404,
          body: { message: 'Agentless policy x not found' },
        },
      ]);
    });

    it('should demote a dry-run error to a per-policy failure', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([buildAgentlessPackagePolicy({ id: 'a' })]);
      packagePolicyService.getUpgradeDryRunDiff.mockRejectedValueOnce(new Error('boom'));

      const result = await createService().getAgentlessPolicyUpgradeDryRunDiff(['a']);

      expect(result).toEqual([
        { id: 'a', hasErrors: true, statusCode: 500, body: { message: 'boom' } },
      ]);
    });

    it('should forward an explicit pkgVersion to getUpgradeDryRunDiff as the target version', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([buildAgentlessPackagePolicy({ id: 'a' })]);
      packagePolicyService.getUpgradeDryRunDiff.mockResolvedValue({
        name: 'Test Agentless Policy',
        hasErrors: false,
        diff: [
          buildAgentlessPackagePolicy({ id: 'a' }),
          {
            name: 'Test Agentless Policy',
            namespace: 'default',
            package: { name: 'test_agentless', title: 'Test Agentless', version: '2.0.0' },
            inputs: [],
            vars: {},
          },
        ],
      } as any);

      await createService().getAgentlessPolicyUpgradeDryRunDiff(['a'], '2.0.0');

      // The target version is passed as the 4th argument (the 3rd, `packagePolicy`, stays
      // undefined so the engine loads the policy itself).
      expect(packagePolicyService.getUpgradeDryRunDiff).toHaveBeenCalledWith(
        expect.anything(),
        'a',
        undefined,
        '2.0.0'
      );
    });

    it('should default to the installed version (undefined pkgVersion) when none is provided', async () => {
      packagePolicyService.getByIDs.mockResolvedValue([buildAgentlessPackagePolicy({ id: 'a' })]);
      packagePolicyService.getUpgradeDryRunDiff.mockResolvedValue({
        name: 'Test Agentless Policy',
        hasErrors: false,
        diff: [
          buildAgentlessPackagePolicy({ id: 'a' }),
          {
            name: 'Test Agentless Policy',
            namespace: 'default',
            package: { name: 'test_agentless', title: 'Test Agentless', version: '2.0.0' },
            inputs: [],
            vars: {},
          },
        ],
      } as any);

      await createService().getAgentlessPolicyUpgradeDryRunDiff(['a']);

      expect(packagePolicyService.getUpgradeDryRunDiff).toHaveBeenCalledWith(
        expect.anything(),
        'a',
        undefined,
        undefined
      );
    });
  });

  describe('createAgentlessPolicy with cloud connectors', () => {
    let packagePolicyService: ReturnType<typeof createPackagePolicyServiceMock>;

    const createMockPackageInfo = (
      inputType: string,
      vars: Array<{ name: string; type: string; default?: any }>
    ) =>
      ({
        name: 'cloud_security_posture',
        title: 'Cloud Security Posture',
        version: '3.1.1',
        description: 'Cloud Security Posture Management',
        type: 'integration',
        categories: [],
        conditions: { kibana: { version: '' } },
        format_version: '',
        download: '',
        path: '',
        release: 'ga',
        owner: { github: '' },
        assets: {} as any,
        status: 'not_installed',
        latestVersion: '3.1.1',
        keepPoliciesUpToDate: false,
        data_streams: [
          {
            dataset: 'cloud_security_posture.findings',
            type: 'logs',
            title: 'Cloud Security Posture Findings',
            release: 'ga',
            package: 'cloud_security_posture',
            path: 'findings',
            streams: [
              {
                input: inputType,
                enabled: true,
                template_path: 'findings.yml.hbs',
                title: 'Cloud Security Posture Findings',
                vars,
              },
            ],
          },
        ],
        policy_templates: [
          {
            name: 'cspm',
            deployment_modes: {
              agentless: {
                enabled: true,
                resources: {},
              },
            },
            inputs: [
              {
                type: inputType,
                title: inputType.includes('aws') ? 'CIS AWS' : 'CIS Azure',
              },
            ],
          },
        ],
      }) as any;

    beforeEach(() => {
      const cloudSetup = cloudMock.createSetup();
      cloudSetup.isCloudEnabled = true;

      appContextService.start({
        ...createAppContextStartContractMock({
          agentless: { enabled: true },
        }),
        cloud: cloudSetup,
      });

      jest.clearAllMocks();

      // Reset getPackageInfo mock to allow mockResolvedValueOnce to work
      jest.mocked(getPackageInfo).mockReset();

      // Set up cloud connector service mocks - use mockReset to ensure clean state
      const createSpy = jest.spyOn(cloudConnectorService, 'create');
      createSpy.mockReset();

      const deleteSpy = jest.spyOn(cloudConnectorService, 'delete');
      deleteSpy.mockReset();
      deleteSpy.mockResolvedValue(undefined as any);

      const getByIdSpy = jest.spyOn(cloudConnectorService, 'getById');
      getByIdSpy.mockReset();

      const updateSpy = jest.spyOn(cloudConnectorService, 'update');
      updateSpy.mockReset();

      packagePolicyService = createPackagePolicyServiceMock();
      packagePolicyService.create.mockImplementation(async (_, __, policy, opts) => {
        return {
          id: opts?.id || 'new-agentless-package-policy-id',
          name: policy.name,
          package: policy.package,
          inputs: (policy.inputs || []).map((input) => ({
            ...input,
            streams: input.streams.map((stream) => ({
              ...stream,
              id: stream.id || 'stream-id',
            })),
          })),
          namespace: policy.namespace,
          revision: 1,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          created_by: 'system',
          updated_by: 'system',
          enabled: true,
          policy_ids: policy.policy_ids || [],
          cloud_connector_id: (policy as any).cloud_connector_id,
        };
      });

      jest.mocked(agentPolicyService.delete).mockImplementation(async () => ({}) as any);
    });

    it('should create agentless policy with AWS cloud connector', async () => {
      jest.mocked(agentPolicyService.create).mockImplementationOnce(async (_, __, policy, opts) => {
        return {
          id: opts?.id || 'new-agentless-policy-id',
          status: 'active',
          name: policy.name,
          namespace: policy.namespace,
          is_managed: policy.is_managed || false,
          revision: 1,
          created_at: new Date().toISOString(),
          is_protected: false,
          updated_at: new Date().toISOString(),
          updated_by: 'system',
          agentless: {
            cloud_connectors: {
              enabled: true,
              target_csp: 'aws',
            },
          },
        };
      });

      jest.mocked(getPackageInfo).mockResolvedValueOnce(
        createMockPackageInfo('cloudbeat/cis_aws', [
          { name: 'role_arn', type: 'text', default: '' },
          { name: 'external_id', type: 'text', default: '' },
        ])
      );

      const createSpy = jest.spyOn(cloudConnectorService, 'create');
      createSpy.mockResolvedValueOnce({
        id: 'aws-cloud-connector-123',
        name: 'aws-cloud-connector: cspm-aws-policy',
        cloudProvider: 'aws',
        vars: {
          role_arn: { type: 'text', value: 'arn:aws:iam::123456789012:role/TestRole' },
          external_id: { id: 'ABCDEFGHIJKLMNOPQRST', isSecretRef: true },
        },
        packagePolicyCount: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      const result = await agentlessPoliciesService.createAgentlessPolicy({
        name: 'cspm-aws-policy',
        namespace: 'default',
        package: {
          name: 'cloud_security_posture',
          version: '3.1.1',
        },
        cloud_connector: {
          enabled: true,
        },
        inputs: {
          'cspm-cloudbeat/cis_aws': {
            enabled: true,
            streams: {
              'cloud_security_posture.findings': {
                enabled: true,
                vars: {
                  role_arn: 'arn:aws:iam::123456789012:role/TestRole',
                  external_id: {
                    id: 'ABCDEFGHIJKLMNOPQRST',
                    isSecretRef: true,
                  },
                },
              },
            },
          },
        },
      });

      expect(result).toBeDefined();
      expect(result.cloud_connector).toEqual({
        enabled: true,
        cloud_connector_id: 'aws-cloud-connector-123',
      });
      expect(createSpy).toHaveBeenCalledWith(
        soClient,
        expect.objectContaining({
          cloudProvider: 'aws',
          name: 'arn:aws:iam::123456789012:role/TestRole',
          vars: expect.objectContaining({
            role_arn: expect.objectContaining({ value: 'arn:aws:iam::123456789012:role/TestRole' }),
          }),
        })
      );
    });

    it('should create agentless policy with Azure cloud connector', async () => {
      jest.mocked(agentPolicyService.create).mockImplementationOnce(async (_, __, policy, opts) => {
        return {
          id: opts?.id || 'new-agentless-policy-id',
          status: 'active',
          name: policy.name,
          namespace: policy.namespace,
          is_managed: policy.is_managed || false,
          revision: 1,
          created_at: new Date().toISOString(),
          is_protected: false,
          updated_at: new Date().toISOString(),
          updated_by: 'system',
          agentless: {
            cloud_connectors: {
              enabled: true,
              target_csp: 'azure',
            },
          },
        };
      });

      jest.mocked(getPackageInfo).mockResolvedValueOnce(
        createMockPackageInfo('cloudbeat/cis_azure', [
          { name: 'tenant_id', type: 'text', default: '' },
          { name: 'client_id', type: 'text', default: '' },
          { name: 'azure_credentials_cloud_connector_id', type: 'text', default: '' },
        ])
      );

      const createSpy = jest.spyOn(cloudConnectorService, 'create');
      createSpy.mockResolvedValueOnce({
        id: 'azure-cloud-connector-123',
        name: 'azure-cloud-connector: cspm-azure-policy',
        cloudProvider: 'azure',
        vars: {
          tenant_id: { id: 'tenant-secret-id', isSecretRef: true },
          client_id: { id: 'client-secret-id', isSecretRef: true },
          azure_credentials_cloud_connector_id: { value: 'azure-creds-connector', type: 'text' },
        },
        packagePolicyCount: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      const result = await agentlessPoliciesService.createAgentlessPolicy({
        name: 'cspm-azure-policy',
        namespace: 'default',
        package: {
          name: 'cloud_security_posture',
          version: '3.1.1',
        },
        cloud_connector: {
          enabled: true,
        },
        inputs: {
          'cspm-cloudbeat/cis_azure': {
            enabled: true,
            streams: {
              'cloud_security_posture.findings': {
                enabled: true,
                vars: {
                  tenant_id: {
                    id: 'tenant-secret-id',
                    isSecretRef: true,
                  },
                  client_id: {
                    id: 'client-secret-id',
                    isSecretRef: true,
                  },
                  azure_credentials_cloud_connector_id: 'azure-creds-connector',
                },
              },
            },
          },
        },
      });

      expect(result).toBeDefined();
      expect(result.cloud_connector).toEqual({
        enabled: true,
        cloud_connector_id: 'azure-cloud-connector-123',
      });
      expect(createSpy).toHaveBeenCalledWith(
        soClient,
        expect.objectContaining({
          cloudProvider: 'azure',
          name: 'azure-creds-connector',
          vars: expect.objectContaining({
            tenant_id: expect.any(Object),
            client_id: expect.any(Object),
            azure_credentials_cloud_connector_id: expect.objectContaining({
              value: 'azure-creds-connector',
            }),
          }),
        })
      );
    });

    it('should rollback cloud connector if package policy creation fails', async () => {
      jest.mocked(agentPolicyService.create).mockImplementationOnce(async (_, __, policy, opts) => {
        return {
          id: opts?.id || 'new-agentless-policy-id',
          status: 'active',
          name: policy.name,
          namespace: policy.namespace,
          is_managed: policy.is_managed || false,
          revision: 1,
          created_at: new Date().toISOString(),
          is_protected: false,
          updated_at: new Date().toISOString(),
          updated_by: 'system',
          agentless: {
            cloud_connectors: {
              enabled: true,
              target_csp: 'aws',
            },
          },
        };
      });

      jest.mocked(getPackageInfo).mockResolvedValueOnce(
        createMockPackageInfo('cloudbeat/cis_aws', [
          { name: 'role_arn', type: 'text', default: '' },
          { name: 'external_id', type: 'text', default: '' },
        ])
      );

      const createSpy = jest.spyOn(cloudConnectorService, 'create');
      createSpy.mockResolvedValueOnce({
        id: 'aws-cloud-connector-123',
        name: 'aws-cloud-connector: cspm-aws-policy',
        cloudProvider: 'aws',
        vars: {
          role_arn: { type: 'text', value: 'arn:aws:iam::123456789012:role/TestRole' },
          external_id: { id: 'ABCDEFGHIJKLMNOPQRST', isSecretRef: true },
        },
        packagePolicyCount: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any);

      const deleteSpy = jest.spyOn(cloudConnectorService, 'delete');
      deleteSpy.mockResolvedValueOnce({ id: 'aws-cloud-connector-123' } as any);

      packagePolicyService.create.mockImplementationOnce(async () => {
        throw new Error('Error creating package policy');
      });

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      await expect(() =>
        agentlessPoliciesService.createAgentlessPolicy({
          id: 'test-agentless-policy-id',
          name: 'cspm-aws-policy',
          namespace: 'default',
          package: {
            name: 'cloud_security_posture',
            version: '3.1.1',
          },
          cloud_connector: {
            enabled: true,
          },
          inputs: {
            'cspm-cloudbeat/cis_aws': {
              enabled: true,
              streams: {
                'cloud_security_posture.findings': {
                  enabled: true,
                  vars: {
                    role_arn: 'arn:aws:iam::123456789012:role/TestRole',
                    external_id: {
                      id: 'ABCDEFGHIJKLMNOPQRST',
                      isSecretRef: true,
                    },
                  },
                },
              },
            },
          },
        })
      ).rejects.toThrow('Error creating package policy');

      // Verify cloud connector was created
      expect(createSpy).toHaveBeenCalledTimes(1);

      // Verify rollback: cloud connector should be deleted
      expect(deleteSpy).toHaveBeenCalledWith(soClient, esClient, 'aws-cloud-connector-123', true);

      // Verify rollback: agent policy should be deleted
      expect(jest.mocked(agentPolicyService.delete)).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'test-agentless-policy-id',
        expect.objectContaining({
          force: true,
        })
      );
    });

    it('should create AWS cloud connector with custom name from API request', async () => {
      jest.mocked(agentPolicyService.create).mockImplementationOnce(async (_, __, policy, opts) => {
        return {
          id: opts?.id || 'new-agentless-policy-id',
          status: 'active',
          name: policy.name,
          namespace: policy.namespace,
          is_managed: policy.is_managed || false,
          revision: 1,
          created_at: new Date().toISOString(),
          is_protected: false,
          updated_at: new Date().toISOString(),
          updated_by: 'system',
          agentless: {
            cloud_connectors: {
              enabled: true,
              target_csp: 'aws',
            },
          },
        };
      });

      jest.mocked(getPackageInfo).mockResolvedValueOnce(
        createMockPackageInfo('cloudbeat/cis_aws', [
          { name: 'role_arn', type: 'text', default: '' },
          { name: 'external_id', type: 'text', default: '' },
        ])
      );

      const createSpy = jest.spyOn(cloudConnectorService, 'create');
      createSpy.mockResolvedValueOnce({
        id: 'aws-cloud-connector-123',
        name: 'my-custom-connector-name',
        cloudProvider: 'aws',
        vars: {
          role_arn: { type: 'text', value: 'arn:aws:iam::123456789012:role/TestRole' },
          external_id: { id: 'ABCDEFGHIJKLMNOPQRST', isSecretRef: true },
        },
        packagePolicyCount: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      const result = await agentlessPoliciesService.createAgentlessPolicy({
        name: 'cspm-aws-policy',
        namespace: 'default',
        package: {
          name: 'cloud_security_posture',
          version: '3.1.1',
        },
        cloud_connector: {
          enabled: true,
          name: 'my-custom-connector-name',
        },
        inputs: {
          'cspm-cloudbeat/cis_aws': {
            enabled: true,
            streams: {
              'cloud_security_posture.findings': {
                enabled: true,
                vars: {
                  role_arn: 'arn:aws:iam::123456789012:role/TestRole',
                  external_id: {
                    id: 'ABCDEFGHIJKLMNOPQRST',
                    isSecretRef: true,
                  },
                },
              },
            },
          },
        },
      });

      expect(result).toBeDefined();
      expect(result.cloud_connector).toEqual({
        enabled: true,
        cloud_connector_id: 'aws-cloud-connector-123',
      });
      // Verify that the custom name from API request is used
      expect(createSpy).toHaveBeenCalledWith(
        soClient,
        expect.objectContaining({
          cloudProvider: 'aws',
          name: 'my-custom-connector-name',
          vars: expect.objectContaining({
            role_arn: expect.objectContaining({ value: 'arn:aws:iam::123456789012:role/TestRole' }),
          }),
        })
      );
    });

    it('should fallback to auto-generated name when no custom name is provided', async () => {
      jest.mocked(agentPolicyService.create).mockImplementationOnce(async (_, __, policy, opts) => {
        return {
          id: opts?.id || 'new-agentless-policy-id',
          status: 'active',
          name: policy.name,
          namespace: policy.namespace,
          is_managed: policy.is_managed || false,
          revision: 1,
          created_at: new Date().toISOString(),
          is_protected: false,
          updated_at: new Date().toISOString(),
          updated_by: 'system',
          agentless: {
            cloud_connectors: {
              enabled: true,
              target_csp: 'aws',
            },
          },
        };
      });

      jest.mocked(getPackageInfo).mockResolvedValueOnce(
        createMockPackageInfo('cloudbeat/cis_aws', [
          { name: 'role_arn', type: 'text', default: '' },
          { name: 'external_id', type: 'text', default: '' },
        ])
      );

      const createSpy = jest.spyOn(cloudConnectorService, 'create');
      createSpy.mockResolvedValueOnce({
        id: 'aws-cloud-connector-123',
        name: 'arn:aws:iam::123456789012:role/TestRole',
        cloudProvider: 'aws',
        vars: {
          role_arn: { type: 'text', value: 'arn:aws:iam::123456789012:role/TestRole' },
          external_id: { id: 'ABCDEFGHIJKLMNOPQRST', isSecretRef: true },
        },
        packagePolicyCount: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any);

      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      const logger = loggingSystemMock.createLogger();

      const agentlessPoliciesService = new AgentlessPoliciesServiceImpl(
        packagePolicyService,
        soClient,
        esClient,
        logger
      );

      const result = await agentlessPoliciesService.createAgentlessPolicy({
        name: 'cspm-aws-policy',
        namespace: 'default',
        package: {
          name: 'cloud_security_posture',
          version: '3.1.1',
        },
        cloud_connector: {
          enabled: true,
          // No custom name provided - should use role_arn as fallback
        },
        inputs: {
          'cspm-cloudbeat/cis_aws': {
            enabled: true,
            streams: {
              'cloud_security_posture.findings': {
                enabled: true,
                vars: {
                  role_arn: 'arn:aws:iam::123456789012:role/TestRole',
                  external_id: {
                    id: 'ABCDEFGHIJKLMNOPQRST',
                    isSecretRef: true,
                  },
                },
              },
            },
          },
        },
      });

      expect(result).toBeDefined();
      expect(result.cloud_connector).toEqual({
        enabled: true,
        cloud_connector_id: 'aws-cloud-connector-123',
      });
      // Verify that the fallback name (role_arn) is used when no custom name is provided
      expect(createSpy).toHaveBeenCalledWith(
        soClient,
        expect.objectContaining({
          cloudProvider: 'aws',
          name: 'arn:aws:iam::123456789012:role/TestRole',
          vars: expect.objectContaining({
            role_arn: expect.objectContaining({ value: 'arn:aws:iam::123456789012:role/TestRole' }),
          }),
        })
      );
    });
  });
});
