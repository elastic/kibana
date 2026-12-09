/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { KibanaRequest } from '@kbn/core/server';

import { createAppContextStartContractMock } from '../mocks';
import { OutputNotFoundError, PackagePolicyNameExistsError } from '../errors';

import type { AgentPolicy, Output, PackagePolicy } from '../types';

import { agentPolicyService, packagePolicyService, appContextService } from '.';
import { createAgentPolicyWithPackages } from './agent_policy_create';
import { bulkInstallPackages } from './epm/packages';
import { incrementPackageName } from './package_policies';
import { ensureDefaultEnrollmentAPIKeyForAgentPolicy } from './api_keys';
import { getDataOutputForAgentPolicy } from './agent_policies/outputs_helpers';

const mockedAgentPolicyService = agentPolicyService as jest.Mocked<typeof agentPolicyService>;
const mockedPackagePolicyService = packagePolicyService as jest.Mocked<typeof packagePolicyService>;
const mockIncrementPackageName = incrementPackageName as jest.MockedFunction<
  typeof incrementPackageName
>;

const mockEnsureDefaultEnrollmentAPIKeyForAgentPolicy =
  ensureDefaultEnrollmentAPIKeyForAgentPolicy as jest.MockedFunction<
    typeof ensureDefaultEnrollmentAPIKeyForAgentPolicy
  >;

jest.mock('./epm/packages', () => {
  return {
    bulkInstallPackages: jest.fn(),
    isBulkInstallError: jest.requireActual('./epm/packages/bulk_install_packages')
      .isBulkInstallError,
  };
});

const mockedBulkInstallPackages = bulkInstallPackages as jest.Mocked<typeof bulkInstallPackages>;

jest.mock('./api_keys', () => {
  return {
    ensureDefaultEnrollmentAPIKeyForAgentPolicy: jest.fn(),
  };
});

jest.mock('./agent_policies/outputs_helpers', () => {
  return {
    getDataOutputForAgentPolicy: jest.fn(),
  };
});

const mockedGetDataOutputForAgentPolicy = getDataOutputForAgentPolicy as jest.MockedFunction<
  typeof getDataOutputForAgentPolicy
>;

jest.mock('./agent_policy');
jest.mock('./package_policy');
jest.mock('./package_policies');

function getPackagePolicy(name: string, policyId = '') {
  return {
    name,
    namespace: 'default',
    enabled: true,
    policy_id: policyId,
    policy_ids: [policyId],
    inputs: [],
  };
}

