/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';

import { PACKAGES_SAVED_OBJECT_TYPE } from '../../../../../constants';

import { auditLoggingService } from '../../../../audit_logging';
import { ConcurrentInstallOperationError } from '../../../../../errors';

import type { InstallContext } from '../_state_machine_package_install';
import { withPackageSpan } from '../../utils';

// Function invoked after each transition
export const updateLatestExecutedState = async (context: InstallContext) => {
  const {
    logger,
    savedObjectsClient,
    packageInstallContext,
    latestExecutedState,
    latestExecutionError,
  } = context;
  const { packageInfo } = packageInstallContext;
  const { name: pkgName } = packageInfo;

  try {
    // if there is no error avoid updating the SO as the call adds ~1s to install time
    // also don't save it if the error is of type ConcurrentInstallOperationError: another
    // installation owns the saved object
    if (
      !latestExecutedState?.error ||
      latestExecutionError instanceof ConcurrentInstallOperationError
    )
      return;

    auditLoggingService.writeCustomSoAuditLog({
      action: 'update',
      id: pkgName,
      name: pkgName,
      savedObjectType: PACKAGES_SAVED_OBJECT_TYPE,
    });
    return await withPackageSpan('Update latest executed state', () =>
      savedObjectsClient.update(PACKAGES_SAVED_OBJECT_TYPE, pkgName, {
        latest_executed_state: latestExecutedState,
      })
    );
  } catch (err) {
    if (!SavedObjectsErrorHelpers.isNotFoundError(err)) {
      logger.error(`Failed to update SO with latest executed state: ${err}`);
    }
  }
};

export const cleanupLatestExecutedState = async (context: InstallContext) => {
  const { logger, savedObjectsClient, packageInstallContext } = context;
  const { packageInfo } = packageInstallContext;
  const { name: pkgName } = packageInfo;

  try {
    auditLoggingService.writeCustomSoAuditLog({
      action: 'update',
      id: pkgName,
      name: pkgName,
      savedObjectType: PACKAGES_SAVED_OBJECT_TYPE,
    });
    logger.debug(`Cleaning up latest executed state`);
    return await withPackageSpan('Clean up latest executed state', () =>
      savedObjectsClient.update(PACKAGES_SAVED_OBJECT_TYPE, pkgName, {
        latest_executed_state: {},
      })
    );
  } catch (err) {
    logger.error(`Failed to clean up latest executed state: ${err}`);
  }
};
