/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IRouter } from '@kbn/core-http-server';
import { createKibanaRequestMock, createFakeKibanaRequestMock } from './request/request.mock';
import { createResponseFactoryMock } from './response/response.mock';
import { createVersionedRouterMock, type MockedVersionedRouter } from './versioned_router.mock';
import { lazyObject } from '@kbn/lazy-object';

export type RouterMock = jest.Mocked<IRouter<any>> & { versioned: MockedVersionedRouter };

function createRouterMock({ routerPath = '' }: { routerPath?: string } = {}): RouterMock {
  return lazyObject({
    routerPath,
    get: jest.fn(),
    post: jest.fn(),
    delete: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    getRoutes: jest.fn(),
    handleLegacyErrors: jest.fn().mockImplementation((handler) => handler),
    versioned: createVersionedRouterMock(),
  });
}

export const mockRouter = {
  create: createRouterMock,
  createKibanaRequest: createKibanaRequestMock,
  createFakeKibanaRequest: createFakeKibanaRequestMock,
  createResponseFactory: createResponseFactoryMock,
};
