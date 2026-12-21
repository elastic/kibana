/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { unauthorized } from '@hapi/boom';
import { wrapError } from './wrap_error';

describe('wrapError', () => {
  it('preserves a Boom error and its response headers', () => {
    const error = unauthorized('Access denied');
    error.output.headers['WWW-Authenticate'] = 'Basic';

    expect(wrapError(error)).toEqual({
      body: { message: error },
      headers: error.output.headers,
      statusCode: 401,
    });
  });

  it('includes the original response body for non-server errors', () => {
    const error = Object.assign(new Error('Bad request'), {
      statusCode: 400,
      body: { reason: 'invalid' },
    });

    expect(wrapError(error)).toMatchObject({
      body: { attributes: { body: error.body } },
      statusCode: 400,
    });
  });

  it('does not expose the original response body for server errors', () => {
    const error = Object.assign(new Error('Internal error'), {
      status: 500,
      body: { secret: 'private' },
    });

    expect(wrapError(error).body).not.toHaveProperty('attributes');
  });
});
