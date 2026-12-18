/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { describeError } from '../../lib/helpers/errors';
import type { SummariesReach } from './summaries_reach';

/** Where the summaries of the remote clusters or projects start and stop, in epoch milliseconds. */
export interface SummariesSpan {
  /** The latest of their earliest summarized sessions. */
  from: number;
  /** The earliest of their latest summarized sessions. */
  until: number;
}

/** The summary indices read per search: weekly indices of every remote, far below this. */
const MAX_SUMMARY_INDICES = 1000;

interface IndexBucket {
  key: string;
  from: { value: number | null };
  until: { value: number | null };
}

/**
 * Where the summaries of the remote clusters or projects in `index` start and stop, from the
 * summaries themselves: their task state lives in their own cluster, out of this one's reach. A
 * remote that started summarizing late, or keeps less history, starts late. `undefined` when no
 * remote summaries are searched or found, `null` when they can't be read.
 */
export const getRemoteSummariesSpan = async (
  esClient: ElasticsearchClient,
  index: string,
  logger: Logger
): Promise<SummariesSpan | null | undefined> => {
  try {
    const { aggregations } = await esClient.search<never, { indices: { buckets: IndexBucket[] } }>({
      index,
      size: 0,
      track_total_hits: false,
      ignore_unavailable: true,
      aggs: {
        indices: {
          terms: { field: '_index', size: MAX_SUMMARY_INDICES },
          aggs: { from: { min: { field: 'start_time' } }, until: { max: { field: 'start_time' } } },
        },
      },
    });
    // A remote's indices are named `<cluster>:<index>`; this cluster's have no prefix.
    const byCluster = new Map<string, { from: number; until: number }>();
    for (const { key, from, until } of aggregations?.indices.buckets ?? []) {
      const separator = key.indexOf(':');
      if (separator > 0 && from.value !== null && until.value !== null) {
        const cluster = key.slice(0, separator);
        const span = byCluster.get(cluster);
        byCluster.set(cluster, {
          from: Math.min(span?.from ?? from.value, from.value),
          until: Math.max(span?.until ?? until.value, until.value),
        });
      }
    }
    if (byCluster.size === 0) {
      return undefined;
    }
    const spans = [...byCluster.values()];
    return {
      from: Math.max(...spans.map(({ from }) => from)),
      until: Math.min(...spans.map(({ until }) => until)),
    };
  } catch (error) {
    logger.warn(
      `Could not read how far the remote session summaries reach: ${describeError(error)}`
    );
    return null;
  }
};

/**
 * This cluster's reach narrowed to the remotes' `span`, so a score needs every searched cluster to
 * hold the range; `null`, so no score, when the remotes' span is unknown.
 */
export const withRemoteSummaries = (
  reach: SummariesReach | null,
  span: SummariesSpan | null | undefined
): SummariesReach | null => {
  if (span === undefined) {
    return reach;
  }
  if (!reach || span === null) {
    return null;
  }
  return {
    ...reach,
    until: Math.min(reach.until, span.until),
    from: Math.max(reach.from, span.from),
    summarizedFrom:
      reach.summarizedFrom === null ? null : Math.max(reach.summarizedFrom, span.from),
  };
};
