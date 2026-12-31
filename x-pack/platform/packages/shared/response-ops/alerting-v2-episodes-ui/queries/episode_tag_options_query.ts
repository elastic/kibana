/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import { ALERT_ACTIONS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { TAG_FILTER_SEARCH_LIMIT } from '../constants';
export interface EpisodeTagOptionRow {
  tags: string;
}

const TAG_OPTIONS_LIMIT = 500;

/** Distinct tags currently set on alerts, most used first, optionally containing `search` in any case. */
export const buildEpisodeTagOptionsQuery = (spaceId: string, search?: string) => {
  // Each alert's latest tag action wins, so tags that were removed are not listed.
  // prettier-ignore
  const expanded = esql.from(ALERT_ACTIONS_DATA_STREAM).where`space_id == ${spaceId}`.where`action_type == "tag" AND alert_id IS NOT NULL`
    .pipe`STATS tags = LAST(tags, @timestamp) BY alert_id`
    .where`tags IS NOT NULL`
    .pipe`MV_EXPAND tags`;

  if (!search) {
    return expanded.pipe`STATS alerts = COUNT(*) BY tags`
      .sort(['alerts', 'DESC'], ['tags', 'ASC'])
      .keep('tags')
      .limit(TAG_OPTIONS_LIMIT);
  }

  // A tag equal to the search text sorts first so the limit never drops it.
  return expanded.where`LOCATE(TO_LOWER(tags), ${search.toLowerCase()}) > 0`
    .pipe`STATS alerts = COUNT(*) BY tags`.pipe`EVAL exact = tags == ${search}`
    .sort(['exact', 'DESC'], ['alerts', 'DESC'], ['tags', 'ASC'])
    .keep('tags')
    .limit(TAG_FILTER_SEARCH_LIMIT);
};
