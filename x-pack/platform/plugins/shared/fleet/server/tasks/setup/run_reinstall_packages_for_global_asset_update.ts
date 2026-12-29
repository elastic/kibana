/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import apm from 'elastic-apm-node';
import type { Logger } from '@kbn/logging';
import pMap from 'p-map';

import { appContextService } from '../../services';
import { MAX_CONCURRENT_EPM_PACKAGES_INSTALLATIONS } from '../../constants';
import { ConcurrentInstallOperationError } from '../../errors';
import {
  getInstallations,
  isInstallationInProgress,
  reinstallPackageForInstallation,
} from '../../services/epm/packages';

interface RunReinstallPackagesParams {
  signal: AbortSignal;
  logger: Logger;
  globalAssetsChangedAt?: number;
}

/**
 * Reinstalls packages that predate a Fleet global asset update and skips installations in progress.
 */
export async function runReinstallPackagesForGlobalAssetUpdate({
  signal,
  logger,
  globalAssetsChangedAt,
}: RunReinstallPackagesParams): Promise<void> {
  const soClient = appContextService.getInternalUserSOClientWithoutSpaceExtension();
  const esClient = appContextService.getInternalUserESClient();

  const config = appContextService.getConfig();
  const maxConcurrency =
    config?.startupOptimization?.maxConcurrentPackageOperations ??
    MAX_CONCURRENT_EPM_PACKAGES_INSTALLATIONS;

  logger.info('Starting package reinstallation after global Fleet asset update');

  const installedPackages = await getInstallations(soClient);
  const inProgressNames: string[] = [];
  const installations = installedPackages.saved_objects.filter((installation) => {
    const { name, install_started_at: installStartedAt } = installation.attributes;
    if (
      globalAssetsChangedAt !== undefined &&
      Date.parse(installStartedAt) >= globalAssetsChangedAt
    ) {
      return false;
    }
    if (isInstallationInProgress(installation)) {
      inProgressNames.push(name);
      return false;
    }
    return true;
  });

  if (inProgressNames.length > 0) {
    logger.debug(
      `Skipping reinstallation of packages with an installation in progress: ${inProgressNames.join(
        ', '
      )}`
    );
  }

  if (installations.length === 0) {
    logger.debug('No packages require reinstallation after the global Fleet asset update');
    return;
  }

  logger.info(`Reinstalling ${installations.length} packages after global asset changes`);

  let successCount = 0;
  let errorCount = 0;

  await pMap(
    installations,
    async ({ attributes: installation, version }) => {
      if (signal.aborted) {
        return;
      }

      try {
        if (version === undefined) {
          throw new Error(
            `Installation saved object for ${installation.name} is missing its version`
          );
        }
        const result = await reinstallPackageForInstallation({
          soClient,
          esClient,
          installation,
          expectedInstallationVersion: version,
        });
        if (result.error) {
          throw result.error;
        }
        successCount++;
        logger.debug(`Successfully reinstalled package ${installation.name}`);
      } catch (err) {
        if (err instanceof ConcurrentInstallOperationError) {
          logger.debug(`Skipping reinstallation of ${installation.name}: ${err.message}`);
          return;
        }
        errorCount++;
        const message = err instanceof Error ? err.message : String(err);
        apm.captureError(err instanceof Error ? err : message);
        logger.error(
          `Package needs to be manually reinstalled ${installation.name} after installing Fleet global assets: ${message}`
        );
      }
    },
    { concurrency: maxConcurrency }
  );

  if (signal.aborted) {
    logger.warn('Package reinstallation was aborted');
    return;
  }

  logger.info(
    `Completed package reinstallation after global asset update: ${successCount} succeeded, ${errorCount} failed`
  );
}
