/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFetchError } from '../test_utils/create_fetch_error';
import { describeRequestError } from './describe_request_error';

describe('describeRequestError', () => {
  it("uses the response's status and the server's message", () => {
    const error = createFetchError({
      response: new Response(null, { status: 409, statusText: 'Conflict' }),
      body: { message: 'Boost profile [catalog-fast] is in use' },
    });

    expect(describeRequestError(error, 'catalog-fast')).toEqual({
      name: 'catalog-fast',
      status: '409 Conflict',
      reason: 'Boost profile [catalog-fast] is in use',
    });
  });

  it('leaves out the status text when the response has none', () => {
    const error = createFetchError({
      response: new Response(null, { status: 504 }),
      body: undefined,
    });

    expect(describeRequestError(error)).toEqual({
      name: undefined,
      status: '504',
      reason: 'Request failed',
    });
  });

  it("uses the error's message when there's no response", () => {
    expect(describeRequestError(new Error('Failed to fetch'))).toEqual({
      name: undefined,
      reason: 'Failed to fetch',
    });
  });
});
