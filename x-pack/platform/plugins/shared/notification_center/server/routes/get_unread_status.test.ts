/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import {
  OVERRIDES_KEY,
  READ_ALL_BEFORE_DEFAULT,
  READ_ALL_BEFORE_KEY,
} from '../storage/user_storage';
import { GET_UNREAD_STATUS_PATH } from '../../common/routes';
import type { NotificationRouteDeps } from './route_deps';
import { registerGetUnreadStatusRoute } from './get_unread_status';

const registeredHandler = (router: ReturnType<typeof httpServiceMock.createRouter>) => {
  const call = (router.get as jest.Mock).mock.calls.find(
    ([config]) => config.path === GET_UNREAD_STATUS_PATH
  );
  const handler = call?.[1] as
    | ((
        context: unknown,
        request: ReturnType<typeof httpServerMock.createKibanaRequest>,
        response: ReturnType<typeof httpServerMock.createResponseFactory>
      ) => Promise<unknown>)
    | undefined;
  if (!handler) {
    throw new Error('Unread-status route was not registered');
  }
  return handler;
};

describe('GET /internal/notification_center/notifications/_unread_status', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns 403 when the caller has no scoped user profile', async () => {
    const router = httpServiceMock.createRouter();
    const getStartServices = jest.fn().mockResolvedValue([
      {
        userStorage: { asScoped: jest.fn().mockReturnValue(undefined) },
        security: { authc: { getCurrentUser: jest.fn().mockReturnValue(null) } },
      },
    ]);
    registerGetUnreadStatusRoute({
      router,
      core: { getStartServices },
      logger: loggingSystemMock.createLogger(),
    } as unknown as NotificationRouteDeps);
    const handler = registeredHandler(router);
    const response = httpServerMock.createResponseFactory();

    await handler({} as never, httpServerMock.createKibanaRequest({ method: 'get' }), response);

    expect(response.forbidden).toHaveBeenCalledWith({
      body: { message: 'A user profile is required to check unread status.' },
    });
  });

  it('returns 500 when the caller read state cannot be loaded', async () => {
    const router = httpServiceMock.createRouter();
    const client = { get: jest.fn().mockRejectedValue(new Error('user storage unavailable')) };
    const getStartServices = jest.fn().mockResolvedValue([
      {
        userStorage: { asScoped: jest.fn().mockReturnValue(client) },
        security: { authc: { getCurrentUser: jest.fn().mockReturnValue(null) } },
      },
    ]);
    registerGetUnreadStatusRoute({
      router,
      core: { getStartServices },
      logger: loggingSystemMock.createLogger(),
    } as unknown as NotificationRouteDeps);
    const handler = registeredHandler(router);
    const response = httpServerMock.createResponseFactory();

    await handler({} as never, httpServerMock.createKibanaRequest({ method: 'get' }), response);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 500,
      body: { message: 'Failed to load unread status.' },
    });
  });

  it('initializes the first-read horizon before returning the unread status', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-20T00:00:00.000Z'));
    const router = httpServiceMock.createRouter();
    const client = {
      get: jest.fn(async (key: string) => (key === OVERRIDES_KEY ? {} : READ_ALL_BEFORE_DEFAULT)),
      set: jest.fn(),
    };
    const elasticsearch = elasticsearchServiceMock.createStart();
    elasticsearch.client.asInternalUser.search.mockResolvedValue({
      hits: {
        hits: [
          {
            _id: 'backlog-doc',
            _source: {
              notification_id: 'backlog',
              '@timestamp': '2026-07-10T00:00:00.000Z',
            },
          },
        ],
      },
    } as never);
    const getStartServices = jest.fn().mockResolvedValue([
      {
        elasticsearch,
        userStorage: { asScoped: jest.fn().mockReturnValue(client) },
        security: { authc: { getCurrentUser: jest.fn().mockReturnValue(null) } },
      },
    ]);
    registerGetUnreadStatusRoute({
      router,
      core: { getStartServices },
      logger: loggingSystemMock.createLogger(),
    } as unknown as NotificationRouteDeps);
    const handler = registeredHandler(router);
    const response = httpServerMock.createResponseFactory();

    await handler({} as never, httpServerMock.createKibanaRequest({ method: 'get' }), response);

    expect(client.set).toHaveBeenCalledWith(READ_ALL_BEFORE_KEY, '2026-07-20T00:00:00.000Z');
    expect(response.ok).toHaveBeenCalledWith({
      body: { hasUnread: false, unreadCount: 0, capped: false },
    });
  });
});
