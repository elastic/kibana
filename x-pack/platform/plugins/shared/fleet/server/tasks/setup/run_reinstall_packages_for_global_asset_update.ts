/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import apm from 'elastic-apm-node';
import type { SavedObject } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import pMap from 'p-map';

import { appContextService } from '../../services';
import { MAX_CONCURRENT_EPM_PACKAGES_INSTALLATIONS } from '../../constants';
import { ConcurrentInstallOperationError } from '../../errors';
import type { Installation } from '../../types';
import {
  getInstallationObject,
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
    async (initialInstallation) => {
      const { name, install_started_at: installStartedAt } = initialInstallation.attributes;
      let currentInstallation: SavedObject<Installation> = initialInstallation;

      try {
        for (let attempt = 0; !signal.aborted; attempt++) {
          const { attributes: installation, version } = currentInstallation;
          if (version === undefined) {
            throw new Error(`Installation saved object for ${name} is missing its version`);
          }

          const { error } = await reinstallPackageForInstallation({
            soClient,
            esClient,
            installation,
            expectedInstallationVersion: version,
          }).catch((reinstallError) => {
            if (reinstallError instanceof ConcurrentInstallOperationError) {
              return { error: reinstallError };
            }
            throw reinstallError;
          });
          if (!error) {
            successCount++;
            logger.debug(`Successfully reinstalled package ${name}`);
            return;
          }
          if (!(error instanceof ConcurrentInstallOperationError)) {
            throw error;
          }
          if (signal.aborted) {
            return;
          }

          const latestInstallation = await getInstallationObject({
            savedObjectsClient: soClient,
            pkgName: name,
            failOnUnexpectedError: true,
          });
          if (
            !latestInstallation ||
            latestInstallation.attributes.install_started_at !== installStartedAt ||
            isInstallationInProgress(latestInstallation)
          ) {
            logger.debug(`Skipping reinstallation of ${name}: ${error.message}`);
            return;
          }

          // Metadata updates can change the saved-object version without starting an installation.
          if (attempt > 0 || latestInstallation.version === version) {
            throw error;
          }
          currentInstallation = latestInstallation;
        }
      } catch (err) {
        errorCount++;
        const message = err instanceof Error ? err.message : String(err);
        apm.captureError(err instanceof Error ? err : message);
        logger.error(
          `Package needs to be manually reinstalled ${name} after installing Fleet global assets: ${message}`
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
