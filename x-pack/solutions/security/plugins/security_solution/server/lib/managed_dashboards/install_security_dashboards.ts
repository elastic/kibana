/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsImporter, Logger } from '@kbn/core/server';
import type { ProductFeatureKeyType } from '@kbn/security-solution-features/keys';

import { getSecurityManagedDashboardId } from '../../../common/managed_dashboards';
import { ensurePatternFormat } from '../../../common/utils/sourcerer';
import type { ManagedDashboardDefinition } from './assets';
import { SECURITY_MANAGED_DASHBOARDS } from './assets';
import {
  ALERTS_INDEX_PLACEHOLDER,
  EVENTS_INDEX_PLACEHOLDER,
  THREAT_INDEX_PLACEHOLDER,
} from './assets/dashboard';
import { installManagedAssets } from './install_managed_assets';

export interface InstallSecurityDashboardsParams {
  savedObjectsImporter: ISavedObjectsImporter;
  logger: Logger;
  spaceId: string;
  alertsIndex: string;
  eventsIndexPatterns: readonly string[];
  threatIndexPatterns: readonly string[];
  isProductFeatureEnabled: (key: ProductFeatureKeyType) => boolean;
  definitions?: readonly ManagedDashboardDefinition[];
}

/**
 * Installs the `[Elastic Security]` dashboards available in the current tier into a space, with
 * their index patterns resolved for that space. Returns the ids of the installed dashboards.
 */
export const installSecurityDashboards = async ({
  savedObjectsImporter,
  logger,
  spaceId,
  alertsIndex,
  eventsIndexPatterns,
  threatIndexPatterns,
  isProductFeatureEnabled,
  definitions = SECURITY_MANAGED_DASHBOARDS,
}: InstallSecurityDashboardsParams): Promise<string[]> => {
  const available = definitions.filter(({ productFeatureKey }) =>
    isProductFeatureEnabled(productFeatureKey)
  );

  if (available.length === 0) {
    return [];
  }

  await installManagedAssets({
    savedObjectsImporter,
    logger,
    spaceId,
    assets: available.map(({ build }) => build()),
    placeholders: {
      [ALERTS_INDEX_PLACEHOLDER]: alertsIndex,
      [EVENTS_INDEX_PLACEHOLDER]: toEsqlIndexPattern(eventsIndexPatterns),
      [THREAT_INDEX_PLACEHOLDER]: toEsqlIndexPattern(threatIndexPatterns),
    },
  });

  return available.map(({ dashboard }) => getSecurityManagedDashboardId(dashboard, spaceId));
};

const toEsqlIndexPattern = (patterns: readonly string[]): string =>
  ensurePatternFormat([...patterns]).join(',');
