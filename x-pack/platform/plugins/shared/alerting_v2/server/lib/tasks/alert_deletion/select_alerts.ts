/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { alertEpisodeStatus } from '@kbn/alerting-v2-schemas';
import { RULE_EXECUTION_SOURCE } from '../../rule_executor/build_alert_events';
import { PAGE_SIZE } from './constants';
import type { AlertDeletionCleanup } from './task_state';

const DAY_MS = 24 * 60 * 60 * 1000;

const ONGOING_STATUSES: ReadonlySet<string> = new Set([
  alertEpisodeStatus.pending,
  alertEpisodeStatus.active,
  alertEpisodeStatus.recovering,
]);

interface AlertBucket {
  key: { alert_id: string };
  first_seen: estypes.AggregationsMinAggregate;
  last_seen: estypes.AggregationsMaxAggregate;
  latest_status: estypes.AggregationsTopMetricsAggregate;
}

interface AlertsAggregation {
  alerts: {
    after_key?: { alert_id: string };
    buckets: AlertBucket[];
  };
}

export interface AlertsPage {
  alertIds: string[];
  /** `null` once every alert in the space has been scanned. */
  nextCursor: string | null;
}

const toCutoff = (days: number | undefined, now: number): string | null =>
  days === undefined ? null : new Date(now - days * DAY_MS).toISOString();

export const getCutoffs = (
  {
    activeThresholdDays,
    inactiveThresholdDays,
  }: { activeThresholdDays?: number; inactiveThresholdDays?: number },
  now: number
): AlertDeletionCleanup['cutoffs'] => ({
  active: toCutoff(activeThresholdDays, now),
  inactive: toCutoff(inactiveThresholdDays, now),
});

export const isAlertSelected = (
  {
    status,
    firstSeen,
    lastSeen,
  }: { status: string | undefined; firstSeen: number | null; lastSeen: number | null },
  cutoffs: AlertDeletionCleanup['cutoffs']
): boolean => {
  if (status === undefined) {
    return false;
  }
  if (ONGOING_STATUSES.has(status)) {
    return cutoffs.active !== null && firstSeen !== null && firstSeen < Date.parse(cutoffs.active);
  }
  if (status === alertEpisodeStatus.inactive) {
    return (
      cutoffs.inactive !== null && lastSeen !== null && lastSeen < Date.parse(cutoffs.inactive)
    );
  }
  return false;
};

const getLatestStatus = (bucket: AlertBucket): string | undefined => {
  const status = bucket.latest_status.top[0]?.metrics['alert.status'];
  return typeof status === 'string' ? status : undefined;
};

export const selectAlertsPage = async ({
  esClient,
  spaceId,
  cutoffs,
  cursor,
  signal,
}: {
  esClient: ElasticsearchClient;
  spaceId: string;
  cutoffs: AlertDeletionCleanup['cutoffs'];
  cursor: string | null;
  signal: AbortSignal;
}): Promise<AlertsPage> => {
  const response = await esClient.search<unknown, AlertsAggregation>(
    {
      index: ALERT_EVENTS_DATA_STREAM,
      ignore_unavailable: true,
      // Missing events could make an alert look older or inactive, and the whole alert is deleted.
      allow_partial_search_results: false,
      size: 0,
      query: {
        bool: {
          filter: [
            { term: { space_id: spaceId } },
            { term: { type: 'alert' } },
            { term: { source: RULE_EXECUTION_SOURCE } },
            { exists: { field: 'alert.id' } },
          ],
        },
      },
      aggs: {
        alerts: {
          composite: {
            size: PAGE_SIZE,
            sources: [{ alert_id: { terms: { field: 'alert.id' } } }],
            ...(cursor !== null ? { after: { alert_id: cursor } } : {}),
          },
          aggs: {
            first_seen: { min: { field: '@timestamp' } },
            last_seen: { max: { field: '@timestamp' } },
            latest_status: {
              top_metrics: {
                metrics: [{ field: 'alert.status' }],
                sort: { '@timestamp': 'desc' },
              },
            },
          },
        },
      },
    },
    { signal }
  );

  const buckets = response.aggregations?.alerts.buckets ?? [];
  if (buckets.length === 0) {
    return { alertIds: [], nextCursor: null };
  }

  const alertIds = buckets
    .filter((bucket) =>
      isAlertSelected(
        {
          status: getLatestStatus(bucket),
          firstSeen: bucket.first_seen.value,
          lastSeen: bucket.last_seen.value,
        },
        cutoffs
      )
    )
    .map((bucket) => bucket.key.alert_id);

  return {
    alertIds,
    nextCursor: buckets[buckets.length - 1].key.alert_id,
  };
};

export interface SelectedAlertsCount {
  count: number;
  /** `false` when `budgetSignal` aborted first; `count` then covers the fully scanned pages only. */
  complete: boolean;
}

/** Counts the alerts in the space that a cleanup with these cutoffs would delete. */
export const countSelectedAlerts = async ({
  esClient,
  spaceId,
  cutoffs,
  signal,
  budgetSignal,
}: {
  esClient: ElasticsearchClient;
  spaceId: string;
  cutoffs: AlertDeletionCleanup['cutoffs'];
  signal: AbortSignal;
  budgetSignal: AbortSignal;
}): Promise<SelectedAlertsCount> => {
  const pageSignal = AbortSignal.any([signal, budgetSignal]);
  let count = 0;
  let cursor: string | null = null;
  try {
    do {
      if (budgetSignal.aborted) {
        return { count, complete: false };
      }
      const page: AlertsPage = await selectAlertsPage({
        esClient,
        spaceId,
        cutoffs,
        cursor,
        signal: pageSignal,
      });
      count += page.alertIds.length;
      cursor = page.nextCursor;
    } while (cursor !== null);
  } catch (error) {
    if (budgetSignal.aborted && !signal.aborted) {
      return { count, complete: false };
    }
    throw error;
  }
  return { count, complete: true };
};
