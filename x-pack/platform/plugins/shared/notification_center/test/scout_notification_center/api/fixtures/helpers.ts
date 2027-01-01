/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { ApiClientFixture } from '@kbn/scout';
import {
  INTERNAL_HEADERS,
  GET_NOTIFICATIONS_PATH,
  GET_UNREAD_STATUS_PATH,
  MARK_READ_PATH,
  MARK_ALL_READ_PATH,
  MARK_SEEN_PATH,
  NOTIFICATION_DATA_STREAM_NAME,
} from './constants';

export type Severity = 'info' | 'warning' | 'error' | 'critical';

/** The stored-document shape the GET route reads back. */
export interface NotificationDoc {
  '@timestamp': string;
  notification_id: string;
  namespace: string;
  type: string;
  title: string;
  severity: Severity;
  space_ids?: string[];
  /** Target user profile uids. Absent means a system notification that names no user. */
  profile_uid?: string[];
}

export const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

export const makeDoc = (id: string, overrides: Partial<NotificationDoc> = {}): NotificationDoc => ({
  '@timestamp': daysAgo(1),
  notification_id: id,
  namespace: 'inference',
  type: 'modelStatus',
  title: `Title for ${id}`,
  severity: 'info',
  space_ids: ['*'],
  ...overrides,
});

/**
 * Append notifications directly to the backing data stream and wait for them to become
 * searchable. Mirrors how the plugin writes (append-only `create`), so the GET route sees
 * them exactly as produced notifications.
 *
 * Takes the `systemEsClient` fixture: the stream is a system data stream and Scout's `esClient`
 * cannot write it.
 */
export const seedNotifications = async (systemEsClient: Client, docs: NotificationDoc[]) => {
  await systemEsClient.bulk({
    refresh: true,
    operations: docs.flatMap((doc) => [{ create: { _index: NOTIFICATION_DATA_STREAM_NAME } }, doc]),
  });
};

/** Remove every seeded doc for a namespace so suites don't leak state into each other. */
export const clearNotifications = async (esClient: Client, namespace: string) => {
  await esClient.deleteByQuery({
    index: NOTIFICATION_DATA_STREAM_NAME,
    refresh: true,
    query: { term: { namespace } },
    conflicts: 'proceed',
  });
};

/** Remove seeded docs by `notification_id` prefix, for suites sharing a registry namespace. */
export const clearNotificationsByIdPrefix = async (esClient: Client, prefix: string) => {
  await esClient.deleteByQuery({
    index: NOTIFICATION_DATA_STREAM_NAME,
    refresh: true,
    query: { prefix: { notification_id: prefix } },
    conflicts: 'proceed',
  });
};

export type QueryParams = Record<string, string | string[]>;

/** apiClient takes no query option, so encode params into the path (arrays become repeated keys). */
const withQuery = (path: string, params?: QueryParams): string => {
  if (!params) return path;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of Array.isArray(value) ? value : [value]) {
      search.append(key, v);
    }
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
};

/** Call a route as if from a Kibana space, through the `/s/<space>` prefix. */
const inSpace = (path: string, spaceId?: string) => (spaceId ? `s/${spaceId}/${path}` : path);

export const createHelpers = (authHeaderGetter: () => Record<string, string>) => {
  const headers = () => ({ ...INTERNAL_HEADERS, ...authHeaderGetter() });

  return {
    getNotifications: (apiClient: ApiClientFixture, params?: QueryParams, spaceId?: string) =>
      apiClient.get(inSpace(withQuery(GET_NOTIFICATIONS_PATH, params), spaceId), {
        headers: headers(),
        responseType: 'json',
      }),

    getUnreadStatus: (apiClient: ApiClientFixture, spaceId?: string) =>
      apiClient.get(inSpace(GET_UNREAD_STATUS_PATH, spaceId), {
        headers: headers(),
        responseType: 'json',
      }),

    markRead: (apiClient: ApiClientFixture, body: unknown, spaceId?: string) =>
      apiClient.post(inSpace(MARK_READ_PATH, spaceId), {
        headers: headers(),
        body,
        responseType: 'json',
      }),

    markSeen: (apiClient: ApiClientFixture, spaceId?: string) =>
      apiClient.post(inSpace(MARK_SEEN_PATH, spaceId), {
        headers: headers(),
        responseType: 'json',
      }),

    markAllRead: (apiClient: ApiClientFixture, spaceId?: string) =>
      apiClient.post(inSpace(MARK_ALL_READ_PATH, spaceId), {
        headers: headers(),
        responseType: 'json',
      }),
  };
};
