/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, IRouter, Logger } from '@kbn/core/server';
import type { NotificationCenterPluginStart, NotificationCenterStartDependencies } from '../types';
import { apiPrivileges } from '../../common/features';

export type NotificationCenterCoreSetup = CoreSetup<
  NotificationCenterStartDependencies,
  NotificationCenterPluginStart
>;

export interface NotificationRouteDeps {
  router: IRouter;
  core: NotificationCenterCoreSetup;
  logger: Logger;
}

/**
 * Read privilege is required. The All privilege's system-notification API is
 * checked and reported on `request.authzResult` but does not gate the route:
 * a read user still gets the notifications addressed to them.
 */
export const NOTIFICATION_READ_AUTHZ = {
  authz: {
    requiredPrivileges: [apiPrivileges.readNotifications],
    extendedPrivileges: [apiPrivileges.readSystemNotifications],
  },
};

/** Mark routes write the caller's own read state, which the read privilege covers. */
export const NOTIFICATION_MARK_AUTHZ = {
  authz: {
    requiredPrivileges: [apiPrivileges.readNotifications],
  },
};
