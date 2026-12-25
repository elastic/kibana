/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isNotFoundError } from './is_not_found_error';

describe('isNotFoundError', () => {
  it('is true for a request the server answered with a 404', () => {
    expect(isNotFoundError({ response: { status: 404 } })).toBe(true);
  });

  it('is false for any other status, a request that got no answer, and no error', () => {
    expect(isNotFoundError({ response: { status: 500 } })).toBe(false);
    expect(isNotFoundError(new Error('Failed to fetch'))).toBe(false);
    expect(isNotFoundError(undefined)).toBe(false);
  });
});
