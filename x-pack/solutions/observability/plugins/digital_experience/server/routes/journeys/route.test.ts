/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import { applicationRouteTestCases } from '../application_route.test_helpers';
import { getJourney, getJourneySteps } from './get_journey';
import {
  APPLICATION_JOURNEY_ENDPOINT,
  APPLICATION_JOURNEY_STEPS_ENDPOINT,
  journeysRouteRepository,
} from './route';

jest.mock('./get_journey');

const START = '2021-01-18T12:00:00.000Z';
const END = '2021-01-18T13:00:00.000Z';

const include = (value: string) => [{ value, exclude: false }];

const parseQuery = (endpoint: keyof typeof journeysRouteRepository, query: object) =>
  journeysRouteRepository[endpoint].params.safeParse({
    path: { serviceName: 'shop' },
    query: { start: START, end: END, ...query },
  });

describe.each([APPLICATION_JOURNEY_ENDPOINT, APPLICATION_JOURNEY_STEPS_ENDPOINT] as const)(
  '%s',
  (endpoint) => {
    applicationRouteTestCases({
      route: () => journeysRouteRepository[endpoint],
      getData: jest.mocked(
        endpoint === APPLICATION_JOURNEY_ENDPOINT ? getJourney : getJourneySteps
      ),
    });

    it('takes the shared filters but none on a page, which would leave out the other pages', () => {
      const withFilters = (filters: Parameters<typeof encodeOverviewFilters>[0]) =>
        parseQuery(endpoint, { filters: encodeOverviewFilters(filters) }).success;

      expect(withFilters({ browser: include('Chrome'), country: include('DE') })).toBe(true);
      expect(withFilters({ pageUrl: include('/cart') })).toBe(false);
      expect(withFilters({ pageContains: include('cart') })).toBe(false);
    });
  }
);

describe(APPLICATION_JOURNEY_ENDPOINT, () => {
  it('defaults to a journey of five steps from each entry page, repeats combined', () => {
    const parsed = parseQuery(APPLICATION_JOURNEY_ENDPOINT, {});
    expect(parsed).toMatchObject({
      success: true,
      data: { query: { direction: 'startsWith', steps: 5, combineRepeated: true } },
    });
    expect(parsed.data?.query).not.toHaveProperty('anchor');
  });

  it('reads the anchor as a step, the step count as a number and the flag as a boolean', () => {
    expect(
      parseQuery(APPLICATION_JOURNEY_ENDPOINT, {
        direction: 'endsWith',
        anchor: 'page:/orders/{id}',
        steps: '10',
        combineRepeated: 'false',
      })
    ).toMatchObject({
      success: true,
      data: {
        query: {
          direction: 'endsWith',
          anchor: { type: 'page', key: '/orders/{id}' },
          steps: 10,
          combineRepeated: false,
        },
      },
    });
  });

  it.each([
    ['an anchor of no known type', { anchor: 'screen:/cart' }],
    ['an anchor without a key', { anchor: 'page:' }],
    ['an anchor that is too long', { anchor: `page:/${'x'.repeat(1100)}` }],
    ['one step', { steps: '1' }],
    ['more than ten steps', { steps: '11' }],
    ['a direction it does not know', { direction: 'sideways' }],
  ])('rejects %s', (_, query) => {
    expect(parseQuery(APPLICATION_JOURNEY_ENDPOINT, query).success).toBe(false);
  });

  it('passes the journey settings with the search', async () => {
    jest.mocked(getJourney).mockResolvedValue({
      columns: [],
      links: [],
      sessions: 0,
      matchingSessions: 0,
      cappedSessions: 0,
    });
    const handler = journeysRouteRepository[APPLICATION_JOURNEY_ENDPOINT].handler as (
      resources: unknown
    ) => Promise<unknown>;
    const { data } = parseQuery(APPLICATION_JOURNEY_ENDPOINT, {
      direction: 'endsWith',
      anchor: 'page:/cart',
      steps: '3',
    });

    await handler({
      params: data,
      context: {
        core: Promise.resolve({
          elasticsearch: { client: { asCurrentUser: {} } },
          featureFlags: { getBooleanValue: async () => true },
        }),
      },
      request: { events: { aborted$: { subscribe: () => ({ unsubscribe: () => {} }) } } },
      plugins: {},
      logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
      isCrossProjectSearch: () => false,
    });

    expect(getJourney).toHaveBeenLastCalledWith(
      expect.objectContaining({
        serviceName: 'shop',
        direction: 'endsWith',
        anchor: { type: 'page', key: '/cart' },
        steps: 3,
        combineRepeated: true,
      })
    );
  });
});
