/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import {
  GET_NOTIFICATIONS_PATH,
  GET_UNREAD_STATUS_PATH,
  MARK_ALL_READ_PATH,
  MARK_READ_PATH,
  NOTIFICATION_CENTER_API_VERSION,
} from '../common';
import type { NotificationQueryResult, NotificationUnreadStatus } from '../common';

/** Whether the signed-in user has any unread notification. */
export const fetchUnreadStatus = (http: HttpStart): Promise<NotificationUnreadStatus> =>
  http.get(GET_UNREAD_STATUS_PATH, { version: NOTIFICATION_CENTER_API_VERSION });

/** Collapsed notifications for the current user and space. */
export const fetchNotifications = (http: HttpStart): Promise<NotificationQueryResult> =>
  http.get(GET_NOTIFICATIONS_PATH, { version: NOTIFICATION_CENTER_API_VERSION });

/** Mark one notification read for the signed-in user. */
export const markNotificationRead = (http: HttpStart, notificationId: string): Promise<unknown> =>
  http.post(MARK_READ_PATH, {
    version: NOTIFICATION_CENTER_API_VERSION,
    body: JSON.stringify({ notification_id: notificationId }),
  });

/** Advance the user's catch-up marker so every current notification is read. */
export const markAllNotificationsRead = (http: HttpStart): Promise<unknown> =>
  http.post(MARK_ALL_READ_PATH, { version: NOTIFICATION_CENTER_API_VERSION });
