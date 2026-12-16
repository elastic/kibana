/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InstallSecurityDashboardsReadyResult } from '../../../../../common/api/initialization';
import {
  INITIALIZATION_FLOW_INIT_SECURITY_DASHBOARDS,
  INITIALIZATION_FLOW_STATUS_READY,
} from '../../../../../common/api/initialization';
import { DEFAULT_INDEX_KEY, DEFAULT_THREAT_INDEX_KEY } from '../../../../../common/constants';
import { installSecurityDashboards } from '../../../managed_dashboards/install_security_dashboards';
import type {
  InitializationFlowContext,
  InitializationFlowDefinition,
  InitializationFlowResult,
} from '../../types';

type Payload = InstallSecurityDashboardsReadyResult['payload'];

/**
 * Installs the `[Elastic Security]` managed dashboards in the current space while the native
 * Dashboards experience is enabled. Every run overwrites them, so upgrades and changes to the
 * Security index settings are picked up, and deleted dashboards are reinstalled.
 */
export const initSecurityDashboardsFlow: InitializationFlowDefinition<Payload> = {
  id: INITIALIZATION_FLOW_INIT_SECURITY_DASHBOARDS,
  spaceAware: true,
  runFlow: async (
    context: InitializationFlowContext
  ): Promise<InitializationFlowResult<Payload>> => {
    const securityContext = await context.requestHandlerContext.securitySolution;

    if (!securityContext.getConfig().experimentalFeatures.nativeDashboardsEnabled) {
      return {
        status: INITIALIZATION_FLOW_STATUS_READY,
        payload: { install_status: 'skipped', dashboard_ids: [] },
      };
    }

    const spaceId = securityContext.getSpaceId();
    const uiSettingsClient = (await context.requestHandlerContext.core).uiSettings.client;
    const [eventsIndexPatterns, threatIndexPatterns] = await Promise.all([
      uiSettingsClient.get<string[]>(DEFAULT_INDEX_KEY),
      uiSettingsClient.get<string[]>(DEFAULT_THREAT_INDEX_KEY),
    ]);
    const productFeatureService = securityContext.getProductFeatureService();

    const dashboardIds = await installSecurityDashboards({
      savedObjectsImporter: securityContext.getInternalSavedObjectsImporter(),
      logger: context.logger,
      spaceId,
      alertsIndex: securityContext
        .getRuleDataService()
        .getResourceName(`security.alerts-${spaceId}`),
      eventsIndexPatterns,
      threatIndexPatterns,
      isProductFeatureEnabled: (key) => productFeatureService.isEnabled(key),
    });

    context.logger.info(
      `Security managed dashboards initialized in space "${spaceId}": [${dashboardIds.join(', ')}]`
    );

    return {
      status: INITIALIZATION_FLOW_STATUS_READY,
      payload: { install_status: 'installed', dashboard_ids: dashboardIds },
    };
  },
};
