/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaResponseFactory } from '@kbn/core-http-server';
import { lazyObject } from '@kbn/lazy-object';

export const createResponseFactoryMock = (): jest.Mocked<KibanaResponseFactory> =>
  lazyObject({
    ok: jest.fn(),
    created: jest.fn(),
    accepted: jest.fn(),
    noContent: jest.fn(),
    multiStatus: jest.fn(),
    notModified: jest.fn(),
    custom: jest.fn(),
    redirected: jest.fn(),
    badRequest: jest.fn(),
    unauthorized: jest.fn(),
    forbidden: jest.fn(),
    notFound: jest.fn(),
    conflict: jest.fn(),
    unprocessableContent: jest.fn(),
    customError: jest.fn(),
    file: jest.fn(),
  });
