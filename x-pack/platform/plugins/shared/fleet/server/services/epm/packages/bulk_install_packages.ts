/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ElasticsearchClient,
  SavedObjectsClientContract,
  KibanaRequest,
} from '@kbn/core/server';

import pLimit from 'p-limit';
import { uniqBy } from 'lodash';

import { appContextService } from '../../app_context';
import * as Registry from '../registry';

import type { InstallResult } from '../../../types';
import { PackageInstallBackoffError } from '../../../errors';

import { installPackage, isPackageVersionOrLaterInstalled } from './install';
import { getInstallation } from './get';
import { getAssetVerificationBackoffUntil } from './install_errors_helpers';
import type { BulkInstallResponse, IBulkInstallPackageError } from './install';

interface BulkInstallPackagesParams {
  savedObjectsClient: SavedObjectsClientContract;
  packagesToInstall: Array<
    | string
    | { name: string; version?: string; prerelease?: boolean; skipDataStreamRollover?: boolean }
  >;
  esClient: ElasticsearchClient;
  force?: boolean;
  allowOutdatedVersion?: boolean;
  spaceId: string;
  preferredSource?: 'registry' | 'bundled';
  prerelease?: boolean;
  request?: KibanaRequest;
  skipIfInstalled?: boolean;
  checkBreakingChanges?: boolean;
  acknowledgeBreakingChanges?: boolean;
  /**
   * Skip packages whose latest install attempts of the same version failed asset verification, with
   * an exponential back-off. Used by Fleet setup, which retries failed installs on every run.
   */
  backoffAfterAssetVerificationFailure?: boolean;
  skipAssetVerification?: boolean;
}

export async function bulkInstallPackages({
  savedObjectsClient,
  packagesToInstall,
  esClient,
  spaceId,
  force,
  allowOutdatedVersion,
  prerelease,
  request,
  skipIfInstalled,
  checkBreakingChanges,
  acknowledgeBreakingChanges,
  backoffAfterAssetVerificationFailure,
  skipAssetVerification,
}: BulkInstallPackagesParams): Promise<BulkInstallResponse[]> {
  const logger = appContextService.getLogger();

  const uniquePackages = uniqBy(packagesToInstall, (pkg) => {
    if (typeof pkg === 'string') {
      return pkg;
    }

    return pkg.name;
  });

  const limiter = pLimit(10);

  const packagesResults = await Promise.allSettled(
    uniquePackages.map(async (pkg) => {
      return limiter(async () => {
        if (typeof pkg === 'string') {
          return Registry.fetchFindLatestPackageOrThrow(pkg, {
            prerelease,
          }).then((pkgRes) => ({
            name: pkgRes.name,
            version: pkgRes.version,
            prerelease: undefined,
            skipDataStreamRollover: undefined,
          }));
        }
        if (pkg.version !== undefined) {
          return Promise.resolve(
            pkg as {
              name: string;
              version: string;
              prerelease?: boolean;
              skipDataStreamRollover?: boolean;
            }
          );
        }

        return Registry.fetchFindLatestPackageOrThrow(pkg.name, {
          prerelease: prerelease || pkg.prerelease,
        }).then((pkgRes) => ({
          name: pkgRes.name,
          version: pkgRes.version,
          prerelease: pkg.prerelease,
          skipDataStreamRollover: pkg.skipDataStreamRollover,
        }));
      });
    })
  );

  logger.debug(
    `kicking off bulk install of ${packagesToInstall
      .map((pkg) => (typeof pkg === 'string' ? pkg : pkg.name))
      .join(', ')}`
  );

  const bulkInstallResults = await Promise.allSettled(
    packagesResults.map(async (result, index) => {
      const packageName = getNameFromPackagesToInstall(packagesToInstall, index);

      if (result.status === 'rejected') {
        return { name: packageName, error: result.reason };
      }

      const pkgKeyProps = result.value;
      if (!force || skipIfInstalled) {
        const installedPackageResult = await isPackageVersionOrLaterInstalled({
          savedObjectsClient,
          pkgName: pkgKeyProps.name,
          pkgVersion: pkgKeyProps.version,
        });

        if (installedPackageResult) {
          const {
            name,
            version,
            installed_es: installedEs,
            installed_kibana: installedKibana,
          } = installedPackageResult.package;
          return {
            name,
            version,
            result: {
              assets: [...installedEs, ...installedKibana],
              status: 'already_installed',
              installType: 'unknown',
            } as InstallResult,
          };
        }
      }

      if (backoffAfterAssetVerificationFailure) {
        const installation = await getInstallation({
          savedObjectsClient,
          pkgName: pkgKeyProps.name,
        });
        const backoffUntil = getAssetVerificationBackoffUntil(
          pkgKeyProps.version,
          installation?.latest_install_failed_attempts
        );
        if (backoffUntil && backoffUntil.getTime() > Date.now()) {
          return {
            name: packageName,
            error: new PackageInstallBackoffError(
              `Skipping install of ${pkgKeyProps.name}-${
                pkgKeyProps.version
              } until ${backoffUntil.toISOString()}: the latest attempts failed asset verification. Install it with the install API to retry now.`
            ),
          };
        }
      }

      const pkgkey = Registry.pkgToPkgKey(pkgKeyProps);

      const installResult = await installPackage({
        savedObjectsClient,
        esClient,
        pkgkey,
        installSource: 'registry',
        spaceId,
        force,
        allowOutdatedVersion,
        prerelease: prerelease || ('prerelease' in pkgKeyProps && pkgKeyProps.prerelease),
        request,
        skipDataStreamRollover: pkgKeyProps.skipDataStreamRollover,
        checkBreakingChanges,
        acknowledgeBreakingChanges,
        skipAssetVerification,
      });

      if (installResult.error) {
        return {
          name: packageName,
          error: installResult.error,
          installType: installResult.installType,
        };
      }

      const { pkgName, ...restOfInstallResult } = installResult;

      return {
        name: packageName,
        version: pkgKeyProps.version,
        result: restOfInstallResult,
      };
    })
  );

  return bulkInstallResults.map((result, index) => {
    const packageName = getNameFromPackagesToInstall(packagesToInstall, index);
    if (result.status === 'fulfilled') {
      if (result.value && result.value.error) {
        return {
          name: packageName,
          error: result.value.error,
          installType: result.value.installType,
        };
      } else {
        return result.value;
      }
    } else {
      return { name: packageName, error: result.reason };
    }
  });
}

export function isBulkInstallError(
  installResponse: any
): installResponse is IBulkInstallPackageError {
  return 'error' in installResponse && installResponse.error instanceof Error;
}

function getNameFromPackagesToInstall(
  packagesToInstall: BulkInstallPackagesParams['packagesToInstall'],
  index: number
) {
  const entry = packagesToInstall[index];
  if (typeof entry === 'string') return entry;
  return entry.name;
}
