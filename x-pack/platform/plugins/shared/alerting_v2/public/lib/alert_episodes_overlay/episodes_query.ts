/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import {
  EPISODE_END_COLUMN,
  EPISODE_ID_COLUMN,
  EPISODE_RECOVERED_COLUMN,
  EPISODE_START_COLUMN,
  EPISODE_STATE_COLUMN,
  MAX_OVERLAY_POINTS,
  RULE_ID_COLUMN,
} from './constants';

const toEsqlString = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

interface EpisodesQueryParams {
  readonly spaceId: string;
  readonly ruleIds: readonly string[];
}

/**
 * Builds the ES|QL query for the alert episodes of the given rules in one space: when each started
 * (first active event), when it recovered (first inactive event), and an end that is the recovery or
 * now while the episode is open. Lens adds the chart's time range on `@timestamp`, so an episode that
 * started before the range starts at the range's beginning.
 */
export const getEpisodesQuery = ({ spaceId, ruleIds }: EpisodesQueryParams): string =>
  [
    `FROM ${ALERT_EVENTS_DATA_STREAM}`,
    `| WHERE type == "alert" AND space_id == ${toEsqlString(
      spaceId
    )} AND ${RULE_ID_COLUMN} IN (${ruleIds.map(toEsqlString).join(', ')})`,
    `| STATS ${EPISODE_START_COLUMN} = MIN(@timestamp) WHERE episode.status == "active",` +
      ` ${EPISODE_RECOVERED_COLUMN} = MIN(@timestamp) WHERE episode.status == "inactive"` +
      ` BY ${EPISODE_ID_COLUMN}, ${RULE_ID_COLUMN}`,
    `| WHERE ${EPISODE_START_COLUMN} IS NOT NULL`,
    `| EVAL ${EPISODE_END_COLUMN} = COALESCE(${EPISODE_RECOVERED_COLUMN}, NOW()),` +
      ` ${EPISODE_STATE_COLUMN} = CASE(${EPISODE_RECOVERED_COLUMN} IS NULL, "ongoing", "recovered")`,
    `| SORT ${EPISODE_START_COLUMN} DESC`,
    `| LIMIT ${MAX_OVERLAY_POINTS}`,
  ].join('\n');
