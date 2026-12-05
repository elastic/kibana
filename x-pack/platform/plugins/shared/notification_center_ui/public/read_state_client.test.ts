/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { OVERRIDES_KEY, READ_ALL_BEFORE_KEY } from '@kbn/notification-center-plugin/common';
import { markAllNotificationsRead, markNotificationRead } from './read_state_client';

describe('read state client', () => {
  const createStorage = (overrides: Record<string, unknown> = {}) => {
    const core = coreMock.createStart();
    const store = new Map<string, unknown>(Object.entries(overrides));
    (core.userStorage.get as jest.Mock).mockImplementation(async (key: string, fallback: unknown) =>
      store.has(key) ? store.get(key) : fallback
    );
    (core.userStorage.set as jest.Mock).mockImplementation(async (key: string, value: unknown) => {
      store.set(key, value);
      return value;
    });
    return { userStorage: core.userStorage, store };
  };

  it('writes a read override for one notification', async () => {
    const { userStorage, store } = createStorage();
    await markNotificationRead(userStorage, 'inference:modelStatus:elser:deprecated');

    expect(userStorage.set).toHaveBeenCalledWith(
      OVERRIDES_KEY,
      expect.objectContaining({
        'inference:modelStatus:elser:deprecated': expect.objectContaining({ read: true }),
      })
    );
    expect(store.get(OVERRIDES_KEY)).toEqual(
      expect.objectContaining({
        'inference:modelStatus:elser:deprecated': expect.objectContaining({ read: true }),
      })
    );
  });

  it('advances the catch-up marker and clears overrides', async () => {
    const { userStorage } = createStorage({
      [OVERRIDES_KEY]: {
        'inference:modelStatus:elser:deprecated': {
          read: true,
          markedAt: '2026-01-01T00:00:00.000Z',
        },
      },
    });

    await markAllNotificationsRead(userStorage);

    expect(userStorage.set).toHaveBeenCalledWith(READ_ALL_BEFORE_KEY, expect.any(String));
    expect(userStorage.set).toHaveBeenCalledWith(OVERRIDES_KEY, {});
  });
});
