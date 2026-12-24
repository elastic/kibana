/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import { applicationRouteTestCases } from '../application_route.test_helpers';
import { getJourney, getJourneySignals, getJourneyStep, getJourneySteps } from './get_journey';
import {
  APPLICATION_JOURNEY_ENDPOINT,
  APPLICATION_JOURNEY_SIGNALS_ENDPOINT,
  APPLICATION_JOURNEY_STEP_ENDPOINT,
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

const DATA_OF = {
  [APPLICATION_JOURNEY_ENDPOINT]: getJourney,
  [APPLICATION_JOURNEY_STEPS_ENDPOINT]: getJourneySteps,
  [APPLICATION_JOURNEY_SIGNALS_ENDPOINT]: getJourneySignals,
};

describe.each([
  APPLICATION_JOURNEY_ENDPOINT,
  APPLICATION_JOURNEY_STEPS_ENDPOINT,
  APPLICATION_JOURNEY_SIGNALS_ENDPOINT,
] as const)('%s', (endpoint) => {
  applicationRouteTestCases({
    route: () => journeysRouteRepository[endpoint],
    getData: jest.mocked(DATA_OF[endpoint]),
  });

  it('takes the shared filters but none on a page, which would leave out the other pages', () => {
    const withFilters = (filters: Parameters<typeof encodeOverviewFilters>[0]) =>
      parseQuery(endpoint, { filters: encodeOverviewFilters(filters) }).success;

    expect(withFilters({ browser: include('Chrome'), country: include('DE') })).toBe(true);
    expect(withFilters({ pageUrl: include('/cart') })).toBe(false);
    expect(withFilters({ pageContains: include('cart') })).toBe(false);
  });
});

describe(APPLICATION_JOURNEY_ENDPOINT, () => {
  it('defaults to a journey of five steps from each entry page, repeats combined', () => {
    const parsed = parseQuery(APPLICATION_JOURNEY_ENDPOINT, {});
    expect(parsed).toMatchObject({
      success: true,
      data: {
        query: { direction: 'startsWith', steps: 5, combineRepeated: true, includeClicks: false },
      },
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

  it('takes a click or an action as the anchor, and clicks as steps', () => {
    expect(
      parseQuery(APPLICATION_JOURNEY_ENDPOINT, { anchor: 'click:#buy', includeClicks: 'true' })
    ).toMatchObject({
      success: true,
      data: { query: { anchor: { type: 'click', key: '#buy' }, includeClicks: true } },
    });
    expect(parseQuery(APPLICATION_JOURNEY_ENDPOINT, { anchor: 'action:cart.add' })).toMatchObject({
      success: true,
      data: { query: { anchor: { type: 'action', key: 'cart.add' } } },
    });
  });

  it.each([
    ['an anchor of no known type', { anchor: 'screen:/cart' }],
    ['an anchor without a key', { anchor: 'page:' }],
    ['an anchor that is too long', { anchor: `page:/${'x'.repeat(1100)}` }],
    ['one step', { steps: '1' }],
    ['more than fifty steps', { steps: '51' }],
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
      minSessionSteps: '2',
      compareTo: 'previousWeek',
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
      // Without Task Manager there are no summaries to pick the page anchor's sessions from.
      getSessionsServices: async () => ({ taskManager: undefined }),
    });

    expect(getJourney).toHaveBeenLastCalledWith(
      expect.objectContaining({
        serviceName: 'shop',
        direction: 'endsWith',
        anchor: { type: 'page', key: '/cart' },
        steps: 3,
        combineRepeated: true,
        sessionSteps: { min: 2, max: undefined },
        compareTo: 'previousWeek',
        summaries: null,
      })
    );
  });

  it('rejects a comparison it does not know', () => {
    expect(parseQuery(APPLICATION_JOURNEY_ENDPOINT, { compareTo: 'lastYear' }).success).toBe(false);
  });

  it('reads the length of its sessions, and rejects a least above the most', () => {
    expect(
      parseQuery(APPLICATION_JOURNEY_ENDPOINT, { minSessionSteps: '3', maxSessionSteps: '5' })
    ).toMatchObject({ success: true, data: { query: { minSessionSteps: 3, maxSessionSteps: 5 } } });
    expect(
      parseQuery(APPLICATION_JOURNEY_ENDPOINT, { minSessionSteps: '6', maxSessionSteps: '5' })
        .success
    ).toBe(false);
    expect(parseQuery(APPLICATION_JOURNEY_ENDPOINT, { minSessionSteps: '0' }).success).toBe(false);
  });

  it('reads the nodes it is narrowed to, and rejects a path it cannot read', () => {
    expect(
      parseQuery(APPLICATION_JOURNEY_ENDPOINT, { through: '[[1,"page:/checkout"],[2,"exit"]]' })
    ).toMatchObject({
      success: true,
      data: {
        query: {
          through: [
            { offset: 1, id: 'page:/checkout' },
            { offset: 2, id: 'exit' },
          ],
        },
      },
    });
    expect(parseQuery(APPLICATION_JOURNEY_ENDPOINT, { through: 'page:/checkout' }).success).toBe(
      false
    );
    expect(
      parseQuery(APPLICATION_JOURNEY_ENDPOINT, { through: `[[1,"${'x'.repeat(4100)}"]]` }).success
    ).toBe(false);
  });
});

describe(APPLICATION_JOURNEY_STEP_ENDPOINT, () => {
  const NODE = '[[1,"exit"]]';

  it('is internal and requires the Digital Experience and APM privileges, like the tab', () => {
    // As the shared route cases read them: the route's type leaves out what it was created with.
    const route: { options?: unknown; security?: unknown } =
      journeysRouteRepository[APPLICATION_JOURNEY_STEP_ENDPOINT];
    expect(route.options).toEqual({ access: 'internal' });
    expect(route.security).toEqual({
      authz: { requiredPrivileges: ['read_digital_experience', 'apm'] },
    });
  });

  it('passes the journey settings and the node with the search', async () => {
    const response = {
      sessions: 0,
      evidence: {} as never,
      sessionIds: [],
      jsErrorSessionIds: [],
      failedRequestSessionIds: [],
      frustratedSessionIds: [],
    };
    jest.mocked(getJourneyStep).mockResolvedValue(response);
    const handler = journeysRouteRepository[APPLICATION_JOURNEY_STEP_ENDPOINT].handler as (
      resources: unknown
    ) => Promise<unknown>;
    const { data } = parseQuery(APPLICATION_JOURNEY_STEP_ENDPOINT, {
      anchor: 'page:/cart',
      through: '[[1,"page:/checkout"]]',
      node: '[[2,"exit"]]',
    });

    await expect(
      handler({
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
        getSessionsServices: async () => ({ taskManager: undefined }),
      })
    ).resolves.toBe(response);
    expect(getJourneyStep).toHaveBeenLastCalledWith(
      expect.objectContaining({
        serviceName: 'shop',
        anchor: { type: 'page', key: '/cart' },
        through: [{ offset: 1, id: 'page:/checkout' }],
        node: { offset: 2, id: 'exit' },
      })
    );
  });

  it('takes one node, as a path of one', () => {
    expect(parseQuery(APPLICATION_JOURNEY_STEP_ENDPOINT, { node: NODE })).toMatchObject({
      success: true,
      data: { query: { node: [{ offset: 1, id: 'exit' }] } },
    });
    expect(parseQuery(APPLICATION_JOURNEY_STEP_ENDPOINT, {}).success).toBe(false);
    expect(
      parseQuery(APPLICATION_JOURNEY_STEP_ENDPOINT, { node: '[[1,"exit"],[2,"page:/a"]]' }).success
    ).toBe(false);
  });
});
