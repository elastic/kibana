/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { serviceMapRoute } from './service_map';
import { serviceMapDependencyNodeRoute } from './dependency_node';
import { serviceMapServiceBadgesRoute } from './service_badges';
import { serviceMapConnectionTransactionsRoute } from './connection_transactions';
import { serviceMapConnectionFailedCallsRoute } from './connection_failed_calls';
import { serviceMapGroupEdgeRoute } from './group_edge';

export const serviceMapRouteDefinitions = {
  serviceMap: serviceMapRoute,
  dependencyNode: serviceMapDependencyNodeRoute,
  serviceBadges: serviceMapServiceBadgesRoute,
  connectionTransactions: serviceMapConnectionTransactionsRoute,
  connectionFailedCalls: serviceMapConnectionFailedCallsRoute,
  groupEdge: serviceMapGroupEdgeRoute,
};

export { MAX_CONNECTION_RESOURCES, MAX_RESOURCE_LENGTH } from './connection_params';
export { MAX_DEPENDENCY_SERVICE_NAMES } from './dependency_node';
export { MAX_GROUP_EDGE_CONNECTIONS, MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION } from './group_edge';
export type { ServiceMapRouteResponse } from './service_map';
export type { ServiceMapServiceDependencyInfoResponse } from './dependency_node';
export type { ServiceSloStatsResponse, ServiceMapServiceBadgesResponse } from './service_badges';
export type {
  ConnectionTransactionGroup,
  ConnectionTransactionsResponse,
} from './connection_transactions';
export type {
  FailedCallBucketType,
  FailedCallBucket,
  ConnectionFailedCallsResponse,
} from './connection_failed_calls';
export type {
  GroupEdgeConnectionStats,
  GroupEdgeSummary,
  ServiceMapGroupEdgeResponse,
} from './group_edge';
