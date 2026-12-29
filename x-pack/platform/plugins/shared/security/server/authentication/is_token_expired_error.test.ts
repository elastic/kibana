/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import Boom from '@hapi/boom';

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';

import { isTokenExpiredError } from './is_token_expired_error';

describe('isTokenExpiredError', () => {
  it.each([
    { error: { reason: 'token expired' } },
    { error: { caused_by: { authentication_error_code: '0x7E0116' } } },
    { error: { caused_by: { authentication_error_code: '0xBF708D' } } },
  ])('recognizes scoped expiry: %j', (body) => {
    const error = new errors.ResponseError(
      elasticsearchServiceMock.createApiResponse({ statusCode: 401, body })
    );
    expect(isTokenExpiredError(error)).toBe(true);
  });

  it.each([
    { type: 'security_exception', reason: 'token expired' },
    { type: 'security_exception', caused_by: { authentication_error_code: '0x7E0116' } },
    { type: 'security_exception', caused_by: { authentication_error_code: '0xBF708D' } },
  ])('unwraps a grant expiry only on the grant path: %j', (cause) => {
    const error = new errors.ResponseError(
      elasticsearchServiceMock.createApiResponse({
        statusCode: 403,
        body: { error: { reason: 'Failed to authenticate api key grant', caused_by: cause } },
      })
    );
    expect(isTokenExpiredError(error)).toBe(false);
    expect(isTokenExpiredError(error, true)).toBe(true);
  });

  it.each([
    { statusCode: 401, body: { error: { reason: 'invalid token' } } },
    { statusCode: 403, body: { error: { reason: 'token expired' } } },
    {
      statusCode: 403,
      body: {
        error: {
          reason: 'Failed to authenticate api key grant',
          caused_by: { type: 'security_exception', reason: 'permission denied' },
        },
      },
    },
    { statusCode: 503, body: { error: { reason: 'token expired' } } },
    {
      statusCode: 403,
      body: { error: { caused_by: { authentication_error_code: '0xBF708D' } } },
    },
    {
      statusCode: 401,
      body: { error: { caused_by: { authentication_error_code: '0x28D520' } } },
    },
  ])('rejects non-expiry error: %j', (response) => {
    const error = new errors.ResponseError(
      elasticsearchServiceMock.createApiResponse<typeof response.body>(response)
    );
    expect(isTokenExpiredError(error, true)).toBe(false);
  });

  it.each(['0x7E0116', '0xBF708D'])(
    'recognizes the direct UIAM error payload with code %s',
    (code) => {
      const error = Boom.unauthorized('expired UIAM token');
      Object.assign(error.output, { payload: { error: { code } } });
      expect(isTokenExpiredError(error)).toBe(true);
    }
  );

  it('rejects other direct UIAM errors and other 401s', () => {
    const missing = Boom.unauthorized('missing UIAM API key');
    Object.assign(missing.output, { payload: { error: { code: '0x28D520' } } });
    expect(isTokenExpiredError(missing)).toBe(false);
    const forbidden = Boom.forbidden('deprecated second factor');
    Object.assign(forbidden.output, { payload: { error: { code: '0xBF708D' } } });
    expect(isTokenExpiredError(forbidden)).toBe(false);
    expect(isTokenExpiredError(Boom.unauthorized('invalid credential'))).toBe(false);
    expect(isTokenExpiredError(new Error('token expired'))).toBe(false);
  });

  it('rejects a UIAM error with a null JSON body', () => {
    const error = Boom.unauthorized('empty UIAM error');
    Object.assign(error.output, { payload: null });
    expect(isTokenExpiredError(error)).toBe(false);
  });
});
