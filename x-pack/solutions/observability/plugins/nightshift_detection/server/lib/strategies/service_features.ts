/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isTopologyServiceSubtype } from '@kbn/significant-events-schema';
import type { Feature } from '@kbn/significant-events-schema';

/** The feature significant_events keeps for all the services of a source; it names no service. */
const AGGREGATE_SERVICES_ID_PREFIX = 'services:';

/** Whether a feature is one service, not a dependency and not the aggregate of a source's services. */
export const isServiceFeature = ({ id, type, subtype }: Feature): boolean =>
  type === 'entity' &&
  isTopologyServiceSubtype(subtype) &&
  !id.startsWith(AGGREGATE_SERVICES_ID_PREFIX);

/** The name every strategy gives a service, so their signals about it share one entity. */
export const getServiceName = (service: Feature): string => {
  const { name } = service.properties;
  return typeof name === 'string' && name ? name : service.title || service.id;
};
