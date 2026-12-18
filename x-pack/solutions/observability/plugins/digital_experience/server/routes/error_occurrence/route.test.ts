/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import {
  APPLICATION_ERROR_DETAILS_ENDPOINT,
  errorDetailsRouteRepository,
} from '../error_details/route';
import { APPLICATION_ERROR_OCCURRENCE_ENDPOINT, errorOccurrenceRouteRepository } from './route';

const route = errorOccurrenceRouteRepository[APPLICATION_ERROR_OCCURRENCE_ENDPOINT];
const path = { serviceName: 'shop', fingerprint: 'a'.repeat(64) };
const query = { start: '2026-12-13T19:35:00Z', end: '2026-12-13T20:35:00Z', direction: 'first' };

describe(APPLICATION_ERROR_OCCURRENCE_ENDPOINT, () => {
  it('shares error details privileges and document filters', () => {
    expect(route).toMatchObject({
      options: { access: 'internal' },
      security: errorDetailsRouteRepository[APPLICATION_ERROR_DETAILS_ENDPOINT].security,
    });
    const page = [{ value: '/checkout', exclude: false }];
    const filtered = {
      ...query,
      environment: 'production',
      kuery: 'browser.name: Chrome',
      filters: encodeOverviewFilters({ pageUrl: page }),
    };
    expect(route.params.parse({ path, query: filtered })).toEqual({ path, query: filtered });
    expect(
      route.params.safeParse({
        path,
        query: { ...query, filters: encodeOverviewFilters({ pageContains: page }) },
      }).success
    ).toBe(false);
    expect(route.params.safeParse({ path, query: { ...query, start: query.end } }).success).toBe(
      false
    );
  });

  it.each(['bad', path.fingerprint.toUpperCase()])(
    'rejects invalid fingerprint %s',
    (fingerprint) => {
      expect(route.params.safeParse({ path: { ...path, fingerprint }, query }).success).toBe(false);
    }
  );

  it.each([
    { direction: undefined },
    { direction: 'last' },
    { direction: 'next' },
    { direction: 'previous' },
    { direction: 'previous', cursor: 'malformed' },
    { direction: 'next', cursor: 'a'.repeat(129) },
  ])('rejects invalid navigation %j', (navigation) => {
    expect(route.params.safeParse({ path, query: { ...query, ...navigation } }).success).toBe(
      false
    );
  });
});
