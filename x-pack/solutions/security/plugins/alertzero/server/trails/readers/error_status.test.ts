/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  getErrorStatusCode,
  isForbidden,
  isIndexNotFound,
  unavailableFromReadError,
} from './error_status';

const esResponseError = (statusCode: number, body: unknown): errors.ResponseError =>
  new errors.ResponseError({
    body,
    statusCode,
    headers: {},
    warnings: [],
    meta: {} as never,
  });

const indexNotFound = esResponseError(404, {
  error: { type: 'index_not_found_exception', reason: 'no such index [x]' },
  status: 404,
});

describe('getErrorStatusCode', () => {
  it('reads statusCode, then meta.statusCode, then output.statusCode', () => {
    expect(getErrorStatusCode({ statusCode: 403, meta: { statusCode: 500 } })).toBe(403);
    expect(getErrorStatusCode({ meta: { statusCode: 404 }, output: { statusCode: 500 } })).toBe(
      404
    );
    expect(getErrorStatusCode({ output: { statusCode: 403 } })).toBe(403);
  });

  it('reads the status of a real Elasticsearch ResponseError', () => {
    expect(
      getErrorStatusCode(esResponseError(403, { error: { type: 'security_exception' } }))
    ).toBe(403);
  });

  it('is undefined for errors without a status and for non-objects', () => {
    expect(getErrorStatusCode(new Error('boom'))).toBeUndefined();
    expect(getErrorStatusCode('403')).toBeUndefined();
    expect(getErrorStatusCode(null)).toBeUndefined();
    expect(getErrorStatusCode({ statusCode: '403' })).toBeUndefined();
  });
});

describe('isForbidden', () => {
  it('is true for ES-shaped, meta-shaped and Boom-shaped 403s only', () => {
    expect(isForbidden({ statusCode: 403 })).toBe(true);
    expect(isForbidden({ meta: { statusCode: 403 } })).toBe(true);
    expect(isForbidden({ output: { statusCode: 403 } })).toBe(true);
    expect(isForbidden({ statusCode: 404 })).toBe(false);
    expect(isForbidden(new Error('403'))).toBe(false);
  });
});

describe('isIndexNotFound', () => {
  it('is true for a 404 ResponseError whose body names index_not_found_exception', () => {
    expect(isIndexNotFound(indexNotFound)).toBe(true);
  });

  it('is true for a 404 whose message names it', () => {
    expect(
      isIndexNotFound(Object.assign(new Error('index_not_found_exception'), { statusCode: 404 }))
    ).toBe(true);
  });

  it('is false for other 404s, other statuses carrying the type, and plain errors', () => {
    expect(
      isIndexNotFound(esResponseError(404, { error: { type: 'resource_not_found_exception' } }))
    ).toBe(false);
    expect(
      isIndexNotFound(esResponseError(403, { error: { type: 'index_not_found_exception' } }))
    ).toBe(false);
    expect(isIndexNotFound(new Error('index_not_found_exception'))).toBe(false);
  });
});

describe('unavailableFromReadError', () => {
  it('maps 403 to forbidden and a missing index to not_found, logging a warning', () => {
    const logger = loggingSystemMock.createLogger();

    expect(unavailableFromReadError({ statusCode: 403 }, 'x', logger)).toEqual({
      kind: 'unavailable',
      reason: 'forbidden',
    });
    expect(unavailableFromReadError(indexNotFound, 'x', logger)).toEqual({
      kind: 'unavailable',
      reason: 'not_found',
    });
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('leaves every other error to the caller', () => {
    const logger = loggingSystemMock.createLogger();

    expect(unavailableFromReadError(new Error('boom'), 'x', logger)).toBeUndefined();
    expect(unavailableFromReadError({ statusCode: 500 }, 'x', logger)).toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
