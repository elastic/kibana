/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semverGt from 'semver/functions/gt';
import semverLt from 'semver/functions/lt';
import type { SavedObject } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';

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
    expectedInstallationVersion,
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
  const restartedRunningInstall = installedPkg ? isInstallationInProgress(installedPkg) : false;
  const concurrentInstallMessage = `Concurrent installation or upgrade of ${pkgName || 'unknown'}-${
    pkgVersion || 'unknown'
  } detected, aborting.`;

  if (
    (expectedInstallationVersion !== undefined &&
      installedPkg?.version !== expectedInstallationVersion) ||
    (restartedRunningInstall && (!force || expectedInstallationVersion !== undefined))
  ) {
    throw new ConcurrentInstallOperationError(concurrentInstallMessage);
  }

  // if some installation already exists
  if (installedPkg) {
    let previousVersion: string | null | undefined;
    if (semverGt(pkgVersion, installedPkg.attributes.install_version)) {
      previousVersion = installedPkg.attributes.install_version;
    } else if (semverLt(pkgVersion, installedPkg.attributes.install_version)) {
      previousVersion = null;
    }
    logger.debug(`Package install - Install status ${installedPkg.attributes.install_status}`);

    if (restartedRunningInstall) {
      logger.debug('Package install - Forced restart of an installation in progress');
    } else {
      logger.debug(
        `Package install - no installation running or the installation has been running longer than ${MAX_TIME_COMPLETE_INSTALL}, restarting`
      );
    }
    try {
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
          expectedInstallationVersion,
        })
      );
    } catch (error) {
      if (
        expectedInstallationVersion !== undefined &&
        (SavedObjectsErrorHelpers.isConflictError(error) ||
          SavedObjectsErrorHelpers.isNotFoundError(error))
      ) {
        throw new ConcurrentInstallOperationError(concurrentInstallMessage);
      }
      throw error;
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
