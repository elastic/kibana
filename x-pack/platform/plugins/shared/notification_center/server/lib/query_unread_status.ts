/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import { z, isoDateTime } from '@kbn/zod';
import { Logger } from '@kbn/core-di';
import { InternalElasticsearchClient } from '@kbn/core-di-server';
import type { ElasticsearchClient, Logger as ILogger } from '@kbn/core/server';
import { notificationIdSchema } from '../../common/notification_schema';
import type { NotificationUnreadStatus } from '../../common/types';
import { NOTIFICATION_DATA_STREAM_NAME } from '../storage/notification_data_stream';
import { buildDisabledNamespaceFilters } from './disabled_namespaces';
import { isReadAt, type NotificationReadState } from './read_state';
import { buildNotificationVisibilityFilters, type NotificationVisibility } from './visibility';

const unreadStatusSourceSchema = z.object({
  notification_id: notificationIdSchema,
  '@timestamp': isoDateTime(),
});

type UnreadStatusSource = z.infer<typeof unreadStatusSourceSchema>;

/** Tooltip shows this many, then "{cap}+". One extra hit is what tells us the cap was passed. */
export const UNREAD_COUNT_CAP = 99;

/** Answers the bell badge's unread count. */
@injectable()
export class UnreadStatusService {
  constructor(
    @inject(InternalElasticsearchClient) private readonly esClient: ElasticsearchClient,
    @inject(Logger) private readonly logger: ILogger
  ) {}

  /**
   * Unread count for the bell tooltip.
   *
   * Copies an override already covers (`read` and not newer than `markedAt`) are excluded in the
   * query, so the search asks for just `cap + 1` collapsed groups however many overrides exist.
   * A newer copy of an overridden id stays in, as it is unread again. The extra group is how we
   * know the count passed the cap. The response reports `min(count, cap)` and `capped`.
   */
  public async query(
    readState: NotificationReadState,
    visibility: NotificationVisibility,
    disabledNamespaces: readonly string[] = []
  ): Promise<NotificationUnreadStatus> {
    const { overrides, readAllBefore, seenBeforeBySpace } = readState;
    // Only the bell opened in this space counts: another space's marker says nothing about the
    // notifications scoped to this one.
    const seenBefore = seenBeforeBySpace?.[visibility.spaceId];
    // The dot only counts what arrived after the bell was last opened. Unseen-but-unread items
    // stay unread in the list. `isReadAt` still checks overrides against the stricter read marker.
    const dotHorizon =
      seenBefore && Date.parse(seenBefore) > Date.parse(readAllBefore) ? seenBefore : readAllBefore;
    const coveredByOverride = Object.entries(overrides)
      .filter(([, override]) => override.read)
      .map(([id, override]) => ({
        bool: {
          filter: [
            { term: { notification_id: id } },
            { range: { '@timestamp': { lte: override.markedAt } } },
          ],
        },
      }));
    const response = await this.esClient.search<UnreadStatusSource>({
      index: NOTIFICATION_DATA_STREAM_NAME,
      // No stream until a producer submits the first notification, same as `NotificationQueryService`.
      ignore_unavailable: true,
      // Encodes the read-state invariant that nothing at or before the marker can be unread, which
      // `isReadAt` still enforces per hit. An override can only postdate the marker, never precede
      // it. Pruning here is what makes polling cheap: `can_match` skips whole backing indices.
      query: {
        bool: {
          filter: [
            { range: { '@timestamp': { gt: dotHorizon } } },
            ...buildNotificationVisibilityFilters(visibility),
            ...buildDisabledNamespaceFilters(disabledNamespaces),
          ],
          ...(coveredByOverride.length > 0 && { must_not: coveredByOverride }),
        },
      },
      _source: ['notification_id', '@timestamp'],
      collapse: { field: 'notification_id' },
      sort: [{ '@timestamp': 'desc' }, { notification_id: 'asc' }],
      // `cap + 1` unread groups is enough to know the tooltip should say "99+". `isReadAt` below
      // stays as the source of truth should the query exclusions ever drift from it.
      size: UNREAD_COUNT_CAP + 1,
      track_total_hits: false,
    });

    let unreadCount = 0;
    for (const hit of response.hits.hits) {
      const parsed = unreadStatusSourceSchema.safeParse(hit._source);
      if (!parsed.success) {
        // The range filter already placed this hit past the read horizon, and without a
        // `notification_id` there is no override to check it against. A badge that wrongly shows a
        // dot costs the user one click; one that hides unread notifications is never noticed.
        this.logger.debug(`Treating malformed notification doc ${hit._id ?? 'unknown'} as unread.`);
        unreadCount += 1;
      } else {
        const { notification_id: id, '@timestamp': timestamp } = parsed.data;
        if (!isReadAt(readState, id, timestamp)) {
          unreadCount += 1;
        }
      }
      if (unreadCount > UNREAD_COUNT_CAP) {
        return { hasUnread: true, unreadCount: UNREAD_COUNT_CAP, capped: true };
      }
    }

    return { hasUnread: unreadCount > 0, unreadCount, capped: false };
  }
}
