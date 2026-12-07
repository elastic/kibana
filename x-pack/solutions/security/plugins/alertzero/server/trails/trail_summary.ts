/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { TrailRange, TrailSummary } from '@kbn/alertzero-common';
import { TRIAGE_FAILED_TAG, VERDICT_TAGS } from '../alert_triage/constants';
import { rangeToStart } from './list_trails';
import { isIndexNotFound } from './readers/error_status';
import type { TrailDeps } from './resolve_trail';

const [TRUE_POSITIVE_TAG, FALSE_POSITIVE_TAG, INCONCLUSIVE_TAG] = VERDICT_TAGS;

const SUMMARY_TAGS = [...VERDICT_TAGS, TRIAGE_FAILED_TAG];

export interface TrailSummaryInput {
  range: TrailRange;
}

export type TrailSummaryDeps = Pick<TrailDeps, 'esClient' | 'spaceId'> & {
  countPendingProposals: () => Promise<number>;
};

type TagCounts = Record<string, number>;

const toTagCounts = (
  aggregation: estypes.AggregationsStringTermsAggregate | undefined
): TagCounts =>
  Object.fromEntries(
    (Array.isArray(aggregation?.buckets) ? aggregation.buckets : []).map(
      ({ key, doc_count: count }) => [String(key), count]
    )
  );

/** Alerts in the range per triage outcome tag, from one aggregation; a missing index counts zero. */
const countTags = async (
  { range }: TrailSummaryInput,
  { esClient, spaceId }: Pick<TrailDeps, 'esClient' | 'spaceId'>
): Promise<TagCounts> => {
  try {
    const response = await esClient.search<
      unknown,
      { tags: estypes.AggregationsStringTermsAggregate }
    >({
      index: `.alerts-security.alerts-${spaceId}`,
      size: 0,
      query: { bool: { filter: [{ range: { '@timestamp': { gte: rangeToStart(range) } } }] } },
      aggs: {
        tags: {
          terms: {
            field: 'kibana.alert.workflow_tags',
            include: SUMMARY_TAGS,
            size: SUMMARY_TAGS.length,
          },
        },
      },
    });
    return toTagCounts(response.aggregations?.tags);
  } catch (error) {
    if (isIndexNotFound(error)) return {};
    throw error;
  }
};

/**
 * The summary tiles: alerts in the range per triage outcome (one aggregation on the alerts index)
 * and the pending proposals the caller counts. Errors are rethrown, except a missing alerts index,
 * which counts zero.
 */
export const getTrailSummary = async (
  input: TrailSummaryInput,
  { esClient, spaceId, countPendingProposals }: TrailSummaryDeps
): Promise<TrailSummary> => {
  const [counts, pendingProposals] = await Promise.all([
    countTags(input, { esClient, spaceId }),
    countPendingProposals(),
  ]);

  return {
    range: input.range,
    unit: 'alerts',
    truePositive: counts[TRUE_POSITIVE_TAG] ?? 0,
    falsePositive: counts[FALSE_POSITIVE_TAG] ?? 0,
    inconclusive: counts[INCONCLUSIVE_TAG] ?? 0,
    failed: counts[TRIAGE_FAILED_TAG] ?? 0,
    pendingProposals,
  };
};
