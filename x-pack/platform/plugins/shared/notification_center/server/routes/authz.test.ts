/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NOTIFICATION_REGISTRY } from '../../common/notification_registry';
import { collectLeafPrivileges } from '../lib/type_privileges';
import { apiPrivileges } from '../api_privileges';
import { GetNotificationsRoute } from './get_notifications';
import { GetUnreadStatusRoute } from './get_unread_status';
import { MarkAllReadRoute } from './mark_all_read';
import { MarkReadRoute } from './mark_read';
import { MarkSeenRoute } from './mark_seen';

describe('notification route authorization', () => {
  it('requires read on the list and unread routes, and reports the update privilege', () => {
    for (const route of [GetNotificationsRoute, GetUnreadStatusRoute]) {
      expect(route.security.authz).toEqual({
        requiredPrivileges: [apiPrivileges.readNotifications],
        extendedPrivileges: [
          apiPrivileges.updateNotifications,
          ...collectLeafPrivileges(NOTIFICATION_REGISTRY),
        ],
      });
    }
  });

  it('requires only read on mark routes since they only change the callers own read state', () => {
    for (const route of [MarkReadRoute, MarkAllReadRoute, MarkSeenRoute]) {
      expect(route.security.authz).toEqual({
        requiredPrivileges: [apiPrivileges.readNotifications],
      });
    }
  });
});
