/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KueryNode } from '@kbn/es-query';
import { fromKueryExpression, toElasticsearchQuery } from '@kbn/es-query';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { SyntheticsMonitorStatusRuleParams as StatusRuleParams } from '@kbn/response-ops-rule-params/synthetics_monitor_status';
import { ALL_SPACES_ID } from '@kbn/security-plugin/common/constants';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { excludeTiersQuery } from '@kbn/observability-utils-common/es/queries/exclude_tiers_query';
import type { SyntheticsEsClient } from '../../../lib';
import { SCHEDULE_INTERVAL_FIELD } from '../../../../common/lib/schedule_to_time';
import {
  legacyMonitorAttributes,
  syntheticsMonitorAttributes,
  syntheticsMonitorSOTypes,
} from '../../../../common/types/saved_objects';
import {
  FINAL_SUMMARY_FILTER,
  getRangeFilter,
  getTimeSpanFilter,
} from '../../../../common/constants/client_defaults';

const DEFAULT_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const LOOKBACK_MARGIN_MS = 60 * 60 * 1000;

/**
 * How far back the latest ping of every monitor in the space can be: 24 hours, or longer when a
 * cron monitor goes longer than that between runs. `schedule_interval_seconds` holds a cron
 * monitor's longest gap between runs.
 */
export const getPingLookbackMs = async (soClient: SavedObjectsClientContract): Promise<number> => {
  const { aggregations } = await soClient.find<
    unknown,
    { longest: { value: number | null }; legacyLongest: { value: number | null } }
  >({
    type: syntheticsMonitorSOTypes,
    perPage: 0,
    aggs: {
      longest: { max: { field: `${syntheticsMonitorAttributes}.${SCHEDULE_INTERVAL_FIELD}` } },
      legacyLongest: { max: { field: `${legacyMonitorAttributes}.${SCHEDULE_INTERVAL_FIELD}` } },
    },
  });
  const longestSeconds = Math.max(
    aggregations?.longest.value ?? 0,
    aggregations?.legacyLongest.value ?? 0
  );
  return Math.max(DEFAULT_LOOKBACK_MS, longestSeconds * 1000 + LOOKBACK_MARGIN_MS);
};

export async function queryFilterMonitors({
  spaceId,
  esClient,
  soClient,
  ruleParams,
}: {
  spaceId: string;
  esClient: SyntheticsEsClient;
  soClient: SavedObjectsClientContract;
  ruleParams: StatusRuleParams;
}) {
  if (!ruleParams.kqlQuery) {
    return;
  }

  let kueryNode: KueryNode;

  // This is to check if the kqlQuery is valid, if it is not the fromKueryExpression will throw an error
  try {
    kueryNode = fromKueryExpression(ruleParams.kqlQuery);
  } catch (error) {
    return;
  }

  const filters = toElasticsearchQuery(kueryNode);
  // `monitor.timespan` picks the monitors whose latest ping is current. `@timestamp` only lets
  // Elasticsearch skip older indices, so it has to reach back to the oldest such ping.
  const lookbackMinutes = Math.ceil((await getPingLookbackMs(soClient)) / (60 * 1000));
  const { body: result } = await esClient.search(
    {
      size: 0,
      query: {
        bool: {
          filter: [
            FINAL_SUMMARY_FILTER,
            getRangeFilter({ from: `now-${lookbackMinutes}m/m`, to: 'now/m' }),
            getTimeSpanFilter(),
            {
              terms: {
                'meta.space_id': [spaceId, ALL_SPACES_ID],
              },
            },
            {
              bool: {
                should: filters,
              },
            },
            ...getFilters(ruleParams),
            // A cron schedule can stretch the range over days, so frozen shards are always left out.
            ...excludeTiersQuery(['data_frozen']),
          ],
        },
      },
      aggs: {
        ids: {
          terms: {
            size: 10000,
            field: 'config_id',
          },
        },
      },
    },
    'queryFilterMonitors'
  );

  return result.aggregations?.ids.buckets.map((bucket) => bucket.key as string);
}

export const getFilters = (ruleParams: StatusRuleParams) => {
  const { monitorTypes, locations, tags, projects } = ruleParams;
  const filters: QueryDslQueryContainer[] = [];
  if (monitorTypes?.length) {
    filters.push({
      terms: {
        'monitor.type': monitorTypes,
      },
    });
  }

  if (locations?.length) {
    filters.push({
      terms: {
        'observer.name': locations,
      },
    });
  }

  if (tags?.length) {
    filters.push({
      terms: {
        tags,
      },
    });
  }

  if (projects?.length) {
    filters.push({
      terms: {
        'monitor.project.id': projects,
      },
    });
  }

  return filters;
};
