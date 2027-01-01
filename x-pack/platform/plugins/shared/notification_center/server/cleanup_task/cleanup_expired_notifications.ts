/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AggregationsCompositeAggregate,
  AggregationsCompositeAggregateKey,
  AggregationsCompositeBucket,
  AggregationsMaxAggregate,
  MappingRuntimeFields,
  QueryDslQueryContainer,
} from '@elastic/elasticsearch/lib/api/types';
import { inject, injectable } from 'inversify';
import { Logger } from '@kbn/core-di';
import { InternalElasticsearchClient } from '@kbn/core-di-server';
import type { ElasticsearchClient, Logger as ILogger } from '@kbn/core/server';
import { SEVERITY_TTL_GROUPS } from '../../common/notification_schema';
import { NOTIFICATION_DATA_STREAM_NAME } from '../storage/notification_data_stream';

export const CLEANUP_PAGE_SIZE = 500;

interface ExpiredNotificationGroup {
  notificationId: string;
  /** Sorted `space_ids` and `profile_uid` values. Copies for another audience are a different group. */
  audienceKey: string;
  newestExpiredAt: number;
}

/**
 * Audience identity for one copy: sorted space ids, then sorted profile uids.
 * Each value is length-prefixed so the key stays unique whatever characters the ids contain.
 * Painless strings only escape `\\` and `'`, so the script cannot use other escape sequences.
 */
const NOTIFICATION_AUDIENCE_KEY_SCRIPT = `
  def spaces = new ArrayList();
  if (doc.containsKey('space_ids')) {
    for (def value : doc['space_ids']) {
      spaces.add(value.toString());
    }
  }
  Collections.sort(spaces);
  def profiles = new ArrayList();
  if (doc.containsKey('profile_uid')) {
    for (def value : doc['profile_uid']) {
      profiles.add(value.toString());
    }
  }
  Collections.sort(profiles);
  StringBuilder key = new StringBuilder();
  key.append('' + spaces.size()).append('{');
  for (int i = 0; i < spaces.size(); i++) {
    if (i > 0) {
      key.append(',');
    }
    String space = (String) spaces.get(i);
    key.append('' + space.length()).append(':').append(space);
  }
  key.append('}|').append('' + profiles.size()).append('{');
  for (int i = 0; i < profiles.size(); i++) {
    if (i > 0) {
      key.append(',');
    }
    String profile = (String) profiles.get(i);
    key.append('' + profile.length()).append(':').append(profile);
  }
  emit(key.append('}').toString());
`;

/** Query-time field so cleanup can group and delete one audience without a stored key. */
export const NOTIFICATION_AUDIENCE_RUNTIME_MAPPINGS: MappingRuntimeFields = {
  audience_key: {
    type: 'keyword',
    script: {
      lang: 'painless',
      source: NOTIFICATION_AUDIENCE_KEY_SCRIPT,
    },
  },
};

interface CleanupAggregations {
  expired_groups: AggregationsCompositeAggregate;
}

/** Match every notification copy that has passed its severity retention window. */
export const buildCleanupQuery = (): QueryDslQueryContainer => ({
  bool: {
    should: [...SEVERITY_TTL_GROUPS.entries()].map(([days, severities]) => ({
      bool: {
        filter: [
          { terms: { severity: severities } },
          { range: { '@timestamp': { lt: `now-${days}d/d` } } },
        ],
      },
    })),
    minimum_should_match: 1,
  },
});

/**
 * Delete one audience's history through its newest expired copy.
 * The request must define `audience_key` with `NOTIFICATION_AUDIENCE_RUNTIME_MAPPINGS`.
 * A copy for another space or recipient is a different audience, so it is removed only when
 * that audience itself has an expired copy. Copies written after `newestExpiredAt` stay.
 */
export const buildGroupCleanupQuery = (
  groups: readonly ExpiredNotificationGroup[]
): QueryDslQueryContainer => ({
  bool: {
    should: groups.map(({ notificationId, audienceKey, newestExpiredAt }) => ({
      bool: {
        filter: [
          { term: { notification_id: notificationId } },
          { term: { audience_key: audienceKey } },
          { range: { '@timestamp': { lte: newestExpiredAt } } },
        ],
      },
    })),
    minimum_should_match: 1,
  },
});

/** Enforces the per-severity retention windows over the notification data stream. */
@injectable()
export class NotificationCleanupService {
  constructor(
    @inject(InternalElasticsearchClient) private readonly esClient: ElasticsearchClient,
    @inject(Logger) private readonly logger: ILogger
  ) {}

  /** Task-runner entry point: a cleanup failure is logged, never surfaced to Task Manager. */
  public async run(signal: AbortSignal): Promise<void> {
    try {
      await this.cleanupExpiredNotifications(signal);
    } catch (err) {
      this.logger.error(`Notification Center cleanup task failed: ${err.message}`);
    }
  }

  /** Remove expired notification groups in bounded pages. */
  public async cleanupExpiredNotifications(signal: AbortSignal): Promise<void> {
    let after: AggregationsCompositeAggregateKey | undefined;

    do {
      if (signal.aborted) {
        return;
      }

      const page = await this.getExpiredGroups(after, signal);
      if (page.groups.length === 0) {
        return;
      }

      await this.esClient.deleteByQuery(
        {
          index: NOTIFICATION_DATA_STREAM_NAME,
          ignore_unavailable: true,
          conflicts: 'proceed',
          refresh: false,
          query: buildGroupCleanupQuery(page.groups),
          // The client spec omits runtime mappings on delete-by-query; unknown body fields are sent.
          body: { runtime_mappings: NOTIFICATION_AUDIENCE_RUNTIME_MAPPINGS },
        },
        { signal }
      );
      after = page.after;
    } while (after);
  }

  private async getExpiredGroups(
    after: AggregationsCompositeAggregateKey | undefined,
    signal: AbortSignal
  ) {
    const response = await this.esClient.search<never, CleanupAggregations>(
      {
        index: NOTIFICATION_DATA_STREAM_NAME,
        ignore_unavailable: true,
        size: 0,
        track_total_hits: false,
        runtime_mappings: NOTIFICATION_AUDIENCE_RUNTIME_MAPPINGS,
        query: buildCleanupQuery(),
        aggs: {
          expired_groups: {
            composite: {
              size: CLEANUP_PAGE_SIZE,
              sources: [
                { notification_id: { terms: { field: 'notification_id' } } },
                { audience_key: { terms: { field: 'audience_key' } } },
              ],
              ...(after ? { after } : {}),
            },
            aggs: { newest_expired_at: { max: { field: '@timestamp' } } },
          },
        },
      },
      { signal }
    );

    const aggregation = response.aggregations?.expired_groups;
    const buckets = (aggregation?.buckets ?? []) as AggregationsCompositeBucket[];
    const groups = buckets.flatMap((bucket) => {
      const notificationId = bucket.key.notification_id;
      const audienceKey = bucket.key.audience_key;
      const newestExpiredAt = (bucket.newest_expired_at as AggregationsMaxAggregate).value;
      return typeof notificationId === 'string' &&
        typeof audienceKey === 'string' &&
        newestExpiredAt !== null
        ? [{ notificationId, audienceKey, newestExpiredAt }]
        : [];
    });

    return { groups, after: aggregation?.after_key };
  }
}