describe('createAgentPolicyWithPackages', () => {
  const esClientMock = elasticsearchServiceMock.createElasticsearchClient();
  const soClientMock = savedObjectsClientMock.create();

  beforeEach(() => {
    appContextService.start(createAppContextStartContractMock());

    mockedAgentPolicyService.get.mockRejectedValue({ output: { statusCode: 404 }, isBoom: true });
    mockedAgentPolicyService.create.mockImplementation((soClient, esClient, newPolicy, options) =>
      Promise.resolve({
        ...newPolicy,
        id: options?.id || 'new_id',
      } as AgentPolicy)
    );
    mockedAgentPolicyService.deployPolicy.mockReset();
    mockedAgentPolicyService.deployPolicy.mockResolvedValue();

    mockedPackagePolicyService.buildPackagePolicyFromPackage.mockImplementation(
      (soClient, packageToInstall) => Promise.resolve(getPackagePolicy(packageToInstall))
    );
    mockIncrementPackageName.mockImplementation(
      (soClient: any, packageName: string, spaceIds: string[]) =>
        Promise.resolve(`${packageName}-1`)
    );
    mockedGetDataOutputForAgentPolicy.mockReset();
    mockedGetDataOutputForAgentPolicy.mockResolvedValue({
      id: 'es-output',
      type: 'elasticsearch',
    } as Output);
    jest.mocked(mockedBulkInstallPackages).mockReset();
    jest.mocked(mockedPackagePolicyService.create).mockReset();
    jest
      .mocked(mockedPackagePolicyService.create)
      .mockImplementation((soClient, esClient, newPolicy) =>
        Promise.resolve({
          ...newPolicy,
          id: 'mock-package-policy-id',
        } as PackagePolicy)
      );
  });

  afterEach(() => {
    appContextService.stop();
  });

  it('should retry via the lock when create throws PackagePolicyNameExistsError', async () => {
    jest
      .mocked(mockedPackagePolicyService.create)
      .mockRejectedValueOnce(new PackagePolicyNameExistsError('name exists'))
      .mockRejectedValueOnce(new PackagePolicyNameExistsError('name exists'))
      .mockResolvedValue({ id: 'mock-package-policy-id' } as PackagePolicy);

    await createAgentPolicyWithPackages({
      esClient: esClientMock,
      soClient: soClientMock,
      agentPolicyService: mockedAgentPolicyService,
      newPolicy: { name: 'Agent policy 1', namespace: 'default' },
      withSysMonitoring: true,
      spaceId: 'default',
    });

    expect(mockedPackagePolicyService.create).toHaveBeenCalledTimes(3);
  });

  it('should roll back agent policy if package policy creation failed', async () => {
    mockedPackagePolicyService.buildPackagePolicyFromPackage.mockImplementationOnce(
      (soClient, packageToInstall) => Promise.reject(new Error('error'))
    );
    let error;
    try {
      await createAgentPolicyWithPackages({
        esClient: esClientMock,
        soClient: soClientMock,
        agentPolicyService: mockedAgentPolicyService,
        newPolicy: { name: 'Agent policy 1', namespace: 'default' },
        withSysMonitoring: true,
        spaceId: 'default',
      });
    } catch (err) {
      error = err;
    }

    expect(error.message).toEqual('error');

    expect(mockedAgentPolicyService.delete).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'new_id',
      expect.anything()
    );
  });

  it('should create policy with fleet_server, system and elastic_agent package - first one', async () => {
    const response = await createAgentPolicyWithPackages({
      esClient: esClientMock,
      soClient: soClientMock,
      agentPolicyService: mockedAgentPolicyService,
      newPolicy: { name: 'Fleet Server policy', namespace: 'default' },
      hasFleetServer: true,
      withSysMonitoring: true,
      monitoringEnabled: ['logs', 'metrics'],
      spaceId: 'default',
      request: {} as KibanaRequest,
    });

    expect(response.id).toEqual('fleet-server-policy');
    expect(response.is_default_fleet_server).toBe(true);
    expect(mockedBulkInstallPackages).toHaveBeenCalledWith({
      savedObjectsClient: soClientMock,
      esClient: esClientMock,
      packagesToInstall: ['fleet_server', 'system', 'elastic_agent'],
      spaceId: 'default',
      request: expect.anything(),
    });
    expect(mockedPackagePolicyService.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      getPackagePolicy('system-1', 'fleet-server-policy'),
      expect.anything(),
      undefined,
      expect.anything()
    );
    expect(mockedPackagePolicyService.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      getPackagePolicy('fleet_server-1', 'fleet-server-policy'),
      expect.anything(),
      undefined,
      expect.anything()
    );
  });
  it('should create policy with fleet_server package', async () => {
    mockedAgentPolicyService.get.mockResolvedValueOnce({} as AgentPolicy);
    const response = await createAgentPolicyWithPackages({
      esClient: esClientMock,
      soClient: soClientMock,
      agentPolicyService: mockedAgentPolicyService,
      newPolicy: { name: 'Fleet Server policy 2', namespace: 'default' },
      hasFleetServer: true,
      withSysMonitoring: false,
      monitoringEnabled: [],
      spaceId: 'default',
      request: {} as KibanaRequest,
    });

    expect(response.id).toEqual('new_id');
    expect(mockedBulkInstallPackages).toHaveBeenCalledWith({
      savedObjectsClient: soClientMock,
      esClient: esClientMock,
      packagesToInstall: ['fleet_server'],
      spaceId: 'default',
      request: expect.anything(),
    });
    expect(mockedPackagePolicyService.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      getPackagePolicy('fleet_server-1', 'new_id'),
      expect.anything(),
      undefined,
      expect.anything()
    );
  });
  it('should create policy with system package', async () => {
    const response = await createAgentPolicyWithPackages({
      esClient: esClientMock,
      soClient: soClientMock,
      agentPolicyService: mockedAgentPolicyService,
      newPolicy: { name: 'Agent policy 1', namespace: 'default' },
      withSysMonitoring: true,
      spaceId: 'default',
      request: {} as KibanaRequest,
    });

    expect(response.id).toEqual('new_id');
    expect(mockedBulkInstallPackages).toHaveBeenCalledWith({
      savedObjectsClient: soClientMock,
      esClient: esClientMock,
      packagesToInstall: ['system'],
      spaceId: 'default',
      request: expect.anything(),
    });
    expect(mockedPackagePolicyService.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      getPackagePolicy('system-1', 'new_id'),
      expect.anything(),
      undefined,
      expect.anything()
    );
  });

  describe('with an OTLP data output', () => {
    beforeEach(() => {
      mockedGetDataOutputForAgentPolicy.mockResolvedValue({
        id: 'otlp-output',
        type: 'otlp',
      } as Output);
    });

    it('should create policy with hostmetrics_input_otel package instead of system', async () => {
      const response = await createAgentPolicyWithPackages({
        esClient: esClientMock,
        soClient: soClientMock,
        agentPolicyService: mockedAgentPolicyService,
        newPolicy: { name: 'Agent policy 1', namespace: 'default', data_output_id: 'otlp-output' },
        withSysMonitoring: true,
        spaceId: 'default',
        request: {} as KibanaRequest,
      });

      expect(response.id).toEqual('new_id');
      expect(mockedGetDataOutputForAgentPolicy).toHaveBeenCalledWith(
        soClientMock,
        expect.objectContaining({ data_output_id: 'otlp-output' })
      );
      expect(mockedBulkInstallPackages).toHaveBeenCalledWith({
        savedObjectsClient: soClientMock,
        esClient: esClientMock,
        packagesToInstall: [{ name: 'hostmetrics_input_otel', prerelease: true }],
        spaceId: 'default',
        request: expect.anything(),
      });
      expect(mockedPackagePolicyService.create).toHaveBeenCalledTimes(1);
      expect(mockedPackagePolicyService.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        getPackagePolicy('hostmetrics_input_otel-1', 'new_id'),
        expect.anything(),
        undefined,
        expect.anything()
      );
    });

    it('should use hostmetrics_input_otel when the default data output is OTLP', async () => {
      await createAgentPolicyWithPackages({
        esClient: esClientMock,
        soClient: soClientMock,
        agentPolicyService: mockedAgentPolicyService,
        newPolicy: { name: 'Agent policy 1', namespace: 'default' },
        withSysMonitoring: true,
        monitoringEnabled: ['logs'],
        spaceId: 'default',
      });

      expect(mockedBulkInstallPackages).toHaveBeenCalledWith(
        expect.objectContaining({
          packagesToInstall: [
            { name: 'hostmetrics_input_otel', prerelease: true },
            'elastic_agent',
          ],
        })
      );
      expect(mockedPackagePolicyService.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        getPackagePolicy('hostmetrics_input_otel-1', 'new_id'),
        expect.anything(),
        undefined,
        undefined
      );
    });

    it('should log a warning when hostmetrics_input_otel cannot be installed', async () => {
      mockedBulkInstallPackages.mockResolvedValue([
        { name: 'hostmetrics_input_otel', error: new Error('registry unavailable') },
      ]);

      await createAgentPolicyWithPackages({
        esClient: esClientMock,
        soClient: soClientMock,
        agentPolicyService: mockedAgentPolicyService,
        newPolicy: { name: 'Agent policy 1', namespace: 'default' },
        withSysMonitoring: true,
        spaceId: 'default',
      });

      expect(appContextService.getLogger().warn).toHaveBeenCalledWith(
        'Failed to install package [hostmetrics_input_otel] for agent policy [Agent policy 1], its package policy will not be added: registry unavailable'
      );
    });

    it('should not look up the data output when system monitoring is disabled', async () => {
      await createAgentPolicyWithPackages({
        esClient: esClientMock,
        soClient: soClientMock,
        agentPolicyService: mockedAgentPolicyService,
        newPolicy: { name: 'Agent policy 1', namespace: 'default' },
        withSysMonitoring: false,
        spaceId: 'default',
      });

      expect(mockedGetDataOutputForAgentPolicy).not.toHaveBeenCalled();
      expect(mockedBulkInstallPackages).not.toHaveBeenCalled();
      expect(mockedPackagePolicyService.create).not.toHaveBeenCalled();
    });
  });

  it('should create policy with system package when no data output is found', async () => {
    mockedGetDataOutputForAgentPolicy.mockRejectedValue(new OutputNotFoundError('not found'));

    await createAgentPolicyWithPackages({
      esClient: esClientMock,
      soClient: soClientMock,
      agentPolicyService: mockedAgentPolicyService,
      newPolicy: { name: 'Agent policy 1', namespace: 'default' },
      withSysMonitoring: true,
      spaceId: 'default',
    });

    expect(mockedBulkInstallPackages).toHaveBeenCalledWith(
      expect.objectContaining({ packagesToInstall: ['system'] })
    );
  });

  it('should no create agentless policy with system package or monitoring', async () => {
    const response = await createAgentPolicyWithPackages({
      esClient: esClientMock,
      soClient: soClientMock,
      agentPolicyService: mockedAgentPolicyService,
      newPolicy: {
        name: 'Agent policy 1',
        namespace: 'default',
        supports_agentless: true,
        monitoring_enabled: [],
      },
      withSysMonitoring: true,
      monitoringEnabled: ['logs', 'metrics'],
      spaceId: 'default',
    });

    expect(response.id).toEqual('new_id');
    expect(mockedBulkInstallPackages).not.toHaveBeenCalled();
    expect(mockedPackagePolicyService.create).not.toHaveBeenCalled();

    expect(agentPolicyService.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      {
        name: 'Agent policy 1',
        namespace: 'default',
        supports_agentless: true,
        monitoring_enabled: [],
        keep_monitoring_alive: true,
      },
      expect.objectContaining({ skipDeploy: true })
    );

    expect(appContextService.getLogger().info).toHaveBeenCalledWith(
      'Disabling system monitoring for agentless policy [Agent policy 1]'
    );
    expect(appContextService.getLogger().info).toHaveBeenCalledWith(
      'Disabling monitoring for agentless policy [Agent policy 1]'
    );

    expect(mockedAgentPolicyService.deployPolicy).toHaveBeenCalledWith(
      expect.anything(),
      'new_id',
      undefined,
      { throwOnAgentlessError: true }
    );
  });

  it('should call deploy policy once when create policy with system package', async () => {
    mockedAgentPolicyService.deployPolicy.mockClear();
    mockedAgentPolicyService.create.mockImplementation(
      async (soClient, esClient, newPolicy, options) => {
        if (!options?.skipDeploy) {
          await mockedAgentPolicyService.deployPolicy(soClientMock, 'new_id');
        }
        return Promise.resolve({
          ...newPolicy,
          id: options?.id || 'new_id',
        } as AgentPolicy);
      }
    );
    const response = await createAgentPolicyWithPackages({
      esClient: esClientMock,
      soClient: soClientMock,
      agentPolicyService: mockedAgentPolicyService,
      newPolicy: { name: 'Agent policy 1', namespace: 'default' },
      withSysMonitoring: true,
      spaceId: 'default',
    });

    expect(response.id).toEqual('new_id');
    expect(mockedBulkInstallPackages).toHaveBeenCalledWith({
      savedObjectsClient: soClientMock,
      esClient: esClientMock,
      packagesToInstall: ['system'],
      spaceId: 'default',
    });
    expect(mockedAgentPolicyService.deployPolicy).toHaveBeenCalledTimes(1);
  });

  it('should create policy with system and elastic_agent package', async () => {
    const response = await createAgentPolicyWithPackages({
      esClient: esClientMock,
      soClient: soClientMock,
      agentPolicyService: mockedAgentPolicyService,
      newPolicy: { name: 'Agent policy 1', namespace: 'default' },
      withSysMonitoring: true,
      spaceId: 'default',
      monitoringEnabled: ['logs'],
      request: {} as KibanaRequest,
    });

    expect(response.id).toEqual('new_id');
    expect(mockedBulkInstallPackages).toHaveBeenCalledWith({
      savedObjectsClient: soClientMock,
      esClient: esClientMock,
      packagesToInstall: ['system', 'elastic_agent'],
      spaceId: 'default',
      request: expect.anything(),
    });
    expect(mockedPackagePolicyService.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      getPackagePolicy('system-1', 'new_id'),
      expect.anything(),
      undefined,
      expect.anything()
    );
  });

  it('should create policy with id', async () => {
    const response = await createAgentPolicyWithPackages({
      esClient: esClientMock,
      soClient: soClientMock,
      agentPolicyService: mockedAgentPolicyService,
      newPolicy: { id: 'policy-1', name: 'Agent policy 1', namespace: 'default' },
      withSysMonitoring: false,
      spaceId: 'default',
      monitoringEnabled: [],
      request: {} as KibanaRequest,
    });

    expect(response.id).toEqual('policy-1');
  });

  it('should create an enrollment token', async () => {
    const response = await createAgentPolicyWithPackages({
      esClient: esClientMock,
      soClient: soClientMock,
      agentPolicyService: mockedAgentPolicyService,
      newPolicy: { id: 'policy-1', name: 'Agent policy 1', namespace: 'default' },
      withSysMonitoring: false,
      spaceId: 'default',
      monitoringEnabled: [],
      request: {} as KibanaRequest,
    });

    expect(response.id).toEqual('policy-1');

    expect(mockEnsureDefaultEnrollmentAPIKeyForAgentPolicy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'policy-1'
    );
  });

  it('should create policy with fleet_server and id', async () => {
    const response = await createAgentPolicyWithPackages({
      esClient: esClientMock,
      soClient: soClientMock,
      agentPolicyService: mockedAgentPolicyService,
      newPolicy: {
        id: 'new_fleet_server_policy',
        name: 'Fleet Server policy',
        namespace: 'default',
      },
      hasFleetServer: true,
      withSysMonitoring: false,
      monitoringEnabled: [],
      spaceId: 'default',
    });

    expect(response.id).toEqual('new_fleet_server_policy');
  });
});
