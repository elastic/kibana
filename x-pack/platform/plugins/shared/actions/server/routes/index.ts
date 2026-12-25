/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter } from '@kbn/core/server';
import type { UsageCounter } from '@kbn/usage-collection-plugin/server';
import type { KibanaRequest, Logger, CoreSetup } from '@kbn/core/server';
import { getAllConnectorsRoute } from './connector/get_all';
import { getAllConnectorsIncludingSystemRoute } from './connector/get_all_system';
import { connectorAuthStatusRoute } from './connector/auth_status';
import { listTypesRoute } from './connector/list_types';
import { listTypesWithSystemRoute } from './connector/list_types_system';
import { getConnectorIconRoute } from './connector/get_icon';
import { getConnectorSpecRoute } from './connector/get_spec';
import type { ILicenseState } from '../lib';
import type { ActionsRequestHandlerContext } from '../types';
import { createConnectorRoute } from './connector/create';
import { deleteConnectorRoute } from './connector/delete';
import { executeConnectorRoute } from './connector/execute';
import { getConnectorRoute } from './connector/get';
import { updateConnectorRoute } from './connector/update';
import { rotateInboundIngressRoute } from './connector/rotate_inbound_ingress';
import { getOAuthAccessToken } from './get_oauth_access_token';
import { oauthAuthorizeRoute } from './oauth_authorize';
import { oauthCallbackRoute, oauthCallbackScriptRoute } from './oauth_callback';
import { oauthDisconnectRoute } from './oauth_disconnect';
import { oauthCancelRoute } from './oauth_cancel';
import type { ActionsConfigurationUtilities } from '../actions_config';
import { getGlobalExecutionLogRoute } from './get_global_execution_logs';
import { getGlobalExecutionKPIRoute } from './get_global_execution_kpi';
import { connectorPublicKeysRoutes } from './connector_public_keys';
import { inboundEventsRoute } from './inbound_events';

import type { ActionsPluginsStart } from '../plugin';
import type { OAuthRateLimiter } from '../lib/oauth_rate_limiter';
import type { InboundEventsSetup } from '../inbound/setup_inbound_events';
import type { CatalogIconStore } from '../lib/connector_catalog';

export interface RouteOptions {
  getSpaceId?: (request: KibanaRequest) => string;
  router: IRouter<ActionsRequestHandlerContext>;
  licenseState: ILicenseState;
  actionsConfigUtils: ActionsConfigurationUtilities;
  usageCounter?: UsageCounter;
  logger: Logger;
  core: CoreSetup<ActionsPluginsStart>;
  oauthRateLimiter: OAuthRateLimiter;
  inboundEvents?: InboundEventsSetup;
  catalogIconStore: CatalogIconStore;
  whenCatalogReady: () => Promise<void>;
}

export function defineRoutes(opts: RouteOptions) {
  const {
    router,
    licenseState,
    actionsConfigUtils,
    logger,
    core,
    oauthRateLimiter,
    inboundEvents,
    catalogIconStore,
    whenCatalogReady,
  } = opts;

  if (actionsConfigUtils.isConnectorSigningKeysEnabled()) {
    connectorPublicKeysRoutes(opts);
  }
  createConnectorRoute(router, licenseState, actionsConfigUtils);
  deleteConnectorRoute(router, licenseState);
  getConnectorRoute(router, licenseState, actionsConfigUtils);
  getAllConnectorsRoute(router, licenseState, actionsConfigUtils);
  updateConnectorRoute(router, licenseState, actionsConfigUtils);
  listTypesRoute(router, licenseState);
  executeConnectorRoute(router, licenseState, actionsConfigUtils);
  getGlobalExecutionLogRoute(router, licenseState);
  getGlobalExecutionKPIRoute(router, licenseState);
  getOAuthAccessToken(router, licenseState, actionsConfigUtils);
  oauthAuthorizeRoute(router, licenseState, logger, core, oauthRateLimiter, actionsConfigUtils);
  oauthCallbackRoute(router, licenseState, actionsConfigUtils, logger, core, oauthRateLimiter);
  oauthCallbackScriptRoute(router);
  oauthDisconnectRoute(router, licenseState, logger, core, actionsConfigUtils);
  oauthCancelRoute(router, licenseState, logger, core);
  getAllConnectorsIncludingSystemRoute(router, licenseState, actionsConfigUtils);
  connectorAuthStatusRoute(router, licenseState);
  listTypesWithSystemRoute(router, licenseState);

  getConnectorSpecRoute(router, licenseState, actionsConfigUtils);
  getConnectorIconRoute(router, licenseState, catalogIconStore, whenCatalogReady);

  // Only register when `xpack.actions.inboundEvents.enabled` — absent when off (not 403).
  if (inboundEvents) {
    inboundEventsRoute({
      router,
      maxBodyBytes: inboundEvents.maxBodyBytes,
      inboundEventsClient: inboundEvents.client,
      getSpaceId: inboundEvents.getSpaceId,
      logger,
    });
    rotateInboundIngressRoute(router, licenseState);
  }
}
