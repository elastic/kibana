/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { times } from 'lodash';

import { appContextService } from '../..';

import { createAppContextStartContractMock } from '../../../mocks';

import { fetchFindLatestPackageOrThrow } from '../registry';

import { PackageInstallBackoffError } from '../../../errors';

import { bulkInstallPackages } from './bulk_install_packages';
import * as install from './install';
import * as get from './get';

const mockedFetchFindLatestPackageOrThrow = jest.mocked(fetchFindLatestPackageOrThrow);

jest.mock('../registry', () => {
  return {
    fetchFindLatestPackageOrThrow: jest.fn().mockResolvedValue({}),
    pkgToPkgKey: ({ name, version }: { name: string; version: string }) => `${name}-${version}`,
  };
});

describe('bulkInstallPackages', () => {
  let mockContract: ReturnType<typeof createAppContextStartContractMock>;
  const mockSoClient = savedObjectsClientMock.create();
  const mockEsClient = elasticsearchServiceMock.createElasticsearchClient();

  beforeEach(() => {
    mockContract = createAppContextStartContractMock();
    appContextService.start(mockContract);
  });

  describe('only makes one installation attempt per unique package name', () => {
    test('with plain strings', async () => {
      const NUM_PACKAGES = 50000;

      const packagesToInstall = times(NUM_PACKAGES, () => 'test_package');

      await bulkInstallPackages({
        savedObjectsClient: mockSoClient,
        packagesToInstall,
        esClient: mockEsClient,
        spaceId: 'default',
      });

      expect(mockedFetchFindLatestPackageOrThrow).toHaveBeenCalledTimes(1);
    });

    test('with objects', async () => {
      const NUM_PACKAGES = 50000;

      const packagesToInstall = times(NUM_PACKAGES, () => ({
        name: 'test_package',
        version: 'latest',
      }));

      await bulkInstallPackages({
        savedObjectsClient: mockSoClient,
        packagesToInstall,
        esClient: mockEsClient,
        spaceId: 'default',
      });

      expect(mockedFetchFindLatestPackageOrThrow).toHaveBeenCalledTimes(1);
    });
    test('with a mixture of plain strings and objects', async () => {
      const NUM_PACKAGES = 20000;

      const stringPackagesToInstall = times(NUM_PACKAGES, () => 'test_package_1');
      const objectPackagesToInstall = times(NUM_PACKAGES, () => ({
        name: 'test_package_2',
        version: 'latest',
      }));

      await bulkInstallPackages({
        savedObjectsClient: mockSoClient,
        packagesToInstall: [...stringPackagesToInstall, ...objectPackagesToInstall],
        esClient: mockEsClient,
        spaceId: 'default',
      });

      expect(mockedFetchFindLatestPackageOrThrow).toHaveBeenCalledTimes(2);
    });
  });

  describe('backoffAfterAssetVerificationFailure', () => {
    const verificationFailure = (createdAt: string) => ({
      created_at: createdAt,
      target_version: '2.0.0',
      error: { name: 'PackageAssetsMissingDuringInstallError', message: 'missing assets' },
    });

    let installPackageSpy: jest.SpyInstance;

    beforeEach(() => {
      jest.spyOn(install, 'isPackageVersionOrLaterInstalled').mockResolvedValue(false);
      installPackageSpy = jest
        .spyOn(install, 'installPackage')
        .mockResolvedValue({ status: 'installed', assets: [], installType: 'update' } as any);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('skips a package whose latest attempt failed asset verification within the back-off', async () => {
      jest.spyOn(get, 'getInstallation').mockResolvedValue({
        latest_install_failed_attempts: [verificationFailure(new Date().toISOString())],
      } as any);

      const [result] = await bulkInstallPackages({
        savedObjectsClient: mockSoClient,
        packagesToInstall: [{ name: 'test_package', version: '2.0.0' }],
        esClient: mockEsClient,
        spaceId: 'default',
        force: true,
        skipIfInstalled: true,
        backoffAfterAssetVerificationFailure: true,
      });

      expect(installPackageSpy).not.toHaveBeenCalled();
      expect((result as any).error).toBeInstanceOf(PackageInstallBackoffError);
    });

    it('installs the package once the back-off has expired', async () => {
      jest.spyOn(get, 'getInstallation').mockResolvedValue({
        latest_install_failed_attempts: [verificationFailure('2020-01-01T00:00:00.000Z')],
      } as any);

      await bulkInstallPackages({
        savedObjectsClient: mockSoClient,
        packagesToInstall: [{ name: 'test_package', version: '2.0.0' }],
        esClient: mockEsClient,
        spaceId: 'default',
        backoffAfterAssetVerificationFailure: true,
      });

      expect(installPackageSpy).toHaveBeenCalledTimes(1);
    });

    it('does not back off when the option is not set (install API)', async () => {
      const getInstallationSpy = jest.spyOn(get, 'getInstallation').mockResolvedValue({
        latest_install_failed_attempts: [verificationFailure(new Date().toISOString())],
      } as any);

      await bulkInstallPackages({
        savedObjectsClient: mockSoClient,
        packagesToInstall: [{ name: 'test_package', version: '2.0.0' }],
        esClient: mockEsClient,
        spaceId: 'default',
        skipAssetVerification: true,
      });

      expect(getInstallationSpy).not.toHaveBeenCalled();
      expect(installPackageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ skipAssetVerification: true })
      );
    });
  });
});
