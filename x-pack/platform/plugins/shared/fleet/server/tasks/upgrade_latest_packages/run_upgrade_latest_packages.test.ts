/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';

import { appContextService } from '../../services/app_context';
import { airGappedUtils } from '../../services/epm/airgapped';
import { ensurePreconfiguredPackages } from '../../services/preconfiguration';
import { setupUpgradeManagedPackagePolicies } from '../../services/setup/managed_package_policies';
import { runWithSetupLock, getPreconfiguredAndAutoUpdatePackages } from '../../services/setup';

import { runUpgradeLatestPackages } from './run_upgrade_latest_packages';

jest.mock('../../services/app_context');
jest.mock('../../services/epm/airgapped', () => ({
  airGappedUtils: jest.fn(),
}));
jest.mock('../../services/preconfiguration', () => ({
  ensurePreconfiguredPackages: jest.fn(),
}));
jest.mock('../../services/setup/managed_package_policies', () => ({
  setupUpgradeManagedPackagePolicies: jest.fn(),
}));
jest.mock('../../services/setup', () => ({
  runWithSetupLock: jest.fn(),
  getPreconfiguredAndAutoUpdatePackages: jest.fn(),
}));

const mockedAirGappedUtils = jest.mocked(airGappedUtils);
const mockedEnsurePreconfiguredPackages = jest.mocked(ensurePreconfiguredPackages);
const mockedSetupUpgradeManagedPackagePolicies = jest.mocked(setupUpgradeManagedPackagePolicies);
const mockedRunWithSetupLock = jest.mocked(runWithSetupLock);
const mockedGetPackages = jest.mocked(getPreconfiguredAndAutoUpdatePackages);

const alreadyInstalledEndpoint = {
  name: 'endpoint',
  version: '9.0.0',
  result: { status: 'already_installed' as const, assets: [], installType: 'unknown' as const },
};

describe('runUpgradeLatestPackages', () => {
  const logger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as Logger;
  const soClient = savedObjectsClientMock.create();
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const run = (signal = new AbortController().signal) =>
    runUpgradeLatestPackages({ signal, logger });

  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(appContextService.getInternalUserSOClientWithoutSpaceExtension)
      .mockReturnValue(soClient);
    jest.mocked(appContextService.getInternalUserESClient).mockReturnValue(esClient);
    mockedAirGappedUtils.mockReturnValue({
      hasRegistryUrls: undefined,
      isAirGapped: false,
      shouldSkipRegistryRequests: false,
    });
    mockedRunWithSetupLock.mockImplementation((fn) => fn());
    mockedGetPackages.mockResolvedValue([
      { name: 'endpoint', version: 'latest' },
      { name: 'nginx', version: '1.0.0' },
    ]);
    mockedEnsurePreconfiguredPackages.mockResolvedValue({
      fulfilledPackages: [alreadyInstalledEndpoint],
      rejectedPackages: [],
    });
  });

  it('should do the work inside the setup lock', async () => {
    let isInsideLock = false;
    const calledInsideLock: boolean[] = [];
    mockedRunWithSetupLock.mockImplementation(async (fn) => {
      isInsideLock = true;
      try {
        return await fn();
      } finally {
        isInsideLock = false;
      }
    });
    mockedEnsurePreconfiguredPackages.mockImplementation(async () => {
      calledInsideLock.push(isInsideLock);
      return { fulfilledPackages: [alreadyInstalledEndpoint], rejectedPackages: [] };
    });
    mockedSetupUpgradeManagedPackagePolicies.mockImplementation(async () => {
      calledInsideLock.push(isInsideLock);
    });

    await run();

    expect(calledInsideLock).toEqual([true, true]);
  });

  it('should install only the packages that track latest', async () => {
    await run();

    expect(mockedEnsurePreconfiguredPackages).toHaveBeenCalledWith(
      soClient,
      esClient,
      [{ name: 'endpoint', version: 'latest' }],
      'default'
    );
  });

  it('should not install packages when no package tracks latest', async () => {
    mockedGetPackages.mockResolvedValue([{ name: 'nginx', version: '1.0.0' }]);

    await run();

    expect(mockedEnsurePreconfiguredPackages).not.toHaveBeenCalled();
  });

  it('should not install packages when air-gapped without a registry', async () => {
    mockedAirGappedUtils.mockReturnValue({
      hasRegistryUrls: undefined,
      isAirGapped: true,
      shouldSkipRegistryRequests: true,
    });

    await run();

    expect(mockedEnsurePreconfiguredPackages).not.toHaveBeenCalled();
    expect(mockedSetupUpgradeManagedPackagePolicies).toHaveBeenCalledWith(soClient);
  });

  it('should upgrade managed package policies even when no package was upgraded', async () => {
    await run();

    expect(mockedSetupUpgradeManagedPackagePolicies).toHaveBeenCalledWith(soClient);
  });

  it('should log the upgraded packages', async () => {
    mockedEnsurePreconfiguredPackages.mockResolvedValue({
      fulfilledPackages: [
        {
          name: 'endpoint',
          version: '9.1.0',
          result: { status: 'installed', assets: [], installType: 'update' },
        },
      ],
      rejectedPackages: [],
    });

    await run();

    expect(logger.info).toHaveBeenCalledWith(
      'Upgraded packages that track the latest version: endpoint-9.1.0'
    );
  });

  it('should fail after upgrading managed package policies when a package was rejected', async () => {
    mockedEnsurePreconfiguredPackages.mockResolvedValue({
      fulfilledPackages: [],
      rejectedPackages: [
        { package: { name: 'endpoint', version: 'latest' }, error: new Error('Registry timeout') },
      ],
    });

    await expect(run()).rejects.toThrow(
      'Failed to upgrade packages that track the latest version: endpoint: Registry timeout'
    );
    expect(mockedSetupUpgradeManagedPackagePolicies).toHaveBeenCalledWith(soClient);
  });

  it('should not start installing packages when the task is aborted during the package lookup', async () => {
    const abortController = new AbortController();
    mockedGetPackages.mockImplementation(async () => {
      abortController.abort();
      return [{ name: 'endpoint', version: 'latest' }];
    });

    await expect(run(abortController.signal)).rejects.toThrow('Task was aborted');

    expect(mockedEnsurePreconfiguredPackages).not.toHaveBeenCalled();
    expect(mockedSetupUpgradeManagedPackagePolicies).not.toHaveBeenCalled();
  });

  it('should stop when the task is aborted', async () => {
    const abortController = new AbortController();
    abortController.abort();

    await expect(run(abortController.signal)).rejects.toThrow('Task was aborted');

    expect(mockedEnsurePreconfiguredPackages).not.toHaveBeenCalled();
    expect(mockedSetupUpgradeManagedPackagePolicies).not.toHaveBeenCalled();
  });
});
