/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';

import { PRECONFIGURATION_LATEST_KEYWORD } from '../../../common/constants';
import { appContextService } from '../../services/app_context';
import { ensurePreconfiguredPackages } from '../../services/preconfiguration';
import { setupUpgradeManagedPackagePolicies } from '../../services/setup/managed_package_policies';
import { _runSetupWithLock, getPreconfiguredAndAutoUpdatePackages } from '../../services/setup';
import { throwIfAborted } from '../utils';

/**
 * Upgrades the packages that track `latest` (from the Kibana config, and the installed
 * auto-update packages) when the registry has a newer version, as Fleet setup does.
 */
export async function runUpgradeLatestPackages({
  signal,
  logger,
}: {
  signal: AbortSignal;
  logger: Logger;
}): Promise<void> {
  const soClient = appContextService.getInternalUserSOClientWithoutSpaceExtension();
  const esClient = appContextService.getInternalUserESClient();

  // Take the setup lock so this never runs alongside Fleet setup on another Kibana instance
  await _runSetupWithLock(async () => {
    const latestPackages = (await getPreconfiguredAndAutoUpdatePackages(soClient)).filter(
      ({ version }) => version === PRECONFIGURATION_LATEST_KEYWORD
    );
    if (latestPackages.length === 0) {
      logger.debug('No packages track the latest version');
      return;
    }

    throwIfAborted(signal);

    const { fulfilledPackages } = await ensurePreconfiguredPackages(
      soClient,
      esClient,
      latestPackages,
      DEFAULT_SPACE_ID
    );

    const upgradedPackages = fulfilledPackages.filter(
      ({ result }) => result.status === 'installed'
    );
    if (upgradedPackages.length === 0) {
      logger.debug('Packages that track the latest version are up to date');
      return;
    }

    logger.info(
      `Upgraded packages that track the latest version: ${upgradedPackages
        .map(({ name, version }) => `${name}-${version}`)
        .join(', ')}`
    );

    throwIfAborted(signal);

    await setupUpgradeManagedPackagePolicies(soClient);
  });
}
