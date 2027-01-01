/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ApiPrivileges } from '@kbn/core-security-server';

/**
 * API privileges for the Notification Center feature.
 * Names come from `ApiPrivileges` (`read_notifications`, `update_notifications`).
 * `read` is on both feature privileges and is enough to mark the caller's own
 * notifications read. `update` is only on All and grants system-notification visibility.
 *
 * Lives on the server because `ApiPrivileges` ships from a server package.
 * The browser gates on UI capabilities (`show`, `update`) instead.
 */
export const apiPrivileges = {
  readNotifications: ApiPrivileges.read('notifications'),
  updateNotifications: ApiPrivileges.update('notifications'),
} as const;
