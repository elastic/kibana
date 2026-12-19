/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NOTIFICATION_REGISTRY } from '../common/notification_registry';
import { apiPrivileges } from './api_privileges';
import { collectLeafPrivileges } from './lib/type_privileges';

/**
 * Read privilege is required to call the list and unread-status routes.
 * The All privilege's update API is checked and reported on `request.authzResult`
 * but does not gate the route: a read user still gets the notifications
 * addressed to them. System notifications that name no user are visible to callers granted
 * the update privilege. The privileges that registry types gate on (`visible_with_privilege`)
 * are reported the same way, so each request knows which types the caller may see
 * (see `resolveNotificationVisibility`).
 */
export const NOTIFICATION_READ_AUTHZ = {
  authz: {
    requiredPrivileges: [apiPrivileges.readNotifications],
    // Reported on `request.authzResult`, never gating. A type with no declaration needs none.
    extendedPrivileges: [
      apiPrivileges.updateNotifications,
      ...collectLeafPrivileges(NOTIFICATION_REGISTRY),
    ],
  },
};

/** Mark routes change only the caller's own read state, so Read is enough. */
export const NOTIFICATION_MARK_AUTHZ = {
  authz: {
    requiredPrivileges: [apiPrivileges.readNotifications],
  },
};
