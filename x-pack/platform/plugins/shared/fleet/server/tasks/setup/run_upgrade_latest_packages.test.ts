/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';

import { appContextService } from '../../services/app_context';
import { ensurePreconfiguredPackages } from '../../services/preconfiguration';
import { setupUpgradeManagedPackagePolicies } from '../../services/setup/managed_package_policies';
import { _runSetupWithLock, getPreconfiguredAndAutoUpdatePackages } from '../../services/setup';

import { runUpgradeLatestPackages } from './run_upgrade_latest_packages';

jest.mock('../../services/app_context');
jest.mock('../../services/preconfiguration', () => ({
  ensurePreconfiguredPackages: jest.fn(),
}));
jest.mock('../../services/setup/managed_package_policies', () => ({
  setupUpgradeManagedPackagePolicies: jest.fn(),
}));
jest.mock('../../services/setup', () => ({
  _runSetupWithLock: jest.fn(),
  getPreconfiguredAndAutoUpdatePackages: jest.fn(),
}));

const mockedEnsurePreconfiguredPackages = jest.mocked(ensurePreconfiguredPackages);
const mockedSetupUpgradeManagedPackagePolicies = jest.mocked(setupUpgradeManagedPackagePolicies);
const mockedRunSetupWithLock = jest.mocked(_runSetupWithLock);
const mockedGetPackages = jest.mocked(getPreconfiguredAndAutoUpdatePackages);

describe('runUpgradeLatestPackages', () => {
  const logger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as Logger;
  const soClient = savedObjectsClientMock.create();
  const esClient = elasticsearchServiceMock.createElasticsearchClient();

  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(appContextService.getInternalUserSOClientWithoutSpaceExtension)
      .mockReturnValue(soClient);
    jest.mocked(appContextService.getInternalUserESClient).mockReturnValue(esClient);
    mockedRunSetupWithLock.mockImplementation((fn) => fn());
    mockedGetPackages.mockResolvedValue([
      { name: 'endpoint', version: 'latest' },
      { name: 'nginx', version: '1.0.0' },
    ]);
  });

  it('should run under the setup lock', async () => {
    mockedRunSetupWithLock.mockResolvedValue(undefined);

    await runUpgradeLatestPackages({ signal: new AbortController().signal, logger });

    expect(mockedRunSetupWithLock).toHaveBeenCalledTimes(1);
    expect(mockedEnsurePreconfiguredPackages).not.toHaveBeenCalled();
  });

  it('should do nothing when no package tracks latest', async () => {
    mockedGetPackages.mockResolvedValue([{ name: 'nginx', version: '1.0.0' }]);

    await runUpgradeLatestPackages({ signal: new AbortController().signal, logger });

    expect(mockedEnsurePreconfiguredPackages).not.toHaveBeenCalled();
    expect(mockedSetupUpgradeManagedPackagePolicies).not.toHaveBeenCalled();
  });

  it('should install only the packages that track latest', async () => {
    mockedEnsurePreconfiguredPackages.mockResolvedValue({
      fulfilledPackages: [
        {
          name: 'endpoint',
          version: '9.0.0',
          result: { status: 'already_installed', assets: [], installType: 'unknown' },
        },
      ],
      rejectedPackages: [],
    });

    await runUpgradeLatestPackages({ signal: new AbortController().signal, logger });

    expect(mockedEnsurePreconfiguredPackages).toHaveBeenCalledWith(
      soClient,
      esClient,
      [{ name: 'endpoint', version: 'latest' }],
      'default'
    );
    expect(mockedSetupUpgradeManagedPackagePolicies).not.toHaveBeenCalled();
  });

  it('should upgrade managed package policies when a package was upgraded', async () => {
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

    await runUpgradeLatestPackages({ signal: new AbortController().signal, logger });

    expect(mockedSetupUpgradeManagedPackagePolicies).toHaveBeenCalledWith(soClient);
    expect(logger.info).toHaveBeenCalledWith(
      'Upgraded packages that track the latest version: endpoint-9.1.0'
    );
  });

  it('should stop when the task is aborted', async () => {
    const abortController = new AbortController();
    abortController.abort();

    await expect(
      runUpgradeLatestPackages({ signal: abortController.signal, logger })
    ).rejects.toThrow('Task was aborted');

    expect(mockedEnsurePreconfiguredPackages).not.toHaveBeenCalled();
  });
});
