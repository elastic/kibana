/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObject } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';

import { MAX_TIME_COMPLETE_INSTALL } from '../../../common/constants';
import { ConcurrentInstallOperationError } from '../../errors';
import { createAppContextStartContractMock } from '../../mocks';
import { appContextService } from '../../services';
import {
  getInstallationObject,
  getInstallations,
  reinstallPackageForInstallation,
} from '../../services/epm/packages';
import type { Installation } from '../../types';

import { runReinstallPackagesForGlobalAssetUpdate } from './run_reinstall_packages_for_global_asset_update';

jest.mock('../../services/epm/packages', () => ({
  getInstallationObject: jest.fn(),
  getInstallations: jest.fn(),
  isInstallationInProgress: jest.requireActual('../../services/epm/packages')
    .isInstallationInProgress,
  reinstallPackageForInstallation: jest.fn(),
}));

const mockedGetInstallationObject = jest.mocked(getInstallationObject);
const mockedGetInstallations = jest.mocked(getInstallations);
const mockedReinstallPackageForInstallation = jest.mocked(reinstallPackageForInstallation);

const concurrentInstallMessage =
  'Concurrent installation or upgrade of endpoint-1.0.0 detected, aborting.';
const concurrentInstallResult = {
  error: new ConcurrentInstallOperationError(concurrentInstallMessage),
  installType: 'reinstall',
  installSource: 'registry',
  pkgName: 'endpoint',
} as const;

const createInstallationSO = (
  name: string,
  installStatus: Installation['install_status'],
  installStartedAt: string
): SavedObject<Installation> =>
  ({
    id: name,
    type: 'epm-packages',
    references: [],
    version: `so-version-${name}`,
    attributes: {
      name,
      version: '1.0.0',
      install_status: installStatus,
      install_started_at: installStartedAt,
    },
  }) as unknown as SavedObject<Installation>;

describe('runReinstallPackagesForGlobalAssetUpdate', () => {
  beforeEach(() => {
    appContextService.start(createAppContextStartContractMock());
    mockedReinstallPackageForInstallation.mockResolvedValue({
      assets: [],
      installType: 'reinstall',
      installSource: 'registry',
      pkgName: 'test-package',
    });
  });

  afterEach(() => {
    jest.resetAllMocks();
    appContextService.stop();
  });

  it('skips running installs and packages installed since the asset update', async () => {
    const logger = loggingSystemMock.createLogger();
    const now = Date.now();
    mockedGetInstallations.mockResolvedValue({
      saved_objects: [
        createInstallationSO('installed', 'installed', new Date(now - 60_000).toISOString()),
        createInstallationSO('in_progress', 'installing', new Date(now - 1_000).toISOString()),
        createInstallationSO('up_to_date', 'installed', new Date(now).toISOString()),
        createInstallationSO(
          'stuck',
          'installing',
          new Date(now - MAX_TIME_COMPLETE_INSTALL - 1_000).toISOString()
        ),
      ],
    } as never);

    await runReinstallPackagesForGlobalAssetUpdate({
      signal: new AbortController().signal,
      logger,
      globalAssetsChangedAt: now - 500,
    });

    const reinstalledNames = mockedReinstallPackageForInstallation.mock.calls.map(
      ([{ installation }]) => installation.name
    );
    expect(reinstalledNames).toEqual(['installed', 'stuck']);
    expect(mockedReinstallPackageForInstallation).toHaveBeenCalledWith(
      expect.objectContaining({ expectedInstallationVersion: 'so-version-installed' })
    );
    expect(logger.debug).toHaveBeenCalledWith(
      'Skipping reinstallation of packages with an installation in progress: in_progress'
    );
  });

  it('logs that no reinstallation is needed when every install is in progress', async () => {
    const logger = loggingSystemMock.createLogger();
    mockedGetInstallations.mockResolvedValue({
      saved_objects: [createInstallationSO('endpoint', 'installing', new Date().toISOString())],
    } as never);

    await runReinstallPackagesForGlobalAssetUpdate({
      signal: new AbortController().signal,
      logger,
    });

    expect(mockedReinstallPackageForInstallation).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalledWith(
      'No packages require reinstallation after the global Fleet asset update'
    );
  });

  it.each(['returned', 'thrown'] as const)(
    'retries a %s conflict using the fresh saved object when only package metadata changed',
    async (conflict) => {
      const logger = loggingSystemMock.createLogger();
      const installation = createInstallationSO('endpoint', 'installed', new Date().toISOString());
      const updatedInstallation = {
        ...installation,
        version: 'updated-so-version',
        attributes: { ...installation.attributes, keep_policies_up_to_date: true },
      };
      mockedGetInstallations.mockResolvedValue({
        saved_objects: [{ ...installation, score: 1 }],
        total: 1,
        per_page: 1,
        page: 1,
      });
      mockedGetInstallationObject.mockResolvedValue(updatedInstallation);
      if (conflict === 'returned') {
        mockedReinstallPackageForInstallation.mockResolvedValueOnce(concurrentInstallResult);
      } else {
        mockedReinstallPackageForInstallation.mockRejectedValueOnce(concurrentInstallResult.error);
      }

      await runReinstallPackagesForGlobalAssetUpdate({
        signal: new AbortController().signal,
        logger,
      });

      expect(mockedGetInstallationObject).toHaveBeenCalledWith(
        expect.objectContaining({ pkgName: 'endpoint' })
      );
      expect(mockedReinstallPackageForInstallation).toHaveBeenCalledTimes(2);
      expect(mockedReinstallPackageForInstallation).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          installation: updatedInstallation.attributes,
          expectedInstallationVersion: updatedInstallation.version,
        })
      );
      expect(logger.info).toHaveBeenCalledWith(
        'Completed package reinstallation after global asset update: 1 succeeded, 0 failed'
      );
    }
  );

  it.each(['installing', 'installed'] as const)(
    'skips an installation that changed to %s after the task read its package list',
    async (status) => {
      const logger = loggingSystemMock.createLogger();
      const now = Date.now();
      const installation = createInstallationSO(
        'endpoint',
        'installed',
        new Date(now - 60_000).toISOString()
      );
      mockedGetInstallations.mockResolvedValue({
        saved_objects: [{ ...installation, score: 1 }],
        total: 1,
        per_page: 1,
        page: 1,
      });
      mockedGetInstallationObject.mockResolvedValue({
        ...createInstallationSO('endpoint', status, new Date(now).toISOString()),
        version: 'updated-so-version',
      });
      mockedReinstallPackageForInstallation.mockResolvedValueOnce(concurrentInstallResult);

      await runReinstallPackagesForGlobalAssetUpdate({
        signal: new AbortController().signal,
        logger,
      });

      expect(mockedReinstallPackageForInstallation).toHaveBeenCalledTimes(1);
      expect(logger.debug).toHaveBeenCalledWith(
        `Skipping reinstallation of endpoint: ${concurrentInstallMessage}`
      );
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith(
        'Completed package reinstallation after global asset update: 0 succeeded, 0 failed'
      );
    }
  );
});
