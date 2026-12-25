/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';

import { AgentStatuses } from '../../../common/constants';
import type { AgentStatus } from '../../../common/types';
import type { AgentVersionSummaryItem } from '../../../common/types/rest_spec/agent';

/** Maximum number of distinct versions returned by the version summary. */
export const VERSION_SUMMARY_MAX_VERSIONS = 1000;

/** Value used for agents that report no version. */
export const VERSION_SUMMARY_UNKNOWN_VERSION = '__unknown__';

export const VERSION_SUMMARY_AGGREGATION_NAME = 'versionSummary';

/** Policies the agents are enrolled in, returned with the version summary. */
export const VERSION_SUMMARY_POLICIES_AGGREGATION_NAME = 'versionSummaryPolicies';

/** Maximum number of policy ids returned with the version summary. */
export const VERSION_SUMMARY_MAX_POLICIES = 100;

/**
 * Aggregation counting agents per version, with a status breakdown nested in each version.
 * It uses the same field as the version column and filters of the agent list, so counts and
 * filters stay consistent.
 */
export const getVersionSummaryAggregations = (): Record<
  string,
  estypes.AggregationsAggregationContainer
> => ({
  [VERSION_SUMMARY_AGGREGATION_NAME]: {
    terms: {
      field: 'local_metadata.elastic.agent.version.keyword',
      size: VERSION_SUMMARY_MAX_VERSIONS,
      missing: VERSION_SUMMARY_UNKNOWN_VERSION,
    },
    aggs: {
      status: {
        terms: { field: 'status' },
      },
    },
  },
  // The policies that have agents, most agents first: the insights of the agent list only need to
  // look at these, not at every policy there is
  [VERSION_SUMMARY_POLICIES_AGGREGATION_NAME]: {
    terms: { field: 'policy_id', size: VERSION_SUMMARY_MAX_POLICIES },
  },
});

interface StatusBucket {
  key: string;
  doc_count: number;
}

interface VersionBucket {
  key: string;
  doc_count: number;
  status?: { buckets?: StatusBucket[] };
}

const emptyStatusSummary = (): Record<AgentStatus, number> =>
  Object.fromEntries(AgentStatuses.map((status) => [status, 0])) as Record<AgentStatus, number>;

/**
 * Turns the response of the aggregation above into the `versionSummary` of the API response.
 * `otherAgents` is the number of agents on versions beyond the aggregation size, which are not
 * part of the summary.
 */
export const parseVersionSummaryAggregation = (
  aggregations?: Record<string, estypes.AggregationsAggregate>
): { versionSummary: AgentVersionSummaryItem[]; otherAgents: number; policyIds: string[] } => {
  const aggregation = aggregations?.[VERSION_SUMMARY_AGGREGATION_NAME] as
    | { buckets?: VersionBucket[]; sum_other_doc_count?: number }
    | undefined;

  const versionSummary = (aggregation?.buckets ?? []).map((bucket) => {
    const statusSummary = emptyStatusSummary();
    for (const statusBucket of bucket.status?.buckets ?? []) {
      if (statusBucket.key in statusSummary) {
        statusSummary[statusBucket.key as AgentStatus] = statusBucket.doc_count;
      }
    }
    return { version: String(bucket.key), total: bucket.doc_count, statusSummary };
  });

  const policies = aggregations?.[VERSION_SUMMARY_POLICIES_AGGREGATION_NAME] as
    | { buckets?: Array<{ key: string }> }
    | undefined;

  return {
    versionSummary,
    otherAgents: aggregation?.sum_other_doc_count ?? 0,
    policyIds: (policies?.buckets ?? []).map((bucket) => String(bucket.key)),
  };
};
