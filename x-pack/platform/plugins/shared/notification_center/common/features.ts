/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Kibana feature id. Registering it lets a space administrator turn the
 * Notification Center off for that space: its API privileges are not granted
 * there, and the routes reject the call.
 */
export const NOTIFICATION_CENTER_FEATURE_ID = 'notificationCenter';

/**
 * UI capabilities. `show` gates the header bell. `update` is granted only by
 * All and tracks the update API privilege (system notifications). Marking a
 * notification read is available with Read, since it writes the caller's own state.
 */
export const uiPrivileges = {
  show: 'show',
  update: 'update',
} as const;
