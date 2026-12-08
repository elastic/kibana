/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ConcurrentInstallOperationError,
  PackageAssetsMissingDuringInstallError,
} from '../../../../../errors';
import type { EsAssetReference } from '../../../../../types';
import {
  getEsAssetRefKey,
  resolveAssetVerificationMode,
  verifyEsAssetsExist,
} from '../../verify_es_assets';
import { withPackageSpan } from '../../utils';
import { getInstallationObject } from '../../get';

import type { InstallContext } from '../_state_machine_package_install';

const formatAssets = (assets: EsAssetReference[]) =>
  assets.map((a) => `${a.type}/${a.id}`).join(', ');

export async function stepVerifyAssets(context: InstallContext) {
  const {
    logger,
    esClient,
    installedPkg,
    installType,
    skipAssetVerification,
    preInstallMissingEsRefs,
    installStartedAt,
    restartedRunningInstall,
    savedObjectsClient,
    packageInstallContext,
  } = context;

  let mode = resolveAssetVerificationMode({ skipAssetVerification, installType });
  if (mode === 'off') {
    logger.debug('stepVerifyAssets: asset verification is disabled, skipping');
    return;
  }

  const esReferences = context.esReferences ?? installedPkg?.attributes.installed_es ?? [];

  if (esReferences.length === 0) {
    logger.debug('stepVerifyAssets: no ES asset references to verify, skipping');
    return;
  }

  // Without a pre-install baseline (resume at verify_assets, or the pre-install check failed) stale
  // references of older package versions can't be told apart from assets lost by this install.
  if (!preInstallMissingEsRefs) {
    mode = 'warn';
  }

  const alreadyMissingRefs: EsAssetReference[] = [];
  const refsToVerify: EsAssetReference[] = [];
  for (const ref of esReferences) {
    if (preInstallMissingEsRefs?.has(getEsAssetRefKey(ref))) {
      alreadyMissingRefs.push(ref);
    } else {
      refsToVerify.push(ref);
    }
  }

  const [missingDuringInstall, stillMissingFromBefore] = await withPackageSpan(
    'Verify ES assets',
    () =>
      Promise.all([
        verifyEsAssetsExist(esClient, refsToVerify, logger),
        // Assets that were missing before the install are re-checked once and only reported.
        verifyEsAssetsExist(esClient, alreadyMissingRefs, logger, { maxAttempts: 1 }),
      ])
  );

  if (stillMissingFromBefore.length > 0) {
    logger.warn(
      `stepVerifyAssets: ${
        stillMissingFromBefore.length
      } ES asset(s) were already missing before the installation and are still missing: ${formatAssets(
        stillMissingFromBefore
      )}`
    );
  }

  if (missingDuringInstall.length > 0) {
    // Another installation of the same package (e.g. a concurrent Fleet setup run with force)
    // restarted this one and may have deleted assets it created. Stop this installation without
    // failing it or rolling it back: the newer one owns the installation saved object, and saving
    // this one's state in update_so would overwrite it.
    if (await wasRestartedByAnotherInstall()) {
      // updateLatestExecutedState doesn't save the state of a ConcurrentInstallOperationError, so
      // this install doesn't write its state over the newer one's.
      const { name, version } = packageInstallContext.packageInfo;
      throw new ConcurrentInstallOperationError(
        `Concurrent installation or upgrade of ${name}-${version} detected: another installation started while this one was running, stopping this one. ES asset(s) missing: ${formatAssets(
          missingDuringInstall
        )}`
      );
    }
    // This installation restarted one whose saved object was still `installing`. If that one is
    // still running, it may have deleted assets this one created before it stopped. It may also
    // have been interrupted (e.g. by a Kibana restart), which can't be told apart here, so only warn.
    // one created before it stopped.
    if (mode === 'enforce' && restartedRunningInstall) {
      logger.warn(
        'stepVerifyAssets: this installation restarted one that was still in progress (a concurrent installation, or one interrupted by a Kibana restart), only reporting missing assets'
      );
      mode = 'warn';
    }
    if (mode === 'enforce') {
      throw new PackageAssetsMissingDuringInstallError(missingDuringInstall);
    }
    logger.warn(
      `stepVerifyAssets: ${
        missingDuringInstall.length
      } ES asset(s) missing after installation: ${formatAssets(missingDuringInstall)}`
    );
    return;
  }

  logger.debug(`stepVerifyAssets: ${refsToVerify.length} ES asset(s) verified successfully`);

  async function wasRestartedByAnotherInstall(): Promise<boolean> {
    if (!installStartedAt || !savedObjectsClient) {
      return false;
    }
    try {
      const installation = await getInstallationObject({
        savedObjectsClient,
        pkgName: packageInstallContext.packageInfo.name,
      });
      return (
        !!installation?.attributes.install_started_at &&
        installation.attributes.install_started_at !== installStartedAt
      );
    } catch (err) {
      logger.warn(`stepVerifyAssets: failed to read the installation: ${err.message}`);
      return false;
    }
  }
}
