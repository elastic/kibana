/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import { ALERT_ACTIONS_DATA_STREAM } from '@kbn/alerting-v2-constants';
export interface EpisodeTagOptionRow {
  tags: string;
}

/**
 * Distinct tags currently set on alerts: each alert's latest tag action wins, so tags that were
 * removed are not listed.
 */
export const buildEpisodeTagOptionsQuery = (spaceId: string) => {
  // prettier-ignore
  return esql.from(ALERT_ACTIONS_DATA_STREAM).where`space_id == ${spaceId}`.where`action_type == "tag" AND alert_id IS NOT NULL`
    .pipe`STATS tags = LAST(tags, @timestamp) BY alert_id`
    .where`tags IS NOT NULL`
    .pipe`MV_EXPAND tags`
    .pipe`STATS BY tags`
    .sort(['tags', 'ASC'])
    .pipe`LIMIT 500`;
};
