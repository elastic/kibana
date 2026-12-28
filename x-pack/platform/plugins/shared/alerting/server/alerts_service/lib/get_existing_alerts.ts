/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AggregationsStringTermsBucketKeys,
  AggregationsTermsAggregateBase,
  QueryDslQueryContainer,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Logger } from '@kbn/logging';
import { ALERT_INSTANCE_ID, ALERT_RULE_UUID } from '@kbn/rule-data-utils';

export interface AlertExistenceTarget {
  ruleId: string;
  alertInstanceIds: string[];
}

export interface GetExistingAlertsParams {
  indices: string[];
  targets: AlertExistenceTarget[];
}

interface GetExistingAlertsParamsWithDeps extends GetExistingAlertsParams {
  logger: Logger;
  esClient: ElasticsearchClient;
}

interface RuleBucket extends AggregationsStringTermsBucketKeys {
  by_instance: AggregationsTermsAggregateBase<AggregationsStringTermsBucketKeys>;
}

interface ExistingAlertsAggregations {
  by_rule: AggregationsTermsAggregateBase<RuleBucket>;
}

const mergeTargetsByRuleId = (targets: AlertExistenceTarget[]): AlertExistenceTarget[] => {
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

export const getExistingAlerts = async ({
  indices,
  targets,
  logger,
  esClient,
}: GetExistingAlertsParamsWithDeps): Promise<Map<string, Set<string>>> => {
  const mergedTargets = mergeTargetsByRuleId(targets);
  if (indices.length === 0 || mergedTargets.length === 0) {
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
    const response = await esClient.search<unknown, ExistingAlertsAggregations>({
      index: indices,
      allow_no_indices: true,
      ignore_unavailable: true,
      size: 0,
      query: {
        bool: {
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
            },
          },
        },
      },
    });

    const existingByRule = new Map<string, Set<string>>();
    const ruleBuckets = (response.aggregations?.by_rule?.buckets as RuleBucket[] | undefined) ?? [];

    for (const ruleBucket of ruleBuckets) {
      if (typeof ruleBucket.key !== 'string') {
        continue;
      }
      const instanceBuckets =
        (ruleBucket.by_instance?.buckets as AggregationsStringTermsBucketKeys[] | undefined) ?? [];
      existingByRule.set(
        ruleBucket.key,
        new Set(
          instanceBuckets
            .map((instanceBucket) => instanceBucket.key)
            .filter((key): key is string => typeof key === 'string')
        )
      );
    }

    return existingByRule;
  } catch (error) {
    logger.error(
      `Error checking for existing alerts across ${mergedTargets.length} rules - ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    throw error;
  }
};
