/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { getBackpressureReason, isTaskRunEsPressureError } from './backpressure_reason';
import { BulkUpdateError, MsearchError } from './errors';
import { createEsResponseError } from '../test_utils';

describe('getBackpressureReason()', () => {
  test('classifies cluster_block_exception before anything else', () => {
    expect(
      getBackpressureReason(
        new BulkUpdateError({
          statusCode: 403,
          message: 'blocked',
          type: 'cluster_block_exception',
        })
      )
    ).toBe('cluster_block');
  });

  test('classifies too many requests errors', () => {
    expect(
      getBackpressureReason(SavedObjectsErrorHelpers.createTooManyRequestsError('a', 'b'))
    ).toBe('too_many_requests');
    expect(getBackpressureReason(new MsearchError(429))).toBe('too_many_requests');
    expect(
      getBackpressureReason(new BulkUpdateError({ statusCode: 429, type: 'too_many_requests' }))
    ).toBe('too_many_requests');
  });

  test('classifies ES unavailable errors', () => {
    expect(
      getBackpressureReason(
        SavedObjectsErrorHelpers.decorateEsUnavailableError(new Error('unavailable'))
      )
    ).toBe('es_unavailable');
  });

  test('classifies "cannot execute [inline] scripts" errors', () => {
    const scriptError = new Error('cannot execute [inline] scripts error') as Error & {
      meta: unknown;
    };
    scriptError.meta = {
      body: { error: { caused_by: { reason: 'cannot execute [inline] scripts' } } },
    };
    expect(getBackpressureReason(scriptError)).toBe('script_error');
  });

  test('classifies msearch and bulk 5xx errors', () => {
    expect(getBackpressureReason(new MsearchError(503))).toBe('msearch_5xx');
    expect(
      getBackpressureReason(new BulkUpdateError({ statusCode: 500, type: 'server_error' }))
    ).toBe('bulk_5xx');
  });

  test('returns null for errors Task Manager does not back off on', () => {
    expect(getBackpressureReason(new Error('some unrelated error'))).toBeNull();
  });

  describe('raw Elasticsearch client errors', () => {
    test.each([
      [429, 'too_many_requests'],
      [503, 'es_unavailable'],
      [500, 'general_error'],
      [502, 'general_error'],
      [504, 'general_error'],
    ])('classifies a response error with status %s as %s', (statusCode, reason) => {
      expect(getBackpressureReason(createEsResponseError(statusCode))).toBe(reason);
    });

    test.each([400, 401, 403, 404, 409, 413])(
      'returns null for a response error with status %s',
      (statusCode) => {
        expect(getBackpressureReason(createEsResponseError(statusCode))).toBeNull();
      }
    );

    test.each([
      ['TimeoutError', new errors.TimeoutError('Request timed out')],
      ['ConnectionError', new errors.ConnectionError('connect ECONNREFUSED')],
      [
        'NoLivingConnectionsError',
        new errors.NoLivingConnectionsError(
          'There are no living connections',
          elasticsearchServiceMock.createApiResponse()
        ),
      ],
    ])('classifies a %s as es_unavailable', (_name, error) => {
      expect(getBackpressureReason(error)).toBe('es_unavailable');
    });

    test('returns null for an aborted request', () => {
      expect(getBackpressureReason(new errors.RequestAbortedError('Request aborted'))).toBeNull();
    });

    test('classifies a cluster_block_exception response as cluster_block', () => {
      expect(getBackpressureReason(createEsResponseError(403, 'cluster_block_exception'))).toBe(
        'cluster_block'
      );
    });

    test('classifies a "cannot execute [inline] scripts" response as script_error', () => {
      const scriptError = new errors.ResponseError(
        elasticsearchServiceMock.createApiResponse({
          statusCode: 400,
          body: {
            error: {
              type: 'illegal_argument_exception',
              caused_by: { reason: 'cannot execute [inline] scripts' },
            },
          },
        })
      );
      expect(getBackpressureReason(scriptError)).toBe('script_error');
    });
  });
});

describe('isTaskRunEsPressureError()', () => {
  const wrap = (cause: Error) => new Error(cause.message, { cause });

  test.each([
    ['a TimeoutError', new errors.TimeoutError('Request timed out')],
    ['a ConnectionError', new errors.ConnectionError('connect ECONNREFUSED')],
    ['a 503 response', createEsResponseError(503)],
    ['a 429 response', createEsResponseError(429)],
    [
      'a saved objects ES unavailable error',
      SavedObjectsErrorHelpers.decorateEsUnavailableError(new Error('unavailable')),
    ],
  ])('returns true for %s', (_name, error) => {
    expect(isTaskRunEsPressureError(error)).toBe(true);
  });

  test.each([
    ['a plain error', new Error('rule failed')],
    ['a 404 response', createEsResponseError(404)],
    ['a 500 response', createEsResponseError(500)],
    ['an aborted request', new errors.RequestAbortedError('Request aborted')],
    ['a cluster_block_exception', createEsResponseError(403, 'cluster_block_exception')],
  ])('returns false for %s', (_name, error) => {
    expect(isTaskRunEsPressureError(error)).toBe(false);
  });

  test('returns true when the Elasticsearch error is the cause of a wrapping error', () => {
    expect(isTaskRunEsPressureError(wrap(new errors.TimeoutError('Request timed out')))).toBe(true);
  });

  test('returns true when the Elasticsearch error is nested deeper in the cause chain', () => {
    expect(isTaskRunEsPressureError(wrap(wrap(createEsResponseError(429))))).toBe(true);
  });

  test('returns false when no error in the cause chain is an Elasticsearch-pressure error', () => {
    expect(isTaskRunEsPressureError(wrap(wrap(createEsResponseError(404))))).toBe(false);
  });

  test('ignores a non-error cause', () => {
    expect(isTaskRunEsPressureError(new Error('failed', { cause: 'Request timed out' }))).toBe(
      false
    );
  });

  test('stops walking the cause chain after a bounded depth', () => {
    let error: Error = new errors.TimeoutError('Request timed out');
    for (let i = 0; i < 5; i++) {
      error = wrap(error);
    }
    expect(isTaskRunEsPressureError(error)).toBe(false);
  });

  test('terminates on a circular cause chain', () => {
    const first = new Error('first');
    const second = new Error('second', { cause: first });
    first.cause = second;
    expect(isTaskRunEsPressureError(first)).toBe(false);
  });
});
