/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  routeDefinitions,
  type ServiceMapRouteResponse,
  type ServiceMapServiceBadgesResponse,
  type ServiceMapServiceDependencyInfoResponse,
  type ConnectionTransactionsResponse,
  type ConnectionFailedCallsResponse,
  type ServiceMapGroupEdgeResponse,
} from '@kbn/apm-api-shared';
import { apmServiceGroupMaxNumberOfServices } from '@kbn/observability-plugin/common';
import type { BoolQuery } from '@kbn/es-query';
import Boom from '@hapi/boom';
import { isActivePlatinumLicense } from '../../../common/license_check';
import { invalidLicenseMessage } from '../../../common/service_map/utils';
import { notifyFeatureUsage } from '../../feature';
import { getApmAlertsClient } from '../../lib/helpers/get_apm_alerts_client';
import { getApmEventClient } from '../../lib/helpers/get_apm_event_client';
import { getApmSloClient } from '../../lib/helpers/get_apm_slo_client';
import { getMlClient } from '../../lib/helpers/get_ml_client';
import { isServiceMapGroupingEnabled } from '../../lib/helpers/is_service_map_grouping_enabled';
import { getSearchTransactionsEvents } from '../../lib/helpers/transactions';
import { createApmServerRoute } from '../apm_routes/create_apm_server_route';
import { getServiceGroup } from '../service_groups/get_service_group';
import { getServiceGroups } from '../service_groups/get_service_groups';
import type { ServiceMapGroupingOptions } from './get_service_map';
import { getServiceMap } from './get_service_map';
import type { ServiceStatsSource } from './get_enhanced_service_stats';
import { getServiceMapDependencyNodeInfo } from './get_service_map_dependency_node_info';
import { getServiceMapServiceBadges } from './get_service_map_service_badges';
import { getConnectionTransactions } from './get_connection_transactions';
import { getConnectionFailedCalls } from './get_connection_failed_calls';
import { getServiceMapGroupEdge } from './get_service_map_group_edge';
import type { APMRouteHandlerResources } from '../apm_routes/register_apm_server_routes';

/** The service map requires the feature to be enabled and a platinum license. */
async function assertServiceMapAccess({
  config,
  context,
}: Pick<APMRouteHandlerResources, 'config' | 'context'>): Promise<
  Awaited<APMRouteHandlerResources['context']['licensing']>
> {
  if (!config.serviceMapEnabled) {
    throw Boom.notFound();
  }
  const licensingContext = await context.licensing;
  if (!isActivePlatinumLicense(licensingContext.license)) {
    throw Boom.forbidden(invalidLicenseMessage);
  }
  return licensingContext;
}

/** With service map grouping enabled the client must send the data source, as the service inventory does. */
function getDocumentSource({
  documentType,
  rollupInterval,
  useDurationSummary,
}: Partial<ServiceStatsSource>): ServiceStatsSource {
  if (!documentType || !rollupInterval) {
    throw Boom.badRequest(
      '`documentType` and `rollupInterval` are required when service map grouping is enabled'
    );
  }
  return { documentType, rollupInterval, useDurationSummary: useDurationSummary ?? false };
}

const serviceMapRoute = createApmServerRoute({
  endpoint: routeDefinitions.serviceMap.serviceMap.endpoint,
  params: routeDefinitions.serviceMap.serviceMap.params,
  security: { authz: { requiredPrivileges: ['apm'] } },
  handler: async (resources): Promise<ServiceMapRouteResponse> => {
    const { config, context, params, logger } = resources;
    const licensingContext = await assertServiceMapAccess(resources);

    notifyFeatureUsage({
      licensingPlugin: licensingContext,
      featureName: 'serviceMaps',
    });

    const {
      query: {
        serviceName,
        serviceGroup: serviceGroupId,
        environment,
        start,
        end,
        kuery,
        esQuery,
        documentType,
        rollupInterval,
        useDurationSummary,
      },
    } = params;

    const {
      savedObjects: { client: savedObjectsClient },
      uiSettings: { client: uiSettingsClient },
    } = await context.core;

    const [mlClient, apmEventClient, serviceGroup, maxNumberOfServices, groupingEnabled] =
      await Promise.all([
        getMlClient(resources),
        getApmEventClient(resources),
        serviceGroupId
          ? getServiceGroup({
              savedObjectsClient,
              serviceGroupId,
            })
          : Promise.resolve(null),
        uiSettingsClient.get<number>(apmServiceGroupMaxNumberOfServices),
        isServiceMapGroupingEnabled({ context }),
      ]);

    // Before any search, so a request with the flag on but without a source fails fast
    const grouping: ServiceMapGroupingOptions = groupingEnabled
      ? {
          enabled: true,
          source: getDocumentSource({ documentType, rollupInterval, useDurationSummary }),
        }
      : { enabled: false };

    const serviceMapLogger = logger.get('serviceMap');

    // Saved-group matching is only for the full map. A service group's own map skips it.
    // A failed SO lookup leaves the map without saved-group labels (still loads).
    const [savedServiceGroups, searchAggregatedTransactions] = await Promise.all([
      grouping.enabled && !serviceName && !serviceGroupId
        ? getServiceGroups({ savedObjectsClient }).catch((error): [] => {
            serviceMapLogger.debug(`Unable to retrieve saved service groups for service maps.`, {
              error,
            });
            return [];
          })
        : Promise.resolve([]),
      getSearchTransactionsEvents({
        apmEventClient,
        config,
        start,
        end,
        kuery,
      }),
    ]);

    return getServiceMap({
      mlClient,
      config,
      apmEventClient,
      serviceName,
      environment,
      searchAggregatedTransactions,
      logger: serviceMapLogger,
      start,
      end,
      maxNumberOfServices,
      serviceGroupKuery: serviceGroup?.kuery,
      savedServiceGroups,
      kuery,
      esQuery: esQuery as { bool: BoolQuery } | undefined,
      grouping,
    });
  },
});

