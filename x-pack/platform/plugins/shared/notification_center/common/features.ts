/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Kibana feature id. Registering it lets a space administrator turn the
 * Notification Center off for that space: the API privileges below are not
 * granted there, and the routes reject the call.
 */
export const NOTIFICATION_CENTER_FEATURE_ID = 'notificationCenter';

/**
 * API privileges granted by the feature.
 * `read` sees notifications addressed to the caller.
 * `read_system` is granted only by the All (admin) privilege and also sees
 * notifications that name no target user.
 */
export const apiPrivileges = {
  readNotifications: `${NOTIFICATION_CENTER_FEATURE_ID}:read`,
  readSystemNotifications: `${NOTIFICATION_CENTER_FEATURE_ID}:read_system`,
} as const;

export const uiPrivileges = {
  show: 'show',
  readSystem: 'read_system',
} as const;
