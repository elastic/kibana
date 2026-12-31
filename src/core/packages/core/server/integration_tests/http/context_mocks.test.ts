/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { IncomingMessage } from 'http';

it('does not patch HTTP requests when importing context mocks', async () => {
  const before = Object.getOwnPropertyDescriptors(IncomingMessage.prototype);
  const { contextServiceMock } = await import('@kbn/core-http-server-internal/context.mocks');

  expect(contextServiceMock.create()).toBeDefined();
  expect(Object.getOwnPropertyDescriptors(IncomingMessage.prototype)).toEqual(before);
});
