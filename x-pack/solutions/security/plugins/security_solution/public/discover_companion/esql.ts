/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { appendWhereClauseToESQLQuery } from '@kbn/esql-utils';
import type { DiscoverCompanionTimeRange } from '@kbn/discover-plugin/common';
import { DEFAULT_ALERTS_INDEX } from '../../common/constants';

const getAlertsIndex = (spaceId: string) => `${DEFAULT_ALERTS_INDEX}-${spaceId}`;

const fromAlerts = (spaceId: string) =>
  `FROM ${getAlertsIndex(spaceId)} METADATA _id, _index`;

/** ES|QL query showing a single alert, the starting point of "Investigate in Discover" */
export const getAlertEsql = (spaceId: string, alertId: string) =>
  appendWhereClauseToESQLQuery(fromAlerts(spaceId), '_id', alertId, '+', 'string') ??
  fromAlerts(spaceId);

/** ES|QL query used by "Add to Discover" when there is no investigation to add the condition to */
export const getFieldValueEsql = (
  spaceId: string,
  field: string,
  value: unknown,
  negate: boolean,
  fieldType?: string
) =>
  appendWhereClauseToESQLQuery(fromAlerts(spaceId), field, value, negate ? '-' : '+', fieldType) ??
  fromAlerts(spaceId);

/** Time range wide enough to include the alert, ending now */
export const getAlertTimeRange = (timestamp?: string): DiscoverCompanionTimeRange => {
  const alertTime = timestamp ? Date.parse(timestamp) : NaN;
  if (Number.isNaN(alertTime)) {
    return { from: 'now-30d', to: 'now' };
  }
  return { from: new Date(alertTime - 24 * 60 * 60 * 1000).toISOString(), to: 'now' };
};
