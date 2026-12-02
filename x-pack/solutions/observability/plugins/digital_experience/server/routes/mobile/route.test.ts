/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { mobileFiltersParam, type MobileFilters } from '../../../common/mobile/mobile_filters';
import { overviewFiltersParam } from '../../../common/overview_filters_param';
import type { MobileKpisResponse } from '../../../common/types/mobile';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
} from '../application_tab_route';
import { hasPartialReadAccess } from '../applications/get_partial_access';
import { getMobileAppStarts } from './get_mobile_app_starts';
import { getMobileCrashRate } from './get_mobile_crash_rate';
import { getMobileFreezeRates } from './get_mobile_freeze_rates';
import { getMobileFreezes } from './get_mobile_freezes';
import { getMobileKpis } from './get_mobile_kpis';
import { getMobileReleases } from './get_mobile_releases';
import {
  MOBILE_APP_STARTS_ENDPOINT,
  MOBILE_CRASH_RATE_ENDPOINT,
  MOBILE_FREEZE_RATES_ENDPOINT,
  MOBILE_FREEZES_ENDPOINT,
  MOBILE_KPIS_ENDPOINT,
  MOBILE_RELEASES_ENDPOINT,
  mobileRouteRepository,
} from './route';

jest.mock('./get_mobile_kpis');
jest.mock('./get_mobile_releases');
jest.mock('./get_mobile_app_starts');
jest.mock('./get_mobile_crash_rate');
jest.mock('./get_mobile_freezes');
jest.mock('./get_mobile_freeze_rates');
jest.mock('../applications/get_partial_access');

const START = '2021-01-18T12:00:00.000Z';
const END = '2021-01-18T13:00:00.000Z';

const SELECTION: MobileFilters = {
  os: [{ value: 'iPadOS', exclude: false }],
  release: [
    { value: '1.2.3', exclude: false },
    { value: '1.0.0', exclude: true },
  ],
};
const FILTERS = mobileFiltersParam.encode(SELECTION) ?? '';

/** Each way the routes' `filters` param can be wrong. */
const INVALID_FILTERS: Readonly<Record<string, string>> = {
  empty: '',
  'not rison': '!(',
  'an Overview filter':
    overviewFiltersParam.encode({ browser: [{ value: 'Chrome', exclude: false }] }) ?? '',
  'a too long OS':
    mobileFiltersParam.encode({ os: [{ value: 'x'.repeat(65), exclude: false }] }) ?? '',
  'too long': 'x'.repeat(8193),
};

const KPIS: Omit<MobileKpisResponse, 'isPartial'> = {
  hasData: true,
  sessions: { value: 7, previous: 5, delta: 2 },
  users: { value: 3, previous: 3, delta: 0 },
  crashRate: { value: 0, previous: 0, delta: 0 },
  crashFreeSessions: { value: 1, previous: 1, delta: 0 },
  crashFreeUsers: { value: 1, previous: 1, delta: 0 },
  errorRate: { value: 0.5, previous: null, delta: null },
  coldStart: { value: 1200, previous: 1000, delta: 200, count: 4, previousCount: 3 },
  warmStart: { value: null, previous: null, delta: null, count: 0, previousCount: 0 },
  releases: [{ key: '1.2.3', count: 7 }],
  osNames: [{ key: 'iOS', count: 7 }],
  osVersions: [{ key: 'iOS 18', count: 7 }],
  networkTypes: [{ key: 'wifi', count: 7 }],
  platforms: ['ios'],
  environments: ['production'],
};

const esClient = { esql: { query: jest.fn() } };
const internalEsClient = { indices: { resolveIndex: jest.fn() } };

const createResources = (query: Record<string, string>) => ({
  params: { path: { serviceName: 'shop-mobile' }, query },
  context: {
    core: Promise.resolve({
      elasticsearch: { client: { asCurrentUser: esClient, asInternalUser: internalEsClient } },
      featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
    }),
  },
  request: { events: { aborted$: NEVER } },
  plugins: {},
  isServerless: false,
  isUxEnabled: true,
  logger: loggingSystemMock.createLogger(),
});

const runKpisHandler = ({
  query = { start: START, end: END },
}: {
  query?: Record<string, string>;
}) => {
  const handler = mobileRouteRepository[MOBILE_KPIS_ENDPOINT].handler as unknown as (
    resources: unknown
  ) => Promise<MobileKpisResponse>;
  return handler(createResources(query));
};

beforeEach(() => {
  jest.mocked(getMobileKpis).mockReset().mockResolvedValue(KPIS);
  jest.mocked(hasPartialReadAccess).mockReset().mockResolvedValue(false);
});

describe('mobile KPIs route', () => {
  it('queries the KPIs with the filters and the time range', async () => {
    const response = await runKpisHandler({
      query: {
        start: START,
        end: END,
        environment: 'production',
        filters: FILTERS,
      },
    });

    expect(response).toEqual({ ...KPIS, isPartial: false });
    expect(jest.mocked(getMobileKpis)).toHaveBeenCalledWith(
      expect.objectContaining({
        // The plugin's traced client, over the user's.
        esClient: expect.objectContaining({ client: esClient }),
        filters: { serviceName: 'shop-mobile', filters: SELECTION },
        start: Date.parse(START),
        end: Date.parse(END),
        environment: 'production',
      })
    );
  });

  it("reports partial values when the user can't read every OTel index", async () => {
    jest.mocked(hasPartialReadAccess).mockResolvedValue(true);

    const response = await runKpisHandler({});

    expect(response.isPartial).toBe(true);
    expect(jest.mocked(hasPartialReadAccess)).toHaveBeenCalledWith(
      expect.objectContaining({ esClient, internalEsClient })
    );
    await expect(
      jest.mocked(hasPartialReadAccess).mock.calls[0][0].getIndices()
    ).resolves.toStrictEqual(['logs-*.otel-*', 'traces-*.otel-*']);
  });

  describe('params', () => {
    const { params } = mobileRouteRepository[MOBILE_KPIS_ENDPOINT];
    const schema = params as unknown as {
      shape: { query: { safeParse: (query: unknown) => { success: boolean } } };
    };
    const isValid = (query: Record<string, string>) =>
      schema.shape.query.safeParse({ start: START, end: END, ...query }).success;

    it('accepts no filter, and the mobile filters', () => {
      expect(isValid({})).toBe(true);
      expect(isValid({ filters: FILTERS })).toBe(true);
    });

    it('rejects a range that starts after it ends', () => {
      expect(isValid({ start: END, end: START })).toBe(false);
    });

    it.each(Object.entries(INVALID_FILTERS))('rejects filters that are %s', (_, filters) => {
      expect(isValid({ filters })).toBe(false);
    });
  });
});

