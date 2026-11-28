/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';
import type {
  HotkeyHandle,
  HotkeyRegistration,
  HotkeysSetup,
  HotkeysStart,
} from '@kbn/core-hotkeys-browser';
import { lazyObject } from '@kbn/lazy-object';

const createHandleMock = (id = 'mock:hotkey'): jest.Mocked<HotkeyHandle> =>
  lazyObject({
    id,
    update: jest.fn(),
    unregister: jest.fn(),
  });

const createSetupContractMock = (): jest.Mocked<HotkeysSetup> => lazyObject({});

const createStartContractMock = (): jest.Mocked<HotkeysStart> => {
  const registrations$ = new BehaviorSubject<ReadonlyArray<HotkeyRegistration>>([]);

  return lazyObject({
    register: jest.fn().mockImplementation(({ id }) => createHandleMock(id)),
    registerMany: jest.fn().mockReturnValue(jest.fn()),
    getRegistrations$: jest.fn().mockReturnValue(registrations$.asObservable()),
  });
};

export const hotkeysServiceMock = {
  createSetupContract: createSetupContractMock,
  createStartContract: createStartContractMock,
  createHandle: createHandleMock,
};
