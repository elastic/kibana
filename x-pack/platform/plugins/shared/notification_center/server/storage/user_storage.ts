/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UserStorageServiceSetup } from '@kbn/core-user-storage-server';
import {
  OVERRIDES_KEY,
  READ_ALL_BEFORE_DEFAULT,
  READ_ALL_BEFORE_KEY,
  overridesSchema,
  readAllBeforeSchema,
} from '../../common/read_state_storage';

export {
  MAX_OVERRIDES,
  OVERRIDES_KEY,
  READ_ALL_BEFORE_DEFAULT,
  READ_ALL_BEFORE_KEY,
  overridesSchema,
  readAllBeforeSchema,
  readOverrideSchema,
  withMarkedRead,
} from '../../common/read_state_storage';
export type { ReadOverride, ReadOverrides } from '../../common/read_state_storage';

/** Registers the read-state keys; core throws on a duplicate key, so call once. */
export const registerNotificationUserStorage = (userStorage: UserStorageServiceSetup) => {
  userStorage.register({
    [READ_ALL_BEFORE_KEY]: {
      schema: readAllBeforeSchema,
      defaultValue: READ_ALL_BEFORE_DEFAULT,
      scope: 'global',
    },
    [OVERRIDES_KEY]: {
      schema: overridesSchema,
      defaultValue: {},
      scope: 'global',
    },
  });
};
