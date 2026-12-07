/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import {
  OVERRIDES_KEY,
  READ_ALL_BEFORE_KEY,
  SEEN_BEFORE_KEY,
  overridesSchema,
  withMarkedRead,
  type ReadOverrides,
} from '@kbn/notification-center-plugin/common';

type UserStorage = CoreStart['userStorage'];

const readOverrides = async (userStorage: UserStorage): Promise<ReadOverrides> => {
  const stored = await userStorage.get<ReadOverrides>(OVERRIDES_KEY, {});
  const parsed = overridesSchema.safeParse(stored ?? {});
  return parsed.success ? parsed.data : {};
};

/** Mark one notification read in `core.userStorage`. */
export const markNotificationRead = async (userStorage: UserStorage, id: string): Promise<void> => {
  const overrides = await readOverrides(userStorage);
  await userStorage.set(OVERRIDES_KEY, withMarkedRead(overrides, id));
};

/** Advance the catch-up marker so every current notification is read. */
export const markAllNotificationsRead = async (userStorage: UserStorage): Promise<void> => {
  await userStorage.set(READ_ALL_BEFORE_KEY, new Date().toISOString());
  await userStorage.set(OVERRIDES_KEY, {});
};

/**
 * Record that the bell was opened and everything up to `seenBefore` was shown. Clears the bell
 * dot without touching read state, so the items stay unread in the list. The marker only moves forward.
 */
export const markNotificationsSeen = async (
  userStorage: UserStorage,
  seenBefore: string
): Promise<void> => {
  const current = await userStorage.get<string>(SEEN_BEFORE_KEY, '');
  if (current && Date.parse(current) >= Date.parse(seenBefore)) {
    return;
  }
  await userStorage.set(SEEN_BEFORE_KEY, seenBefore);
};
