/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiagnosticResult } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import { describeEsError } from './describe_es_error';

const responseError = (statusCode: number, body: unknown) =>
  new errors.ResponseError({
    statusCode,
    body,
    headers: {},
    warnings: [],
    meta: {} as DiagnosticResult['meta'],
  });

describe('describeEsError', () => {
  it("uses the response's status and Elasticsearch's reason", () => {
    expect(
      describeEsError(
        'catalog',
        responseError(403, {
          error: { type: 'security_exception', reason: 'action is unauthorized' },
        })
      )
    ).toEqual({ name: 'catalog', status: '403 Forbidden', reason: 'action is unauthorized' });
  });

  it("uses the error's message when Elasticsearch gives no reason", () => {
    const error = responseError(500, 'Internal error');

    expect(describeEsError('catalog', error)).toEqual({
      name: 'catalog',
      status: '500 Internal Server Error',
      reason: error.message,
    });
  });

  it('describes errors without a response', () => {
    expect(describeEsError('catalog', new Error('socket hang up'))).toEqual({
      name: 'catalog',
      reason: 'socket hang up',
    });
  });
});
