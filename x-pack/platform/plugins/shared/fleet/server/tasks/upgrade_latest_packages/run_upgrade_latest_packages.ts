/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, SavedObjectsClientContract, ElasticsearchClient } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';

import type { PreconfigurationError } from '../../../common/constants';
import { PRECONFIGURATION_LATEST_KEYWORD } from '../../../common/constants';
import { appContextService } from '../../services/app_context';
import { airGappedUtils } from '../../services/epm/airgapped';
import { ensurePreconfiguredPackages } from '../../services/preconfiguration';
import { setupUpgradeManagedPackagePolicies } from '../../services/setup/managed_package_policies';
import { runWithSetupLock, getPreconfiguredAndAutoUpdatePackages } from '../../services/setup';
import { throwIfAborted } from '../utils';

/**
 * Installs a newer version of each package that tracks `latest`, when the registry has one.
 * Returns the packages that failed to install.
 */
const upgradeLatestPackages = async ({
  soClient,
  esClient,
  logger,
  signal,
}: {
  soClient: SavedObjectsClientContract;
  esClient: ElasticsearchClient;
  logger: Logger;
  signal: AbortSignal;
}): Promise<PreconfigurationError[]> => {
  if (airGappedUtils().shouldSkipRegistryRequests) {
    // Without a registry, `latest` resolves to the bundled packages, which only change on restart
    logger.debug('Air-gapped without a registry: skipping the upgrade of latest packages');
    return [];
  }

  const latestPackages = (await getPreconfiguredAndAutoUpdatePackages(soClient)).filter(
    ({ version }) => version === PRECONFIGURATION_LATEST_KEYWORD
  );
  if (latestPackages.length === 0) {
    logger.debug('No packages track the latest version');
    return [];
  }

  // Installs can't be cancelled once started, so check right before starting them
  throwIfAborted(signal);

  const { fulfilledPackages, rejectedPackages } = await ensurePreconfiguredPackages(
    soClient,
    esClient,
    latestPackages,
    DEFAULT_SPACE_ID
  );

  const upgradedPackages = fulfilledPackages.filter(({ result }) => result.status === 'installed');
  if (upgradedPackages.length > 0) {
    logger.info(
      `Upgraded packages that track the latest version: ${upgradedPackages
        .map(({ name, version }) => `${name}-${version}`)
        .join(', ')}`
    );
  }

  return rejectedPackages;
};

/**
 * Upgrades the packages that track `latest` (from the Kibana config, and the installed
 * auto-update packages), then the managed package policies, as Fleet setup does.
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

  // The setup lock keeps this from running alongside startup setup or another run of this task.
  // POST /api/fleet/setup and reset_agent_policies don't take it, so a concurrent install is still possible; package
  // installs guard against that themselves
  const rejectedPackages = await runWithSetupLock(async () => {
    throwIfAborted(signal);
    const rejected = await upgradeLatestPackages({ soClient, esClient, logger, signal });

    // Also retries policy upgrades that were deferred or failed, which page loads used to retry
    throwIfAborted(signal);
    await setupUpgradeManagedPackagePolicies(soClient);

    return rejected;
  });

  if (rejectedPackages.length > 0) {
    // Fail the run so Task Manager reports it. The task still runs again at the next interval.
    throw new Error(
      `Failed to upgrade packages that track the latest version: ${rejectedPackages
        .map(({ package: pkg, error }) => `${pkg?.name}: ${error.message}`)
        .join('; ')}`
    );
  }
}
