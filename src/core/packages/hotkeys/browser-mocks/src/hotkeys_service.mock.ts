/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type { HotkeysService } from '@kbn/core-hotkeys-browser-internal';
import type {
  AppScopedHotkeys,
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

const createAppScopedMock = (): jest.Mocked<AppScopedHotkeys> =>
  lazyObject({
    register: jest.fn().mockImplementation(({ id }) => createHandleMock(id)),
    registerMany: jest.fn().mockReturnValue(jest.fn()),
    dispose: jest.fn(),
  });

const createSetupContractMock = (): jest.Mocked<HotkeysSetup> => lazyObject({});

const createStartContractMock = (): jest.Mocked<HotkeysStart> => {
  const registrations$ = new BehaviorSubject<ReadonlyArray<HotkeyRegistration>>([]);

  return lazyObject({
    register: jest.fn().mockImplementation(({ id }) => createHandleMock(id)),
    registerMany: jest.fn().mockReturnValue(jest.fn()),
    forApp: jest.fn().mockImplementation(() => createAppScopedMock()),
    getRegistrations$: jest.fn().mockReturnValue(registrations$.asObservable()),
  });
};

const createServiceMock = (): jest.Mocked<PublicMethodsOf<HotkeysService>> =>
  lazyObject({
    setup: jest.fn().mockReturnValue(createSetupContractMock()),
    start: jest.fn().mockReturnValue(createStartContractMock()),
    stop: jest.fn(),
  });

export const hotkeysServiceMock = {
  create: createServiceMock,
  createSetupContract: createSetupContractMock,
  createStartContract: createStartContractMock,
  createHandle: createHandleMock,
  createAppScoped: createAppScopedMock,
};
