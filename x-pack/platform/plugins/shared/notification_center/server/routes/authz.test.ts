/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiPrivileges } from '../api_privileges';
import { REGISTRY_EXTENDED_PRIVILEGES } from '../lib/type_privileges';
import { GetNotificationsRoute } from './get_notifications';
import { GetUnreadStatusRoute } from './get_unread_status';
import { MarkAllReadRoute } from './mark_all_read';
import { MarkReadRoute } from './mark_read';

describe('notification route authorization', () => {
  it('requires read on the list and unread routes, and reports the update privilege', () => {
    for (const route of [GetNotificationsRoute, GetUnreadStatusRoute]) {
      expect(route.security.authz).toEqual({
        requiredPrivileges: [apiPrivileges.readNotifications],
        extendedPrivileges: [
          apiPrivileges.updateNotifications,
          ...REGISTRY_EXTENDED_PRIVILEGES,
        ],
      });
    }
  });

  it('requires only read on mark routes since they only change the callers own read state', () => {
    for (const route of [MarkReadRoute, MarkAllReadRoute]) {
      expect(route.security.authz).toEqual({
        requiredPrivileges: [apiPrivileges.readNotifications],
      });
    }
  });
});
