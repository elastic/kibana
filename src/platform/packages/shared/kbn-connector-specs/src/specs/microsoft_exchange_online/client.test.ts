/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { userUrl, withGraphError } from './client';

describe('userUrl', () => {
  it('puts the mailbox in one encoded path segment', () => {
    expect(userUrl('analyst@contoso.com')).toBe(
      'https://graph.microsoft.com/v1.0/users/analyst%40contoso.com'
    );
    expect(userUrl('a/b?c#d')).toBe('https://graph.microsoft.com/v1.0/users/a%2Fb%3Fc%23d');
  });
});

describe('withGraphError', () => {
  const axiosError = (status: number, data: unknown) =>
    Object.assign(new Error(`Request failed with status code ${status}`), {
      isAxiosError: true,
      response: { status, data, headers: { 'retry-after': '10' } },
    });

  it('adds the Graph error code and message and rethrows the same error', () => {
    const error = axiosError(404, {
      error: { code: 'ErrorItemNotFound', message: 'The specified object was not found.' },
    });
    expect(() => withGraphError(error)).toThrow(error);
    expect(error.message).toBe(
      'Request failed with status code 404: ErrorItemNotFound: The specified object was not found.'
    );
    expect(error.response.headers['retry-after']).toBe('10');
  });

  it('leaves the message as it is when the body has no Graph error', () => {
    const error = axiosError(503, '');
    expect(() => withGraphError(error)).toThrow('Request failed with status code 503');
    expect(error.message).toBe('Request failed with status code 503');
  });

  it('rethrows an error that is not an HTTP error unchanged', () => {
    const error = new Error('socket hang up');
    expect(() => withGraphError(error)).toThrow('socket hang up');
  });
});
