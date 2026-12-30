/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  createCallApmApiV2,
  type APMClientV2,
  type AutoAbortedAPMClientV2,
  type APIReturnType,
} from './src/create_call_apm_api';
export { routeDefinitions } from './src/routes';
export type { SharedAPMRouteRepository } from './src/routes';
export type * from './src/routes/historical_data';
export type * from './src/routes/suggestions';
export type * from './src/routes/agent_keys';
export type * from './src/routes/traces';
export type * from './src/routes/span_links';
export type * from './src/routes/observability_overview';
export type * from './src/routes/agent_explorer';
export type * from './src/routes/alerts';
export type * from './src/routes/assistant_functions';
export type * from './src/routes/correlations';
export type * from './src/routes/custom_dashboards';
export type * from './src/routes/dependencies';
export type * from './src/routes/transactions';
export type * from './src/routes/services';
export type * from './src/routes/service_map';
export {
  MAX_CONNECTION_RESOURCES,
  MAX_DEPENDENCY_SERVICE_NAMES,
  MAX_GROUP_EDGE_CONNECTIONS,
  MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION,
  MAX_RESOURCE_LENGTH,
} from './src/routes/service_map';
export type * from './src/routes/errors';
export { MAX_UNPROCESSED_OTEL_ERRORS } from './src/routes/errors';
export type * from './src/routes/infrastructure';
export type * from './src/routes/environments';
export type * from './src/routes/event_metadata';
export type * from './src/routes/fallback_to_transactions';
export type * from './src/routes/latency_distribution';
export type * from './src/routes/metrics';
export type * from './src/routes/profiling';
export type * from './src/routes/service_groups';
export type * from './src/routes/time_range_metadata';
export type * from './src/routes/custom_links';
export type * from './src/routes/anomaly_detection';
export type * from './src/routes/mobile';
export type * from './src/routes/mobile_errors';
export type * from './src/routes/mobile_crashes';
export type * from './src/routes/fleet';
export type * from './src/routes/storage_explorer';
export type * from './src/routes/source_maps';
export type * from './src/routes/agent_configuration';
export type * from './src/routes/tail_sampling';
export {
  MAX_TAIL_SAMPLING_POLICY_NAME_LENGTH,
  TAIL_SAMPLING_PROCESSOR,
} from './src/routes/tail_sampling';
export { sourceMapSchema } from './src/routes/source_maps';
export { filterOptionsSchema, payloadSchema } from './src/routes/custom_links';
export {
  MAX_KUERY_LENGTH,
  rangeSchema,
  kuerySchema,
  probabilitySchema,
  offsetSchema,
  serviceTransactionDataSourceSchema,
  transactionDataSourceSchema,
  filtersSchema,
} from './src/default_api_types';
export { MAX_SERVICE_NAME_LENGTH } from './src/constants';
