/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  MonitoringEntitySource,
  MonitoringEntitySourceAttributes,
} from '../../../../../common/api/entity_analytics/watchlists/data_source/common.gen';
import {
  buildPolicyWatchlistSource,
  getPolicyWatchlistSourceSavedObjectId,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_watchlist';

/**
 * Index sources that only the installer makes, with no API key, and that the sync reads as Kibana's internal
 * user. Their index and query are fixed here, as the Okta and Active Directory sources' are. Nothing that
 * reaches this file comes from a request: a route can't name one of these, and a source is one only by
 * having an ID from this list and no key.
 */
export const getBuiltInIndexSources = (
  namespace: string
): Array<{ id: string; source: MonitoringEntitySourceAttributes }> => [
  {
    id: getPolicyWatchlistSourceSavedObjectId(namespace),
    source: buildPolicyWatchlistSource(namespace),
  },
];

/**
 * The definition in code that a stored source is read by, or undefined for every other source. A stored
 * source has the built-in ID and no key only if the installer made it: routes grant a key to every index
 * source they make or change, and a stored copy of the definition is never read.
 */
export const getBuiltInIndexSourceDefinition = (
  namespace: string,
  stored: Pick<MonitoringEntitySource, 'id' | 'type' | 'apiKeyId'>
): MonitoringEntitySourceAttributes | undefined =>
  stored.type === 'index' && !stored.apiKeyId
    ? getBuiltInIndexSources(namespace).find(({ id }) => id === stored.id)?.source
    : undefined;
