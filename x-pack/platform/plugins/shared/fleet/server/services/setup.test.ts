/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';

import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { ElasticsearchClientMock } from '@kbn/core/server/mocks';
import { LockAcquisitionError } from '@kbn/lock-manager';

import { MessageSigningError } from '../../common/errors';
import { createAppContextStartContractMock, xpackMocks } from '../mocks';

import { ensurePreconfiguredPackagesAndPolicies } from '.';

import { appContextService } from './app_context';
import { getInstallations } from './epm/packages';
import { setupUpgradeManagedPackagePolicies } from './setup/managed_package_policies';
import { getPreconfiguredDeleteUnenrolledAgentsSettingFromConfig } from './preconfiguration/delete_unenrolled_agent_setting';
import {
  _runSetupWithLock,
  getLastSetupResult,
  getPreconfiguredAndAutoUpdatePackages,
  setupFleet,
} from './setup';
import { isPackageInstalled } from './epm/packages/install';
import { upgradeAgentPolicySchemaVersion } from './setup/upgrade_agent_policy_schema_version';
import { removeDeniedAgentPolicyOverrides } from './setup/remove_denied_agent_policy_overrides';
import { createCCSIndexPatterns } from './setup/fleet_synced_integrations';
import { getSpaceAwareSaveobjectsClients } from './epm/kibana/assets/saved_objects';
import { outputService } from './output';

jest.mock('./app_context');
jest.mock('./preconfiguration');
jest.mock('./preconfiguration/outputs');
jest.mock('./preconfiguration/fleet_proxies');
jest.mock('./preconfiguration/space_settings');
jest.mock('./preconfiguration/fleet_server_host');
jest.mock('./preconfiguration/download_source');
jest.mock('./preconfiguration/delete_unenrolled_agent_setting');
jest.mock('./settings');
jest.mock('./output');
jest.mock('./download_source');
jest.mock('./epm/packages');
jest.mock('./setup/managed_package_policies');
jest.mock('./setup/upgrade_package_install_version');
jest.mock('./setup/ensure_fleet_global_es_assets');
jest.mock('./setup/update_deprecated_component_templates');
jest.mock('./epm/elasticsearch/template/install', () => {
  return {
    ...jest.requireActual('./epm/elasticsearch/template/install'),
  };
});
jest.mock('./backfill_agentless');
jest.mock('./epm/packages/install');
jest.mock('./setup/upgrade_agent_policy_schema_version');
jest.mock('./setup/remove_denied_agent_policy_overrides');
jest.mock('./setup/fleet_synced_integrations');
jest.mock('./epm/kibana/assets/saved_objects');

const mockedAppContextService = appContextService as jest.Mocked<typeof appContextService>;

const mockedMethodThrowsError = (mockFn: jest.Mock) =>
  mockFn.mockImplementation(() => {
    throw new Error('SO method mocked to throw');
  });

class CustomTestError extends Error {}
const mockedMethodThrowsCustom = (mockFn: jest.Mock) =>
  mockFn.mockImplementation(() => {
    throw new CustomTestError('method mocked to throw');
  });

function getMockedSoClient() {
  const soClient = savedObjectsClientMock.create();
  mockedAppContextService.getInternalUserSOClient.mockReturnValue(soClient);

  soClient.get.mockResolvedValue({ attributes: {} } as any);
  soClient.find.mockResolvedValue({ saved_objects: [] } as any);
  soClient.bulkGet.mockResolvedValue({ saved_objects: [] } as any);
  soClient.create.mockResolvedValue({ attributes: {} } as any);
  soClient.delete.mockResolvedValue({});

  return soClient;
}

