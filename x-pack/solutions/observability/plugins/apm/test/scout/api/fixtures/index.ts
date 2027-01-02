/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest as baseApiTest, mergeTests } from '@kbn/scout-oblt';
import { synthtraceFixture } from '@kbn/scout-synthtrace';

export const apiTest = mergeTests(baseApiTest, synthtraceFixture);

export { testData } from '../../shared';
export {
  COMMON_HEADERS,
  SERVICE_GROUPING_MIN_SERVICES,
  SERVICE_MAP_STATS_BACKEND,
  SERVICE_MAP_STATS_DATA,
  SERVICE_MAP_STATS_END_DATE,
  SERVICE_MAP_STATS_FRONTEND,
  SERVICE_MAP_STATS_START_DATE,
  SERVICE_MAP_STATS_WORKER,
} from './constants';
export {
  getServiceMapGroupingNamespace,
  SERVICE_MAP_GROUPING_ELSEWHERE,
  SERVICE_MAP_GROUPING_ELSEWHERE_KUBERNETES_NAMESPACE,
  SERVICE_MAP_GROUPING_ELSEWHERE_NAMESPACE,
  SERVICE_MAP_GROUPING_END_DATE,
  SERVICE_MAP_GROUPING_ENVIRONMENT,
  SERVICE_MAP_GROUPING_ENVIRONMENTS,
  SERVICE_MAP_GROUPING_GATEWAY,
  SERVICE_MAP_GROUPING_GATEWAY_KUBERNETES_NAMESPACE,
  SERVICE_MAP_GROUPING_IDLE,
  SERVICE_MAP_GROUPING_ISOLATED,
  SERVICE_MAP_GROUPING_NOT_CONNECTED,
  SERVICE_MAP_GROUPING_OTHER_ENVIRONMENT,
  SERVICE_MAP_GROUPING_PLATFORM,
  SERVICE_MAP_GROUPING_PLATFORM_NAMESPACE,
  SERVICE_MAP_GROUPING_SERVICES,
  SERVICE_MAP_GROUPING_SHARED,
  SERVICE_MAP_GROUPING_START_DATE,
  SERVICE_MAP_GROUPING_TEAM_KUBERNETES_NAMESPACES,
  SERVICE_MAP_GROUPING_TEAM_NAMESPACES,
  SERVICE_MAP_GROUPING_TEAMS,
  SERVICE_MAP_GROUPING_WITHOUT_KUBERNETES_NAMESPACE,
  SERVICE_MAP_GROUPING_WITHOUT_NAMESPACE,
} from '../../shared/constants';
export {
  createServiceGroup,
  getServiceMap,
  getServiceMapGroupEdge,
  toSourceQuery,
} from './helpers';
export { serviceMapStats } from './synthtrace/service_map_stats';
