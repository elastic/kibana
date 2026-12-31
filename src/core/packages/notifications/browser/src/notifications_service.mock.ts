/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DeeplyMockedKeys } from '@kbn/utility-types-jest';
import type { NotificationsSetup, NotificationsStart } from './notifications_contracts';
import { toastsServiceMock } from './toasts/toasts_service.mock';
import { feedbackServiceMock } from './feedback/feedback_service.mock';
import { toursServiceMock } from './tours/tours_service.mock';
import { screenReaderServiceMock } from './screen_reader/screen_reader_service.mock';
import { createNotificationCoordinatorMock } from './notification_coordinator.mock';

import { lazyObject } from '@kbn/lazy-object';

const createSetupContractMock = () => {
  const setupContract: DeeplyMockedKeys<NotificationsSetup> = lazyObject({
    // we have to suppress type errors until decide how to mock es6 class
    toasts: toastsServiceMock.createSetupContract(),
    coordinator: createNotificationCoordinatorMock(),
  });
  return setupContract;
};

const createStartContractMock = () => {
  const startContract: DeeplyMockedKeys<NotificationsStart> = lazyObject({
    // we have to suppress type errors until decide how to mock es6 class
    toasts: toastsServiceMock.createStartContract(),
    showErrorDialog: jest.fn(),
    feedback: feedbackServiceMock.createStartContract(),
    tours: toursServiceMock.createStartContract(),
    screenReader: screenReaderServiceMock.createStartContract(),
  });
  return startContract;
};

/**
 * This is declared internally to avoid a circular dependency issue
 */
export interface NotificationsServiceContract {
  setup: typeof createSetupContractMock;
  start: ({ targetDomElement }: { targetDomElement: HTMLElement }) => NotificationsStart;
  stop: () => void;
}

const createMock = () => {
  const mocked: jest.Mocked<NotificationsServiceContract> = lazyObject({
    setup: jest.fn().mockReturnValue(createSetupContractMock()),
    start: jest.fn().mockReturnValue(createStartContractMock()),
    stop: jest.fn(),
  });

  return mocked;
};

export const notificationServiceMock = {
  create: createMock,
  createSetupContract: createSetupContractMock,
  createStartContract: createStartContractMock,
};
