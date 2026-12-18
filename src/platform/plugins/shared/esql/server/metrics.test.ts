/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

jest.mock('@opentelemetry/api', () => {
  const add = jest.fn();
  return {
    ...jest.requireActual('@opentelemetry/api'),
    metrics: { getMeter: () => ({ createCounter: () => ({ add }) }) },
    mockAdd: add,
  };
});

import { getErrorStatusCode, recordRouteFailure, recordRouteSuccess } from './metrics';

// The counter's `add`, created by the mock above
const { mockAdd } = jest.requireMock('@opentelemetry/api');

describe('route metrics', () => {
  beforeEach(() => {
    mockAdd.mockClear();
  });

  describe('recordRouteSuccess', () => {
    it('counts one successful request of the route, answered with 200', () => {
      recordRouteSuccess('views');

      expect(mockAdd).toHaveBeenCalledTimes(1);
      expect(mockAdd).toHaveBeenCalledWith(1, {
        route: 'views',
        outcome: 'success',
        'http.response.status_code': 200,
      });
    });
  });

  describe('recordRouteFailure', () => {
    it('counts one failed request of the route with the status code the client got', () => {
      recordRouteFailure('views', 404);

      expect(mockAdd).toHaveBeenCalledTimes(1);
      expect(mockAdd).toHaveBeenCalledWith(1, {
        route: 'views',
        outcome: 'failure',
        'http.response.status_code': 404,
      });
    });

    it('does not let the extra attributes override the route, outcome or status code', () => {
      recordRouteFailure('views', 500, {
        route: 'other',
        outcome: 'success',
        'http.response.status_code': 200,
      });

      expect(mockAdd).toHaveBeenCalledWith(1, {
        route: 'views',
        outcome: 'failure',
        'http.response.status_code': 500,
      });
    });

    it('adds the extra attributes to the count', () => {
      recordRouteFailure('source_info', 200, { 'error.type': '400' });

      expect(mockAdd).toHaveBeenCalledWith(1, {
        route: 'source_info',
        outcome: 'failure',
        'http.response.status_code': 200,
        'error.type': '400',
      });
    });
  });

  describe('getErrorStatusCode', () => {
    it.each([
      ['the status code of the error', { statusCode: 404 }, 404],
      ['the status code of the Elasticsearch response', { meta: { statusCode: 403 } }, 403],
      [
        'the error status code before the response one',
        { statusCode: 400, meta: { statusCode: 403 } },
        400,
      ],
      ['500 when there is no status code', new Error('boom'), 500],
      ['500 for a missing error', null, 500],
    ])('is %s', (_, error, expected) => {
      expect(getErrorStatusCode(error)).toBe(expected);
    });
  });
});
