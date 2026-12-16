/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { IUserStorageClient } from '@kbn/core-user-storage-common';
import { ReadStateService } from '../lib/read_state';
import { SEEN_BEFORE_KEY } from '../storage/user_storage';
import { MarkSeenRoute } from './mark_seen';

const createRoute = (client: IUserStorageClient | null) => {
  const response = httpServerMock.createResponseFactory();
  const route = new MarkSeenRoute(
    new ReadStateService(client, loggingSystemMock.createLogger()),
    response
  );
  return { route, response };
};

describe('MarkSeenRoute', () => {
  it('stamps seenBefore for a caller with a profile', async () => {
    const client = { get: jest.fn(), set: jest.fn() } as unknown as IUserStorageClient;
    const { route, response } = createRoute(client);

    await route.handle();

    expect(client.set).toHaveBeenCalledWith(SEEN_BEFORE_KEY, expect.any(String));
    expect(response.ok).toHaveBeenCalledWith({
      body: { success: true, seen_before: expect.any(String) },
    });
  });

  it('is forbidden without a user profile', async () => {
    const { route, response } = createRoute(null);

    await route.handle();

    expect(response.forbidden).toHaveBeenCalled();
  });
});
