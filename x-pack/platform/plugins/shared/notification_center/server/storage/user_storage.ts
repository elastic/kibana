/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UserStorageServiceSetup } from '@kbn/core-user-storage-server';
import {
  DISABLED_NAMESPACES_KEY,
  disabledNamespacesSchema,
} from '../../common/notification_preferences';
import {
  OVERRIDES_KEY,
  READ_ALL_BEFORE_DEFAULT,
  READ_ALL_BEFORE_KEY,
  SEEN_BEFORE_KEY,
  overridesSchema,
  readAllBeforeSchema,
  seenBeforeSchema,
} from '../../common/read_state_storage';

export {
  MAX_OVERRIDES,
  OVERRIDES_KEY,
  READ_ALL_BEFORE_DEFAULT,
  READ_ALL_BEFORE_KEY,
  MAX_SEEN_SPACES,
  SEEN_BEFORE_KEY,
  overridesSchema,
  readAllBeforeSchema,
  readOverrideSchema,
  seenBeforeSchema,
  withMarkedRead,
  withSeenAt,
} from '../../common/read_state_storage';
export type {
  ReadOverride,
  ReadOverrides,
  SeenBeforeBySpace,
} from '../../common/read_state_storage';

export {
  DISABLED_NAMESPACES_KEY,
  MAX_DISABLED_NAMESPACES,
  disabledNamespacesSchema,
} from '../../common/notification_preferences';
export type { DisabledNamespaces } from '../../common/notification_preferences';

/** Registers read-state and notification preference keys. Core throws on a duplicate key, so call once. */
export const registerNotificationUserStorage = (userStorage: UserStorageServiceSetup) => {
  userStorage.register({
    [READ_ALL_BEFORE_KEY]: {
      schema: readAllBeforeSchema,
      defaultValue: READ_ALL_BEFORE_DEFAULT,
      scope: 'global',
    },
    [SEEN_BEFORE_KEY]: {
      schema: seenBeforeSchema,
      defaultValue: {},
      scope: 'global',
    },
    [OVERRIDES_KEY]: {
      schema: overridesSchema,
      defaultValue: {},
      scope: 'global',
    },
    [DISABLED_NAMESPACES_KEY]: {
      schema: disabledNamespacesSchema,
      defaultValue: [],
      scope: 'global',
    },
  });
};
