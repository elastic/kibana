/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PublicMethodsOf } from '@kbn/utility-types';
import type { OverlayModalStart } from './types';
import type { ModalService } from './modal_service';
import { lazyObject } from '@kbn/lazy-object';

const createStartContractMock = () => {
  const startContract: jest.Mocked<OverlayModalStart> = lazyObject({
    open: jest.fn().mockReturnValue({
      close: jest.fn(),
      onClose: Promise.resolve(),
    }),
    openConfirm: jest.fn().mockResolvedValue(true),
  });
  return startContract;
};

const createMock = () => {
  const mocked: jest.Mocked<PublicMethodsOf<ModalService>> = lazyObject({
    start: jest.fn().mockReturnValue(createStartContractMock()),
  });
  return mocked;
};

export const overlayModalServiceMock = {
  create: createMock,
  createStartContract: createStartContractMock,
};
