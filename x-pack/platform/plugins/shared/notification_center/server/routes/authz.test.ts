/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { httpServiceMock } from '@kbn/core/server/mocks';
import { apiPrivileges } from '../api_privileges';
import {
  GET_NOTIFICATIONS_PATH,
  GET_UNREAD_STATUS_PATH,
  MARK_ALL_READ_PATH,
  MARK_READ_PATH,
} from '../../common/routes';
import { registerNotificationRoutes } from '.';
import type { NotificationRouteDeps } from './route_deps';

interface RegisteredRoute {
  config: {
    path: string;
    security?: {
      authz?: { requiredPrivileges?: string[]; extendedPrivileges?: string[] };
    };
  };
}

describe('notification route authorization', () => {
  const register = () => {
    const router = httpServiceMock.createRouter();

    registerNotificationRoutes({
      router,
      core: { getStartServices: jest.fn() },
      logger: loggingSystemMock.createLogger(),
    } as unknown as NotificationRouteDeps);

    const gets: RegisteredRoute[] = (router.get as jest.Mock).mock.calls.map(([config]) => ({
      config,
    }));
    const posts: RegisteredRoute[] = (router.post as jest.Mock).mock.calls.map(([config]) => ({
      config,
    }));

    return { gets, posts };
  };

  it('requires read on the list and unread routes, and reports the update privilege', () => {
    const { gets } = register();

    for (const path of [GET_NOTIFICATIONS_PATH, GET_UNREAD_STATUS_PATH]) {
      expect(gets.find((route) => route.config.path === path)?.config.security?.authz).toEqual({
        requiredPrivileges: [apiPrivileges.readNotifications],
        extendedPrivileges: [apiPrivileges.updateNotifications],
      });
    }
  });

  it('requires the update privilege on mark routes so a read role cannot post', () => {
    const { posts } = register();

    for (const path of [MARK_READ_PATH, MARK_ALL_READ_PATH]) {
      expect(posts.find((route) => route.config.path === path)?.config.security?.authz).toEqual({
        requiredPrivileges: [apiPrivileges.updateNotifications],
      });
    }
  });
});
