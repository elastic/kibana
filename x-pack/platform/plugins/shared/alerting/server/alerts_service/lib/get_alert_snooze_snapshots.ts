/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AggregationsStringTermsBucketKeys,
  AggregationsTermsAggregateBase,
  AggregationsTopHitsAggregate,
  QueryDslQueryContainer,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Logger } from '@kbn/logging';
import {
  ALERT_INSTANCE_ID,
  ALERT_RULE_UUID,
  ALERT_STATUS,
  ALERT_STATUS_ACTIVE,
} from '@kbn/rule-data-utils';

export interface AlertSnoozeSnapshotTarget {
  ruleId: string;
  alertInstanceIds: string[];
}

export interface GetAlertSnoozeSnapshotsParams {
  indices: string[];
  targets: AlertSnoozeSnapshotTarget[];
  fields: string[];
}

interface GetAlertSnoozeSnapshotsParamsWithDeps extends GetAlertSnoozeSnapshotsParams {
  logger: Logger;
  esClient: ElasticsearchClient;
}

interface InstanceBucket extends AggregationsStringTermsBucketKeys {
  latest_doc: AggregationsTopHitsAggregate;
}

interface RuleBucket extends AggregationsStringTermsBucketKeys {
  by_instance: AggregationsTermsAggregateBase<InstanceBucket>;
}

interface SnoozeSnapshotsAggregations {
  by_rule: AggregationsTermsAggregateBase<RuleBucket>;
}

const mergeTargetsByRuleId = (
  targets: AlertSnoozeSnapshotTarget[]
): AlertSnoozeSnapshotTarget[] => {
  const byRuleId = new Map<string, Set<string>>();
  for (const { ruleId, alertInstanceIds } of targets) {
    if (alertInstanceIds.length === 0) {
      continue;
    }
    const existing = byRuleId.get(ruleId) ?? new Set<string>();
    for (const id of alertInstanceIds) {
      existing.add(id);
    }
    byRuleId.set(ruleId, existing);
  }
  return [...byRuleId.entries()].map(([ruleId, ids]) => ({
    ruleId,
    alertInstanceIds: [...ids],
  }));
};

export const getAlertSnoozeSnapshots = async ({
  indices,
  targets,
  fields,
  logger,
  esClient,
}: GetAlertSnoozeSnapshotsParamsWithDeps): Promise<
  Map<string, Map<string, Record<string, unknown>>>
> => {
  const mergedTargets = mergeTargetsByRuleId(targets);
  if (indices.length === 0 || mergedTargets.length === 0 || fields.length === 0) {
    return new Map();
  }

  const maxInstancesPerRule = Math.max(
    ...mergedTargets.map(({ alertInstanceIds }) => alertInstanceIds.length)
  );

  const shouldClauses: QueryDslQueryContainer[] = mergedTargets.map(
    ({ ruleId, alertInstanceIds }) => ({
      bool: {
        must: [{ term: { [ALERT_RULE_UUID]: ruleId } }],
        filter: [{ terms: { [ALERT_INSTANCE_ID]: alertInstanceIds } }],
      },
    })
  );

  try {
    const response = await esClient.search<unknown, SnoozeSnapshotsAggregations>({
      index: indices,
      allow_no_indices: true,
      ignore_unavailable: true,
      size: 0,
      query: {
        bool: {
          must: [{ term: { [ALERT_STATUS]: ALERT_STATUS_ACTIVE } }],
          should: shouldClauses,
          minimum_should_match: 1,
        },
      },
      aggs: {
        by_rule: {
          terms: {
            field: ALERT_RULE_UUID,
            size: mergedTargets.length,
          },
          aggs: {
            by_instance: {
              terms: {
                field: ALERT_INSTANCE_ID,
                size: maxInstancesPerRule,
              },
              aggs: {
                latest_doc: {
                  top_hits: {
                    size: 1,
                    _source: {
                      includes: fields,
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const snapshotsByRule = new Map<string, Map<string, Record<string, unknown>>>();
    const ruleBuckets = (response.aggregations?.by_rule?.buckets as RuleBucket[] | undefined) ?? [];

    for (const ruleBucket of ruleBuckets) {
      if (typeof ruleBucket.key !== 'string') {
        continue;
      }
      const instanceBuckets =
        (ruleBucket.by_instance?.buckets as InstanceBucket[] | undefined) ?? [];
      const snapshotsByInstance = new Map<string, Record<string, unknown>>();

      for (const instanceBucket of instanceBuckets) {
        if (typeof instanceBucket.key !== 'string') {
          continue;
        }
        const hit = instanceBucket.latest_doc?.hits?.hits?.[0];
        if (!hit) {
          continue;
        }
        // Alert documents use flat dot-notation keys in _source
        const source = (hit._source ?? {}) as Record<string, unknown>;
        const snapshot = fields.reduce<Record<string, unknown>>((acc, field) => {
          const value = source[field];
          acc[field] = value !== undefined ? value : null;
          return acc;
        }, {});
        snapshotsByInstance.set(instanceBucket.key, snapshot);
      }

      if (snapshotsByInstance.size > 0) {
        snapshotsByRule.set(ruleBucket.key, snapshotsByInstance);
      }
    }

    return snapshotsByRule;
  } catch (error) {
    logger.error(
      `Error fetching snooze snapshots across ${mergedTargets.length} rules - ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    throw error;
  }
};
