/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semverGt from 'semver/functions/gt';
import semverLt from 'semver/functions/lt';
import type { SavedObject } from '@kbn/core/server';

import { ConcurrentInstallOperationError } from '../../../../../errors';
import { MAX_TIME_COMPLETE_INSTALL } from '../../../../../constants';

import { restartInstallation, createInstallation } from '../../install';

import type { InstallContext } from '../_state_machine_package_install';
import { withPackageSpan } from '../../utils';
import { getPackageDependencies } from '../../dependencies';
import type { Installation } from '../../../../../types';

export async function stepCreateRestartInstallation(context: InstallContext) {
  const {
    savedObjectsClient,
    logger,
    installSource,
    packageInstallContext,
    spaceId,
    force,
    verificationResult,
    installedPkg,
    installedAsDependencyOf,
  } = context;
  const { packageInfo } = packageInstallContext;
  const { name: pkgName, version: pkgVersion } = packageInfo;
  const dependencies = getPackageDependencies(packageInfo);
  // Recorded on the installation and kept in the context, so later steps can tell whether another
  // installation of the same package was started while this one was running.
  const installStartedAt = new Date().toISOString();
  let restartedRunningInstall = false;

  // if some installation already exists
  if (installedPkg) {
    let previousVersion: string | null | undefined;
    if (semverGt(pkgVersion, installedPkg.attributes.install_version)) {
      previousVersion = installedPkg.attributes.install_version;
    } else if (semverLt(pkgVersion, installedPkg.attributes.install_version)) {
      previousVersion = null;
    }
    logger.debug(`Package install - Install status ${installedPkg.attributes.install_status}`);

    // if the installation is currently running, don't try to install
    // instead, only return already installed assets
    if (isInstallationInProgress(installedPkg)) {
      // If this is a forced installation, ignore the timeout and restart the installation anyway
      logger.debug(`Package install - Installation is running and has not exceeded timeout`);

      if (force) {
        logger.debug(`Package install - Forced installation, restarting`);
        restartedRunningInstall = true;
        await withPackageSpan('Restarting installation with force flag', () =>
          restartInstallation({
            savedObjectsClient,
            pkgName,
            pkgVersion,
            installSource,
            verificationResult,
            previousVersion,
            installedAsDependencyOf,
            existingIsDependencyOf: installedPkg.attributes.is_dependency_of ?? [],
            dependencies,
            installStartedAt,
          })
        );
      } else {
        throw new ConcurrentInstallOperationError(
          `Concurrent installation or upgrade of ${pkgName || 'unknown'}-${
            pkgVersion || 'unknown'
          } detected, aborting.`
        );
      }
    } else {
      // if no installation is running, or the installation has been running longer than MAX_TIME_COMPLETE_INSTALL
      // (it might be stuck) update the saved object and proceed
      logger.debug(
        `Package install - no installation running or the installation has been running longer than ${MAX_TIME_COMPLETE_INSTALL}, restarting`
      );
      await withPackageSpan('Restarting installation', () =>
        restartInstallation({
          savedObjectsClient,
          pkgName,
          pkgVersion,
          installSource,
          verificationResult,
          previousVersion,
          installedAsDependencyOf,
          existingIsDependencyOf: installedPkg.attributes.is_dependency_of ?? [],
          dependencies,
          installStartedAt,
        })
      );
    }
  } else {
    logger.debug(`Package install - Create installation`);

    await withPackageSpan('Creating installation', () =>
      createInstallation({
        savedObjectsClient,
        packageInfo,
        installSource,
        spaceId,
        verificationResult,
        installedAsDependencyOf,
        dependencies,
        installStartedAt,
      })
    );
  }

  return { installStartedAt, restartedRunningInstall };
}

/**
 * Whether the installation saved object is `installing` and was started less than
 * MAX_TIME_COMPLETE_INSTALL ago. The installation may still be running, or may have been
 * interrupted (e.g. by a Kibana restart): the two can't be told apart.
 */
export function isInstallationInProgress(installedPkg: SavedObject<Installation>): boolean {
  return (
    installedPkg.attributes.install_status === 'installing' &&
    Date.now() - Date.parse(installedPkg.attributes.install_started_at) < MAX_TIME_COMPLETE_INSTALL
  );
}
