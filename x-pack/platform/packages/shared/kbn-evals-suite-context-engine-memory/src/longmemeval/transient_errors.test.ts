/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isTransientError, TransientRunError } from './transient_errors';

describe('isTransientError', () => {
  it('retries what the run itself marks as transient', () => {
    expect(isTransientError(new TransientRunError('events did not show'))).toBe(true);
  });

  it.each([500, 502, 503, 504, 408, 429])('retries an HTTP %i', (status) => {
    expect(isTransientError(Object.assign(new Error('x'), { status }))).toBe(true);
  });

  it('reads the status wherever the client puts it', () => {
    expect(isTransientError(Object.assign(new Error('x'), { response: { status: 502 } }))).toBe(
      true
    );
    expect(isTransientError(Object.assign(new Error('x'), { meta: { statusCode: 503 } }))).toBe(
      true
    );
    expect(isTransientError(Object.assign(new Error('x'), { statusCode: 504 }))).toBe(true);
  });

  it.each(['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED'])(
    'retries a dropped connection (%s)',
    (code) => {
      expect(isTransientError(Object.assign(new Error('x'), { code }))).toBe(true);
    }
  );

  it('looks at the cause of the error too', () => {
    const error = Object.assign(new Error('fetch failed'), {
      cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }),
    });

    expect(isTransientError(error)).toBe(true);
  });

  it.each([400, 401, 403, 404, 409, 422])(
    'does not retry an HTTP %i, which the request caused',
    (status) => {
      expect(isTransientError(Object.assign(new Error('x'), { status }))).toBe(false);
    }
  );

  it('does not retry an error with no sign of being transient', () => {
    expect(isTransientError(new Error('The run started no transcript dreaming execution'))).toBe(
      false
    );
    expect(isTransientError('boom')).toBe(false);
    expect(isTransientError(undefined)).toBe(false);
  });
});
