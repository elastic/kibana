/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsImporter, Logger } from '@kbn/core/server';

import type { ManagedAssetTemplate } from '../../../../../managed_dashboards/install_managed_assets';
import { installManagedAssets } from '../../../../../managed_dashboards/install_managed_assets';
import sourceRuleMonitoringDashboard from './dashboard_rule_monitoring.json';
import sourceKibanaEventLogDataView from './data_view_kibana_event_log.json';

/**
 * Installs managed assets for monitoring rules and health of Detection Engine.
 */
export const installAssetsForRuleMonitoring = async (
  savedObjectsImporter: ISavedObjectsImporter,
  logger: Logger,
  currentSpaceId: string
): Promise<void> => {
  logger.debug('Installing assets for rule monitoring...');

  // The assets are marked as "managed: true" at the saved object level, so the UI shows them as
  // read-only. The shared "Managed" and "Security Solution" tags are installed alongside them.
  await installManagedAssets({
    savedObjectsImporter,
    logger,
    spaceId: currentSpaceId,
    assets: [
      sourceKibanaEventLogDataView as ManagedAssetTemplate,
      sourceRuleMonitoringDashboard as ManagedAssetTemplate,
    ],
  });

  logger.debug('Assets for rule monitoring installed');
};
