/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PackageAssetsMissingDuringInstallError } from '../../../../../errors';
import type { EsAssetReference } from '../../../../../types';
import {
  getEsAssetRefKey,
  resolveAssetVerificationMode,
  verifyEsAssetsExist,
} from '../../verify_es_assets';
import { withPackageSpan } from '../../utils';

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
}