describe('setupFleet', () => {
  let context: ReturnType<typeof xpackMocks.createRequestHandlerContext>;
  let esClient: ElasticsearchClientMock;

  beforeEach(async () => {
    context = xpackMocks.createRequestHandlerContext();
    // prevents `Logger not set.` and other appContext errors
    const startService = createAppContextStartContractMock();
    mockedAppContextService.start(startService);
    esClient = context.core.elasticsearch.client.asInternalUser;
    mockedAppContextService.getLogger.mockReturnValue(startService.logger);
    mockedAppContextService.getTaskManagerStart.mockReturnValue(startService.taskManagerStart);

    (getInstallations as jest.Mock).mockResolvedValueOnce({
      saved_objects: [],
    });

    (ensurePreconfiguredPackagesAndPolicies as jest.Mock).mockResolvedValue({
      nonFatalErrors: [],
    });

    (setupUpgradeManagedPackagePolicies as jest.Mock).mockResolvedValue([]);
    (getPreconfiguredDeleteUnenrolledAgentsSettingFromConfig as jest.Mock).mockResolvedValue([]);
    (isPackageInstalled as jest.Mock).mockResolvedValue(true);
    (upgradeAgentPolicySchemaVersion as jest.Mock).mockResolvedValue(undefined);
    (createCCSIndexPatterns as jest.Mock).mockResolvedValue(undefined);
    (getSpaceAwareSaveobjectsClients as jest.Mock).mockReturnValue({});
    (outputService.ensureDefaultOutput as jest.Mock).mockResolvedValue({
      defaultOutput: { id: 'test-default-output', name: 'test' },
    });
  });

  afterEach(async () => {
    jest.clearAllMocks();
    mockedAppContextService.stop();
  });

  describe('should reject with any error thrown underneath', () => {
    it('SO client throws plain Error', async () => {
      const soClient = getMockedSoClient();
      mockedMethodThrowsError(getPreconfiguredDeleteUnenrolledAgentsSettingFromConfig as jest.Mock);

      const setupPromise = setupFleet(soClient, esClient);
      await expect(setupPromise).rejects.toThrow('SO method mocked to throw');
      await expect(setupPromise).rejects.toThrow(Error);
    });

    it('SO client throws other error', async () => {
      const soClient = getMockedSoClient();

      mockedMethodThrowsCustom(setupUpgradeManagedPackagePolicies as jest.Mock);

      const setupPromise = setupFleet(soClient, esClient);
      await expect(setupPromise).rejects.toThrow('method mocked to throw');
      await expect(setupPromise).rejects.toThrow(CustomTestError);
    });
  });

  it('should not return non fatal errors when upgrade result has no errors', async () => {
    const soClient = getMockedSoClient();

    const result = await setupFleet(soClient, esClient);

    expect(result).toEqual({
      isInitialized: true,
      nonFatalErrors: [],
    });
  });

  it('should not fail setup when removing denied agent policy overrides fails', async () => {
    const soClient = getMockedSoClient();
    (removeDeniedAgentPolicyOverrides as jest.Mock).mockRejectedValueOnce(
      new Error('point in time failed')
    );

    const result = await setupFleet(soClient, esClient);

    expect(result.isInitialized).toBe(true);
    expect(result.nonFatalErrors).toHaveLength(1);
    expect((result.nonFatalErrors[0] as { error: Error }).error.message).toBe(
      'point in time failed'
    );
  });

  it('should call ensureDefaultOutputs during setup', async () => {
    const soClient = getMockedSoClient();

    await setupFleet(soClient, esClient);

    expect(outputService.ensureDefaultOutput).toHaveBeenCalledWith(soClient, esClient);
  });

  it('should store a completed result with formatted non fatal errors', async () => {
    const soClient = getMockedSoClient();
    (removeDeniedAgentPolicyOverrides as jest.Mock).mockRejectedValueOnce(
      new Error('point in time failed')
    );

    await setupFleet(soClient, esClient);

    expect(getLastSetupResult()).toEqual({
      status: 'completed',
      nonFatalErrors: [{ name: 'Error', message: 'point in time failed' }],
    });
  });

  it('should store a failed result when setup throws', async () => {
    const soClient = getMockedSoClient();
    mockedMethodThrowsError(setupUpgradeManagedPackagePolicies as jest.Mock);

    await expect(setupFleet(soClient, esClient)).rejects.toThrow('SO method mocked to throw');

    expect(getLastSetupResult()).toEqual({ status: 'failed', nonFatalErrors: [] });
  });

  it('should schedule the recurring upgrade of packages that track latest', async () => {
    const soClient = getMockedSoClient();

    await setupFleet(soClient, esClient);

    const taskManagerStart = mockedAppContextService.getTaskManagerStart();
    expect(taskManagerStart?.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'fleet:setup:upgradeLatestPackages',
        params: { type: 'upgradeLatestPackages' },
        schedule: { interval: '1h' },
      })
    );
  });

  it('should strip heavy ES connection metadata from ResponseError stored in nonFatalErrors', async () => {
    const soClient = getMockedSoClient();

    const responseError = new errors.ResponseError({
      statusCode: 400,
      body: {
        error: {
          type: 'illegal_argument_exception',
          reason: 'Limit of total fields [2500] has been exceeded',
        },
      },
      headers: {},
      meta: {
        connection: {
          id: 'conn-1',
          url: new URL('http://localhost:9200'),
          deadCount: 0,
          resurrectTimeout: 0,
          roles: { data: true, ingest: true },
          weight: 0,
          status: 'alive',
        },
      } as any,
      warnings: null,
    } as any);

    (ensurePreconfiguredPackagesAndPolicies as jest.Mock).mockResolvedValueOnce({
      nonFatalErrors: [{ error: responseError, package: { name: 'test', version: '1.0.0' } }],
    });

    const result = await setupFleet(soClient, esClient);

    expect(result.nonFatalErrors).toHaveLength(1);
    const stored = result.nonFatalErrors[0] as any;
    // name and message must be preserved
    expect(stored.error.name).toBe(responseError.name);
    expect(stored.error.message).toBe(responseError.message);
    // heavy connection metadata must be stripped
    expect(stored.error.meta).toBeUndefined();
    // structural context (package) must be preserved
    expect(stored.package).toEqual({ name: 'test', version: '1.0.0' });
  });

  it('should cap stored nonFatalErrors at 100 and log a warning', async () => {
    const soClient = getMockedSoClient();
    const startService = createAppContextStartContractMock();
    mockedAppContextService.getLogger.mockReturnValue(startService.logger);

    const manyErrors = Array.from({ length: 120 }, (_, i) => ({
      error: new Error(`error ${i}`),
      package: { name: 'test', version: '1.0.0' },
    }));

    (ensurePreconfiguredPackagesAndPolicies as jest.Mock).mockResolvedValueOnce({
      nonFatalErrors: manyErrors,
    });

    const result = await setupFleet(soClient, esClient);

    expect(result.nonFatalErrors).toHaveLength(100);
    expect(startService.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('120 non-fatal errors')
    );
  });

  it('should return non fatal errors when generateKeyPair result has errors', async () => {
    const soClient = getMockedSoClient();

    const messageSigningError = new MessageSigningError('test');
    mockedAppContextService.getMessageSigningService.mockImplementation(() => ({
      generateKeyPair: jest.fn().mockRejectedValueOnce(messageSigningError),
      rotateKeyPair: jest.fn(),
      isEncryptionAvailable: true,
      sign: jest.fn(),
      getPublicKey: jest.fn(),
    }));

    const result = await setupFleet(soClient, esClient);

    expect(result).toEqual({
      isInitialized: true,
      nonFatalErrors: [
        {
          error: messageSigningError,
        },
      ],
    });
  });
});

