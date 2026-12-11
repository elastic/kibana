/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import type { ExpressionsStart } from '@kbn/expressions-plugin/public';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { executeEsqlQuery } from '@kbn/alerting-v2-episodes-ui/utils/execute_esql_query';

/** Builds an ES|QL query returning at most one alert event of the given space. */
export const buildUniversalAlertsPresenceQuery = (spaceId: string): string =>
  esql.from([ALERT_EVENTS_DATA_STREAM]).where`space_id == ${spaceId} AND type == "alert"`
    .limit(1)
    .keep('space_id')
    .print('basic');

/**
 * Whether the space holds any alerting v2 alert event the user can read. Runs as the user,
 * so it needs alerting v2 alerts read only (no rules privilege involved).
 */
export const hasUniversalAlertingAlerts = async ({
  expressions,
  spaceId,
}: {
  expressions: ExpressionsStart;
  spaceId: string;
}): Promise<boolean> => {
  const rows = await executeEsqlQuery({
    expressions,
    query: buildUniversalAlertsPresenceQuery(spaceId),
    input: { type: 'kibana_context', esqlVariables: [] },
  });

  return rows.length > 0;
};
