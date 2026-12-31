/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { HttpStart } from '@kbn/core-http-browser';
import type { TimeRange } from '@kbn/es-query';
import { ALERT_RULE_TAGS, ALERT_WORKFLOW_TAGS } from '@kbn/rule-data-utils';
import { toCaseInsensitiveContainsInclude } from '@kbn/alerting-v2-utils';
import { buildClassicAlertsQuery } from '../utils/query';
import { CLASSIC_ALERTS_TAGS_LIMIT } from '../constants';
import { TAG_FILTER_SEARCH_LIMIT } from '../../constants';
import {
  type BaseRacOptions,
  type ClassicTagsAggregations,
  findClassicAlerts,
  toTimeRangeParam,
} from './rac_find';

export interface FetchClassicAlertsTagsOptions extends BaseRacOptions {
  timeRange?: TimeRange | null;
  /** Text the workflow and rule tags must contain, ignoring case. Without it, only workflow tags are listed. */
  search?: string;
  abortSignal?: AbortSignal;
  services: { http: HttpStart };
}

export const buildClassicAlertsTagsAggs = (
  size: number,
  search?: string
): Record<string, estypes.AggregationsAggregationContainer> => {
  if (!search) {
    return { tags: { terms: { field: ALERT_WORKFLOW_TAGS, size } } };
  }
  const include = toCaseInsensitiveContainsInclude(search);
  return {
    tags_exact: { terms: { field: ALERT_WORKFLOW_TAGS, size: 1, include: [search] } },
    rule_tags_exact: { terms: { field: ALERT_RULE_TAGS, size: 1, include: [search] } },
    tags: { terms: { field: ALERT_WORKFLOW_TAGS, size, include } },
    rule_tags: { terms: { field: ALERT_RULE_TAGS, size, include } },
  };
};

const toBucketKeys = (aggregate?: estypes.AggregationsStringTermsAggregate): string[] => {
  const buckets = aggregate?.buckets;
  if (!Array.isArray(buckets)) {
    return [];
  }
  return buckets
    .map((bucket) => bucket.key)
    .filter((key): key is string => typeof key === 'string');
};

/** Returns distinct classic workflow tags or, when searching, workflow and rule tags matching it. */
export const fetchClassicAlertsTags = async ({
  ruleTypeIds,
  timeRange,
  search,
  abortSignal,
  services: { http },
}: FetchClassicAlertsTagsOptions): Promise<string[]> => {
  const trimmedSearch = search?.trim();
  const response = await findClassicAlerts<ClassicTagsAggregations>(
    http,
    {
      rule_type_ids: ruleTypeIds,
      query: buildClassicAlertsQuery(undefined, toTimeRangeParam(timeRange)),
      aggs: buildClassicAlertsTagsAggs(
        trimmedSearch ? TAG_FILTER_SEARCH_LIMIT : CLASSIC_ALERTS_TAGS_LIMIT,
        trimmedSearch
      ),
      size: 0,
      track_total_hits: false,
      _source: false,
    },
    abortSignal
  );

  return [
    ...new Set([
      ...toBucketKeys(response.aggregations?.tags),
      ...toBucketKeys(response.aggregations?.rule_tags),
      ...toBucketKeys(response.aggregations?.tags_exact),
      ...toBucketKeys(response.aggregations?.rule_tags_exact),
    ]),
  ];
};
