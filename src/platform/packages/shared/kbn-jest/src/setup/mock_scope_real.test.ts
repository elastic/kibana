/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readMockScopeToken } from './fixtures/mock_scope_consumer';

test('uses the real module when this file has no mock', () => {
  expect(readMockScopeToken()).toEqual({});
  expect(readMockScopeToken()).toBe(
    jest.requireActual<typeof import('./fixtures/isolation_value')>('./fixtures/isolation_value')
      .token
  );
});
