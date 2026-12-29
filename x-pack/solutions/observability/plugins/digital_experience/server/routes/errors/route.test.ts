/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encode } from '@kbn/rison';
import { applicationRouteTestCases } from '../application_route.test_helpers';
import { errorsApplicationTabRouteParams } from '../application_tab_route';
import { getOtelErrors } from './otel/get_otel_errors';
import { APPLICATION_ERRORS_ENDPOINT, errorsRouteRepository } from './route';

jest.mock('./otel/get_otel_errors');

describe('GET /internal/digital_experience/applications/{serviceName}/errors', () => {
  applicationRouteTestCases({
    route: () => {
      return errorsRouteRepository[APPLICATION_ERRORS_ENDPOINT];
    },
    getData: jest.mocked(getOtelErrors),
    hasFilters: true,
    takesUrlText: false,
  });

  it('validates the error facets and filter options flag', () => {
    const parse = (params: Record<string, string>) =>
      errorsApplicationTabRouteParams.shape.query.safeParse({
        start: '2021-01-18T12:00:00.000Z',
        end: '2021-01-18T13:00:00.000Z',
        ...params,
      });
    const errorFacets = encode({ errorType: [{ value: 'TypeError', exclude: true }] });
    expect(parse({ errorFacets, includeFilterOptions: 'true' }).success).toBe(true);
    expect(parse({ errorFacets: 'invalid' }).success).toBe(false);
    expect(
      parse({ errorFacets: encode({ method: [{ value: 'GET', exclude: false }] }) }).success
    ).toBe(false);
    expect(parse({ includeFilterOptions: 'yes' }).success).toBe(false);
  });

  it.each([
    [true, true],
    ['true', true],
    ['false', false],
  ])('parses includeImpact=%p as %p', (includeImpact, expected) => {
    const { params } = errorsRouteRepository[APPLICATION_ERRORS_ENDPOINT];
    expect(
      params.safeParse({
        path: { serviceName: 'shop' },
        query: { start: '2026-12-13T19:35:00Z', end: '2026-12-13T20:35:00Z', includeImpact },
      })
    ).toMatchObject({ success: true, data: { query: { includeImpact: expected } } });
  });
});