const serviceMapDependencyNodeRoute = createApmServerRoute({
  endpoint: routeDefinitions.serviceMap.dependencyNode.endpoint,
  params: routeDefinitions.serviceMap.dependencyNode.params,
  security: { authz: { requiredPrivileges: ['apm'] } },
  handler: async (resources): Promise<ServiceMapServiceDependencyInfoResponse> => {
    const { params } = resources;

    await assertServiceMapAccess(resources);
    const apmEventClient = await getApmEventClient(resources);

    const {
      query: {
        dependencies,
        sourceServiceName,
        serviceNames,
        environment,
        start,
        end,
        offset,
        latencyAggregationType,
      },
    } = params;

    return getServiceMapDependencyNodeInfo({
      apmEventClient,
      sourceServiceName,
      serviceNames,
      dependencies,
      start,
      end,
      environment,
      offset,
      latencyAggregationType,
    });
  },
});

const serviceMapServiceBadgesRoute = createApmServerRoute({
  endpoint: routeDefinitions.serviceMap.serviceBadges.endpoint,
  params: routeDefinitions.serviceMap.serviceBadges.params,
  security: { authz: { requiredPrivileges: ['apm'] } },
  handler: async (resources): Promise<ServiceMapServiceBadgesResponse> => {
    const { params } = resources;

    await assertServiceMapAccess(resources);

    const {
      query: { environment, start, end, kuery },
      body: { serviceNames },
    } = params;

    const [apmAlertsClient, sloClient] = await Promise.all([
      getApmAlertsClient(resources).catch((): undefined => undefined),
      getApmSloClient(resources),
    ]);

    return getServiceMapServiceBadges({
      serviceNames,
      environment,
      start,
      end,
      kuery,
      apmAlertsClient,
      sloClient,
    });
  },
});

const serviceMapConnectionTransactionsRoute = createApmServerRoute({
  endpoint: routeDefinitions.serviceMap.connectionTransactions.endpoint,
  params: routeDefinitions.serviceMap.connectionTransactions.params,
  security: { authz: { requiredPrivileges: ['apm'] } },
  handler: async (resources): Promise<ConnectionTransactionsResponse> => {
    const { params } = resources;

    await assertServiceMapAccess(resources);
    const apmEventClient = await getApmEventClient(resources);

    const {
      query: { sourceServiceName, targetServiceName, dependencies, environment, kuery, start, end },
    } = params;

    return getConnectionTransactions({
      apmEventClient,
      sourceServiceName,
      targetServiceName,
      dependencies,
      environment,
      kuery,
      start,
      end,
    });
  },
});

const serviceMapConnectionFailedCallsRoute = createApmServerRoute({
  endpoint: routeDefinitions.serviceMap.connectionFailedCalls.endpoint,
  params: routeDefinitions.serviceMap.connectionFailedCalls.params,
  security: { authz: { requiredPrivileges: ['apm'] } },
  handler: async (resources): Promise<ConnectionFailedCallsResponse> => {
    const { params } = resources;

    await assertServiceMapAccess(resources);
    const apmEventClient = await getApmEventClient(resources);

    const {
      query: { sourceServiceName, targetServiceName, dependencies, environment, kuery, start, end },
    } = params;

    return getConnectionFailedCalls({
      apmEventClient,
      sourceServiceName,
      targetServiceName,
      dependencies,
      environment,
      kuery,
      start,
      end,
    });
  },
});

const serviceMapGroupEdgeRoute = createApmServerRoute({
  endpoint: routeDefinitions.serviceMap.groupEdge.endpoint,
  params: routeDefinitions.serviceMap.groupEdge.params,
  security: { authz: { requiredPrivileges: ['apm'] } },
  handler: async (resources): Promise<ServiceMapGroupEdgeResponse> => {
    const { params } = resources;

    await assertServiceMapAccess(resources);
    const apmEventClient = await getApmEventClient(resources);

    const {
      query: { environment, start, end },
      body: { connections },
    } = params;

    return getServiceMapGroupEdge({
      apmEventClient,
      environment,
      start,
      end,
      connections,
    });
  },
});

export const serviceMapRouteRepository = {
  ...serviceMapRoute,
  ...serviceMapDependencyNodeRoute,
  ...serviceMapServiceBadgesRoute,
  ...serviceMapConnectionTransactionsRoute,
  ...serviceMapConnectionFailedCallsRoute,
  ...serviceMapGroupEdgeRoute,
};
