/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObject } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';

import { MAX_TIME_COMPLETE_INSTALL } from '../../../common/constants';
import { createAppContextStartContractMock } from '../../mocks';
import { appContextService } from '../../services';
import { getInstallations, reinstallPackageForInstallation } from '../../services/epm/packages';
import type { Installation } from '../../types';

import { runReinstallPackagesForGlobalAssetUpdate } from './run_reinstall_packages_for_global_asset_update';

jest.mock('../../services/epm/packages', () => ({
  getInstallations: jest.fn(),
  reinstallPackageForInstallation: jest.fn(),
}));

const mockedGetInstallations = jest.mocked(getInstallations);
const mockedReinstallPackageForInstallation = jest.mocked(reinstallPackageForInstallation);

const createInstallationSO = (
  name: string,
  installStatus: Installation['install_status'],
  installStartedAt: string
): SavedObject<Installation> =>
  ({
    id: name,
    type: 'epm-packages',
    references: [],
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
    mockedReinstallPackageForInstallation.mockResolvedValue({} as never);
  });

  afterEach(() => {
    jest.resetAllMocks();
    appContextService.stop();
  });

  it('skips packages with an installation in progress and reinstalls the others', async () => {
    const logger = loggingSystemMock.createLogger();
    const now = Date.now();
    mockedGetInstallations.mockResolvedValue({
      saved_objects: [
        createInstallationSO('installed', 'installed', new Date(now - 60_000).toISOString()),
        createInstallationSO('in_progress', 'installing', new Date(now - 1_000).toISOString()),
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
    });

    const reinstalledNames = mockedReinstallPackageForInstallation.mock.calls.map(
      ([{ installation }]) => installation.name
    );
    expect(reinstalledNames).toEqual(['installed', 'stuck']);
    expect(logger.debug).toHaveBeenCalledWith(
      'Skipping reinstallation of packages with an installation in progress: in_progress'
    );
  });
});