describe.each([
  ['releases', MOBILE_RELEASES_ENDPOINT, getMobileReleases],
  ['crash rate', MOBILE_CRASH_RATE_ENDPOINT, getMobileCrashRate],
  ['app starts', MOBILE_APP_STARTS_ENDPOINT, getMobileAppStarts],
  ['freeze rates', MOBILE_FREEZE_RATES_ENDPOINT, getMobileFreezeRates],
] as const)('mobile %s route', (_name, endpoint, fetchSeries) => {
  const { params, handler } = mobileRouteRepository[endpoint];
  const schema = params as unknown as {
    shape: { query: { safeParse: (query: unknown) => { success: boolean } } };
  };
  const isValid = (query: Record<string, string>) =>
    schema.shape.query.safeParse({ start: START, end: END, ...query }).success;

  it('validates filters and timeZone, and shares tab route options and security', () => {
    expect(isValid({})).toBe(true);
    expect(isValid({ filters: FILTERS })).toBe(true);
    expect(isValid({ start: END, end: START })).toBe(false);
    expect(isValid({ filters: INVALID_FILTERS['an Overview filter'] })).toBe(false);
    expect(isValid({ timeZone: 'America/New_York' })).toBe(true);
    expect(isValid({ timeZone: '+05:30' })).toBe(true);
    expect(isValid({ timeZone: 'Mars/Olympus' })).toBe(false);
    expect(mobileRouteRepository[endpoint]).toEqual(
      expect.objectContaining({
        options: APPLICATION_TAB_ROUTE_OPTIONS,
        security: APPLICATION_TAB_ROUTE_SECURITY,
      })
    );
  });

  it('queries the series with the filters, time range and timeZone', async () => {
    const seriesResponse = { histogram: { interval: { value: 1, unit: 's' }, start: 0, end: 1 } };
    jest.mocked(fetchSeries).mockResolvedValue(seriesResponse as never);

    const response = await (handler as unknown as (resources: unknown) => Promise<unknown>)(
      createResources({
        start: START,
        end: END,
        environment: 'production',
        filters: FILTERS,
        timeZone: 'Europe/Madrid',
      })
    );

    expect(response).toBe(seriesResponse);
    expect(jest.mocked(fetchSeries)).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: { serviceName: 'shop-mobile', filters: SELECTION },
        start: Date.parse(START),
        end: Date.parse(END),
        environment: 'production',
        timeZone: 'Europe/Madrid',
      })
    );
  });
});

describe('mobile freezes route', () => {
  const { params, handler } = mobileRouteRepository[MOBILE_FREEZES_ENDPOINT];
  const schema = params as unknown as {
    shape: { query: { safeParse: (query: unknown) => { success: boolean } } };
  };
  const isValid = (query: Record<string, string>) =>
    schema.shape.query.safeParse({ start: START, end: END, ...query }).success;

  it('takes the params, options and security of the releases route', () => {
    expect(isValid({ filters: FILTERS, timeZone: 'Europe/Madrid' })).toBe(true);
    expect(isValid({ start: END, end: START })).toBe(false);
    expect(isValid({ filters: INVALID_FILTERS['a too long OS'] })).toBe(false);
    expect(isValid({ timeZone: 'Mars/Olympus' })).toBe(false);
    expect(mobileRouteRepository[MOBILE_FREEZES_ENDPOINT]).toEqual(
      expect.objectContaining({
        options: APPLICATION_TAB_ROUTE_OPTIONS,
        security: APPLICATION_TAB_ROUTE_SECURITY,
      })
    );
  });

  it('queries the freezes with the filters and the time range', async () => {
    const freezes = { histogram: { interval: { value: 1, unit: 's' }, start: 0, end: 1 } };
    jest.mocked(getMobileFreezes).mockResolvedValue(freezes as never);

    const response = await (handler as unknown as (resources: unknown) => Promise<unknown>)({
      params: {
        path: { serviceName: 'shop-mobile' },
        query: {
          start: START,
          end: END,
          environment: 'production',
          filters: FILTERS,
          timeZone: 'Europe/Madrid',
        },
      },
      context: {
        core: Promise.resolve({
          elasticsearch: { client: { asCurrentUser: esClient, asInternalUser: internalEsClient } },
          featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
        }),
      },
      request: { events: { aborted$: NEVER } },
      plugins: {},
      isServerless: false,
      isUxEnabled: true,
      logger: loggingSystemMock.createLogger(),
    });

    expect(response).toBe(freezes);
    expect(jest.mocked(getMobileFreezes)).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: { serviceName: 'shop-mobile', filters: SELECTION },
        start: Date.parse(START),
        end: Date.parse(END),
        environment: 'production',
        timeZone: 'Europe/Madrid',
      })
    );
  });
});
