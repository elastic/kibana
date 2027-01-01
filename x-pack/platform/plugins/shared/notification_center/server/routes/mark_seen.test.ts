/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { KibanaRequest } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { IUserStorageClient } from '@kbn/core-user-storage-common';
import { ReadStateService } from '../lib/read_state';
import { SpaceAvailabilityService } from '../lib/space_availability';
import { SEEN_BEFORE_KEY } from '../storage/user_storage';
import { MarkSeenRoute } from './mark_seen';

const createRoute = (
  client: IUserStorageClient | null,
  spaceId = 'default',
  disabledFeatures: string[] = []
) => {
  const response = httpServerMock.createResponseFactory();
  const request = { spaceId } as unknown as KibanaRequest;
  const spaces = {
    spacesService: {
      getActiveSpace: jest.fn().mockResolvedValue({ id: spaceId, disabledFeatures }),
    },
  } as unknown as SpacesPluginStart;
  const route = new MarkSeenRoute(
    new ReadStateService(client, loggingSystemMock.createLogger()),
    new SpaceAvailabilityService(spaces, request),
    request,
    response
  );
  return { route, response };
};

describe('MarkSeenRoute', () => {
  it('returns 403 when the feature is disabled in the space', async () => {
    const client = { get: jest.fn(), set: jest.fn() } as unknown as IUserStorageClient;
    const { route, response } = createRoute(client, 'ops', ['notificationCenter']);

    await route.handle();

    expect(client.set).not.toHaveBeenCalled();
    expect(response.forbidden).toHaveBeenCalledWith({
      body: { message: 'Notification Center is disabled in this space.' },
    });
  });

  it('stamps seenBefore for a caller with a profile', async () => {
    const client = { get: jest.fn(), set: jest.fn() } as unknown as IUserStorageClient;
    const { route, response } = createRoute(client);

    await route.handle();

    expect(client.set).toHaveBeenCalledWith(SEEN_BEFORE_KEY, { default: expect.any(String) });
    expect(response.ok).toHaveBeenCalledWith({
      body: { success: true, seen_before: expect.any(String) },
    });
  });

  it('stamps only the current space and keeps the markers of the others', async () => {
    const client = {
      get: jest.fn().mockResolvedValue({ default: '2026-07-01T00:00:00.000Z' }),
      set: jest.fn(),
    } as unknown as IUserStorageClient;
    const { route } = createRoute(client, 'ops');

    await route.handle();

    expect(client.set).toHaveBeenCalledWith(SEEN_BEFORE_KEY, {
      default: '2026-07-01T00:00:00.000Z',
      ops: expect.any(String),
    });
  });

  it('is forbidden without a user profile', async () => {
    const { route, response } = createRoute(null);

    await route.handle();

    expect(response.forbidden).toHaveBeenCalled();
  });
});