describe('_runSetupWithLock', () => {
  let mockedWithLock: jest.Mock<any, any, any>;
  beforeEach(() => {
    mockedWithLock = jest.fn();
    mockedAppContextService.getLockManagerService.mockReturnValue({
      withLock: mockedWithLock as any,
    } as any);
  });
  it('should retry on lock acquisition error', async () => {
    mockedWithLock
      .mockImplementationOnce(async () => {
        throw new LockAcquisitionError('test');
      })
      .mockImplementationOnce(async (id, fn) => {
        return fn();
      });

    const setupFn = jest.fn();
    await _runSetupWithLock(setupFn);

    expect(setupFn).toHaveBeenCalled();
    expect(mockedWithLock).toHaveBeenCalledTimes(2);
  });

  it('should not retry on setupFn error', async () => {
    mockedWithLock.mockImplementation(async (id, fn) => {
      return fn();
    });

    const setupFn = jest.fn();
    setupFn.mockRejectedValue(new Error('test'));

    await expect(_runSetupWithLock(setupFn)).rejects.toThrow(/test/);

    expect(setupFn).toHaveBeenCalled();
    expect(mockedWithLock).toHaveBeenCalledTimes(1);
  });
});

describe('getPreconfiguredAndAutoUpdatePackages', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should return the configured packages and the installed auto-update packages', async () => {
    const soClient = getMockedSoClient();
    mockedAppContextService.getConfig.mockReturnValue({
      packages: [
        { name: 'endpoint', version: '8.0.0' },
        { name: 'nginx', version: 'latest' },
      ],
    } as ReturnType<typeof appContextService.getConfig>);
    (isPackageInstalled as jest.Mock).mockImplementation(
      async ({ pkgName }: { pkgName: string }) => pkgName !== 'synthetics'
    );

    const packages = await getPreconfiguredAndAutoUpdatePackages(soClient);

    expect(packages).toEqual([
      { name: 'endpoint', version: '8.0.0' },
      { name: 'nginx', version: 'latest' },
      { name: 'apm', version: 'latest' },
      { name: 'cloud_security_posture', version: 'latest' },
      { name: 'cloud_asset_inventory', version: 'latest' },
    ]);
  });
});
