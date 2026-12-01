/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import {
  notificationQueryParamsSchema,
  notificationReadSchema,
} from '../../common/notification_schema';
import type {
  Notification,
  NotificationListItem,
  NotificationQueryParams,
  NotificationQueryParamsParsed,
  NotificationQueryResult,
} from '../../common/types';
import { NOTIFICATION_DATA_STREAM_NAME } from '../storage/notification_data_stream';
import { buildDisabledNamespaceFilters } from './disabled_namespaces';
import { isReadAt, type NotificationReadState } from './read_state';
import { buildNotificationVisibilityFilters, type NotificationVisibility } from './visibility';

/**
 * Max number of results the client will get back per query. This is enforced on the
 * query results after collapsing duplicates. Meant as an arbitrary start point. Cleanup
 * task on expired notifications should keep real volumes well under it.
 */
export const NOTIFICATION_QUERY_RESULT_LIMIT = 1000;

export interface NotificationQueryDeps {
  esClient: ElasticsearchClient;
  logger: Logger;
}

/**
 * These doc-level filters are applied to the query before collapsing duplicates.
 *
 * @param params - The query parameters parsed from the request.
 * @returns The filter object for the DSL query.
 */
const buildFilters = (
  params: NotificationQueryParamsParsed,
  visibility: NotificationVisibility,
  disabledNamespaces: readonly string[]
): QueryDslQueryContainer[] => {
  const { namespace, type, from, to } = params;
  const filters: QueryDslQueryContainer[] = [
    ...buildNotificationVisibilityFilters(visibility),
    ...buildDisabledNamespaceFilters(disabledNamespaces),
  ];
  if (namespace) {
    filters.push({ term: { namespace } });
  }
  if (type) {
    filters.push({ term: { type } });
  }
  if (from || to) {
    // Caller-supplied instants, passed through unrounded
    filters.push({
      range: { '@timestamp': { ...(from && { gte: from }), ...(to && { lte: to }) } },
    });
  }
  return filters;
};

/**
 * Fetch the notification list
 * - Return only the newest doc per `notification_id`, collapse duplicates.
 * - Filter by the caller's space and audience, then disabled namespaces, namespace, type and time-range.
 * - Sort by newest first.
 * - Annotate results with read state if provided (headless consumers don't have a read state).
 * - Drop a `description` left on documents written before that field was removed.
 */
const withoutLegacyDescription = (notification: Notification): Notification => {
  if (!Object.hasOwn(notification, 'description')) {
    return notification;
  }
  const rest = { ...notification };
  delete (rest as { description?: unknown }).description;
  return rest;
};

export const queryNotifications = async (
  deps: NotificationQueryDeps,
  visibility: NotificationVisibility,
  params: NotificationQueryParams = {},
  readState?: NotificationReadState | Promise<NotificationReadState | undefined>,
  disabledNamespaces: readonly string[] = []
): Promise<NotificationQueryResult> => {
  const { esClient, logger } = deps;
  const validated = notificationQueryParamsSchema.parse(params);

  // Over-fetch by one collapse group so a full page is distinguishable from a truncated one
  const [response, resolvedReadState] = await Promise.all([
    esClient.search<Notification>({
      index: NOTIFICATION_DATA_STREAM_NAME,
      // Elasticsearch creates the stream from its descriptor on the first submitted
      // notification, so until a producer writes one there is no index to read.
      ignore_unavailable: true,
      query: { bool: { filter: buildFilters(validated, visibility, disabledNamespaces) } },
      collapse: { field: 'notification_id' },
      sort: [{ '@timestamp': 'desc' }, { notification_id: 'asc' }],
      size: NOTIFICATION_QUERY_RESULT_LIMIT + 1,
      track_total_hits: false,
    }),
    readState,
  ]);

  const truncated = response.hits.hits.length > NOTIFICATION_QUERY_RESULT_LIMIT;
  const hits = response.hits.hits.slice(0, NOTIFICATION_QUERY_RESULT_LIMIT);

  const items: NotificationListItem[] = [];
  const malformedIds: string[] = [];
  for (const hit of hits) {
    const parsed = notificationReadSchema.safeParse(hit._source);
    if (!parsed.success) {
      malformedIds.push(hit._id ?? 'unknown');
      continue;
    }
    const notification = withoutLegacyDescription(parsed.data);
    items.push(
      resolvedReadState
        ? {
            ...notification,
            isRead: isReadAt(
              resolvedReadState,
              notification.notification_id,
              notification['@timestamp']
            ),
          }
        : notification
    );
  }

  if (malformedIds.length) {
    logger.debug(
      `Dropped ${malformedIds.length} malformed notification docs. Sample: ${malformedIds
        .slice(0, 10)
        .join(', ')}`
    );
  }

  return { items, truncated };
};
