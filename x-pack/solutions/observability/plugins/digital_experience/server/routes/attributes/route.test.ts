/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_ATTRIBUTE_VALUES,
  DEFAULT_ATTRIBUTES,
  MAX_ATTRIBUTE_VALUES,
  MAX_ATTRIBUTES,
} from '../../../common/attributes';
import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import { applicationRouteTestCases } from '../application_route.test_helpers';
import { getAttributes } from './get_attributes';
import { APPLICATION_ATTRIBUTES_ENDPOINT, attributesRouteRepository } from './route';

jest.mock('./get_attributes');

const START = '2021-01-18T12:00:00.000Z';
const END = '2021-01-18T13:00:00.000Z';

const include = (value: string) => [{ value, exclude: false }];

const route = () => attributesRouteRepository[APPLICATION_ATTRIBUTES_ENDPOINT];

const parseQuery = (query: object) =>
  route().params.safeParse({
    path: { serviceName: 'shop' },
    query: { start: START, end: END, ...query },
  });

describe(APPLICATION_ATTRIBUTES_ENDPOINT, () => {
  applicationRouteTestCases({ route, getData: jest.mocked(getAttributes) });

  it('lists a default number of attributes and values', () => {
    const parsed = parseQuery({});

    expect(parsed.success && parsed.data.query).toMatchObject({
      size: DEFAULT_ATTRIBUTES,
      values: DEFAULT_ATTRIBUTE_VALUES,
    });
  });

  it('reads the sizes from the query string, as text', () => {
    const parsed = parseQuery({ size: '7', values: '3' });

    expect(parsed.success && parsed.data.query).toMatchObject({ size: 7, values: 3 });
  });

  it.each([
    ['size', 0],
    ['size', MAX_ATTRIBUTES + 1],
    ['size', 1.5],
    ['values', 0],
    ['values', MAX_ATTRIBUTE_VALUES + 1],
    ['values', 'many'],
  ])('rejects %s of %s, which would leave the response unbounded or empty', (name, value) => {
    expect(parseQuery({ [name]: value }).success).toBe(false);
  });

  it('accepts the largest sizes', () => {
    expect(parseQuery({ size: MAX_ATTRIBUTES, values: MAX_ATTRIBUTE_VALUES }).success).toBe(true);
  });

  it('takes the shared filters but none on a page: an attribute belongs to the whole session', () => {
    const withFilters = (filters: Parameters<typeof encodeOverviewFilters>[0]) =>
      parseQuery({ filters: encodeOverviewFilters(filters) }).success;

    expect(withFilters({ browser: include('Chrome'), country: include('DE') })).toBe(true);
    expect(withFilters({ pageUrl: include('/cart') })).toBe(false);
    expect(withFilters({ pageContains: include('cart') })).toBe(false);
  });
});
