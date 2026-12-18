/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import { APPLICATION_ERRORS_ENDPOINT, errorsRouteRepository } from '../errors/route';
import { APPLICATION_ERROR_DETAILS_ENDPOINT, errorDetailsRouteRepository } from './route';

const route = errorDetailsRouteRepository[APPLICATION_ERROR_DETAILS_ENDPOINT];
const fingerprint = 'abcdef01'.repeat(8);
const path = { serviceName: 'shop', fingerprint };
const query = { start: '2026-12-13T19:35:00Z', end: '2026-12-13T20:35:00Z' };

describe(APPLICATION_ERROR_DETAILS_ENDPOINT, () => {
  it('uses the same internal access and privileges as the Errors tab', () => {
    expect(route).toMatchObject({
      options: { access: 'internal' },
      security: errorsRouteRepository[APPLICATION_ERRORS_ENDPOINT].security,
    });
  });

  it.each([
    undefined,
    '',
    fingerprint.slice(1),
    `${fingerprint}0`,
    'z'.repeat(64),
    fingerprint.toUpperCase(),
  ])('rejects an invalid fingerprint: %s', (value) => {
    expect(route.params.safeParse({ path: { ...path, fingerprint: value }, query }).success).toBe(
      false
    );
  });

  it('accepts the Errors tab filters but not URL text or a reversed range', () => {
    const page = [{ value: '/checkout', exclude: false }];
    const filtered = {
      ...query,
      filters: encodeOverviewFilters({ pageUrl: page }),
      kuery: 'browser.name: Chrome',
      environment: 'production',
    };
    expect(route.params.parse({ path, query: filtered })).toEqual({ path, query: filtered });
    expect(
      route.params.safeParse({
        path,
        query: { ...query, filters: encodeOverviewFilters({ pageContains: page }) },
      }).success
    ).toBe(false);
    expect(
      route.params.safeParse({ path, query: { start: query.end, end: query.start } }).success
    ).toBe(false);
  });
});
