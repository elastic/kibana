/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { mobileFiltersParam, type MobileFilters } from '../../../common/mobile/mobile_filters';
import { OTEL_LOGS_INDEX, OTEL_TRACES_INDEX } from '../../../common/otel_data';
import { MOBILE_SESSIONS_READ_PATTERN } from '../../../common/sessions';
import type { MobileFilterOptions, MobileKpisResponse } from '../../../common/types/mobile';
import type { MobileNetworkResponse } from '../../../common/types/network';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
} from '../application_tab_route';
import { hasPartialReadAccess } from '../applications/get_partial_access';
import { getMobileAppStarts } from './get_mobile_app_starts';
import { getMobileCrashRate } from './get_mobile_crash_rate';
import { getMobileSessionFilterOptions } from './get_mobile_filter_options';
import { getMobileFreezeRates } from './get_mobile_freeze_rates';
import { getMobileFreezes } from './get_mobile_freezes';
import { getMobileKpis } from './get_mobile_kpis';
import { getMobileNetwork } from './get_mobile_network';
import { getMobileRequestEnvironments } from './get_mobile_request_environments';
import { getMobileRequestFilterOptions } from './get_mobile_request_filter_options';
import { getMobileReleases } from './get_mobile_releases';
import { getMobileRendering } from './get_mobile_rendering';
import { getMobileViews } from './get_mobile_views';
import {
  MOBILE_APP_STARTS_ENDPOINT,
  MOBILE_CRASH_RATE_ENDPOINT,
  MOBILE_FILTER_OPTIONS_ENDPOINT,
  MOBILE_FREEZE_RATES_ENDPOINT,
  MOBILE_FREEZES_ENDPOINT,
  MOBILE_KPIS_ENDPOINT,
  MOBILE_NETWORK_ENDPOINT,
  MOBILE_NETWORK_ENVIRONMENTS_ENDPOINT,
  MOBILE_NETWORK_FILTER_OPTIONS_ENDPOINT,
  MOBILE_RELEASES_ENDPOINT,
  MOBILE_RENDERING_ENDPOINT,
  MOBILE_VIEWS_ENDPOINT,
  mobileRouteRepository,
} from './route';

jest.mock('./get_mobile_kpis');
jest.mock('./get_mobile_filter_options');
jest.mock('./get_mobile_network');
jest.mock('./get_mobile_request_filter_options');
jest.mock('./get_mobile_request_environments');
jest.mock('./get_mobile_releases');
jest.mock('./get_mobile_app_starts');
jest.mock('./get_mobile_crash_rate');
jest.mock('./get_mobile_freezes');
jest.mock('./get_mobile_freeze_rates');
jest.mock('./get_mobile_views');
jest.mock('./get_mobile_rendering');
jest.mock('../applications/get_partial_access');

const START = '2021-01-18T12:00:00.000Z';
const END = '2021-01-18T13:00:00.000Z';

const KPIS: Omit<MobileKpisResponse, 'isPartial'> = {
  hasData: true,
  sessions: { value: 7, previous: 5, delta: 2 },
  users: { value: 3, previous: 3, delta: 0 },
  crashRate: { value: 0, previous: 0, delta: 0 },
  crashFreeSessions: { value: 1, previous: 1, delta: 0 },
  crashFreeUsers: { value: 1, previous: 1, delta: 0 },
  experienceScore: { value: 1, previous: 1, delta: 0 },
  experienceCounts: { good: 7, tolerating: 0, frustrated: 0 },
  errorRate: { value: 0.5, previous: null, delta: null },
  failedHttpRequests: { value: null, previous: null, delta: null },
  requestLatency: { value: null, previous: null, delta: null },
  coldStart: { value: 1200, previous: 1000, delta: 200, count: 4, previousCount: 3 },
  warmStart: { value: null, previous: null, delta: null, count: 0, previousCount: 0 },
  platforms: ['ios'],
  framework: null,
  environments: ['production'],
};

const filtersOf = (os: string, release: string): MobileFilters => ({
  os: [{ value: os, exclude: false }],
  release: [{ value: release, exclude: false }],
});

/** The `filters` param of an OS and a release, as the page sends it. */
const filtersParamOf = (os: string, release: string): string =>
  mobileFiltersParam.encode(filtersOf(os, release)) ?? '';

const TOO_LONG_RELEASE_PARAM =
  mobileFiltersParam.encode({ release: [{ value: 'x'.repeat(1025), exclude: false }] }) ?? '';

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
  getSessionsServices: async () => ({ taskManager: undefined }),
  isCrossProjectSearch: () => false,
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
        filters: filtersParamOf('iPadOS', '1.2.3'),
      },
    });

    expect(response).toEqual({ ...KPIS, isPartial: false });
    expect(jest.mocked(getMobileKpis)).toHaveBeenCalledWith(
      expect.objectContaining({
        // The plugin's traced client, over the user's.
        esClient: expect.objectContaining({ client: esClient }),
        filters: { serviceName: 'shop-mobile', filters: filtersOf('iPadOS', '1.2.3') },
        start: Date.parse(START),
        end: Date.parse(END),
        environment: 'production',
      })
    );
  });

  it('reads the mobile summaries of every remote cluster the space searches, and checks the access to this cluster only', async () => {
    const resources = createResources({ start: START, end: END });
    const core = await resources.context.core;
    const getSettings = jest.fn().mockResolvedValue({
      attributes: { useAllRemoteClusters: true, selectedRemoteClusters: [] },
    });
    const handler = mobileRouteRepository[MOBILE_KPIS_ENDPOINT].handler as unknown as (
      resources: unknown
    ) => Promise<MobileKpisResponse>;

    await handler({
      ...resources,
      context: {
        core: Promise.resolve({ ...core, savedObjects: { client: { get: getSettings } } }),
      },
    });

    expect(jest.mocked(getMobileKpis)).toHaveBeenCalledWith(
      expect.objectContaining({
        indices: expect.objectContaining({
          mobileSessions: `${MOBILE_SESSIONS_READ_PATTERN},*:${MOBILE_SESSIONS_READ_PATTERN}`,
          remoteClusters: ['*'],
        }),
      })
    );
    // Remote clusters' expressions can't be resolved by the check, which covers this cluster's.
    await expect(
      jest.mocked(hasPartialReadAccess).mock.calls[0][0].getIndices()
    ).resolves.toStrictEqual([MOBILE_SESSIONS_READ_PATTERN]);
  });

  it("reports partial values when the user can't read the mobile session summaries", async () => {
    jest.mocked(hasPartialReadAccess).mockResolvedValue(true);

    const response = await runKpisHandler({});

    expect(response.isPartial).toBe(true);
    expect(jest.mocked(hasPartialReadAccess)).toHaveBeenCalledWith(
      expect.objectContaining({ esClient, internalEsClient })
    );
    await expect(
      jest.mocked(hasPartialReadAccess).mock.calls[0][0].getIndices()
    ).resolves.toStrictEqual([MOBILE_SESSIONS_READ_PATTERN]);
  });

  describe('params', () => {
    const { params } = mobileRouteRepository[MOBILE_KPIS_ENDPOINT];
    const schema = params as unknown as {
      shape: { query: { safeParse: (query: unknown) => { success: boolean } } };
    };
    const isValid = (query: Record<string, string>) =>
      schema.shape.query.safeParse({ start: START, end: END, ...query }).success;

    it('accepts no filter, and filters on an OS and a release', () => {
      expect(isValid({})).toBe(true);
      expect(isValid({ filters: filtersParamOf('iPadOS', '1.2.3') })).toBe(true);
    });

    it('rejects a range that starts after it ends, filters it cannot read, a too long release', () => {
      expect(isValid({ start: END, end: START })).toBe(false);
      expect(isValid({ filters: 'not rison' })).toBe(false);
      expect(isValid({ filters: TOO_LONG_RELEASE_PARAM })).toBe(false);
    });

    it('takes a KQL query, but not an empty one', () => {
      expect(isValid({ kuery: 'device.model : "Pixel 8"' })).toBe(true);
      expect(isValid({ kuery: '' })).toBe(false);
    });
  });

  it('narrows the KPIs by the KQL query, translated, and answers a query that does not parse with a 400', async () => {
    await runKpisHandler({ query: { start: START, end: END, kuery: 'device.model : "Pixel 8"' } });

    expect(jest.mocked(getMobileKpis).mock.calls[0][0].filters).toEqual({
      serviceName: 'shop-mobile',
      filters: {},
      kuery: expect.objectContaining({ bool: expect.anything() }),
    });
    await expect(
      runKpisHandler({ query: { start: START, end: END, kuery: 'device.model :' } })
    ).rejects.toMatchObject({ output: { statusCode: 400 } });
  });
});

// The routes on the raw OTel events tell, with the indices they check, whether the user can read
// only some of them; the summaries' routes leave that to the KPIs.
describe.each([
  ['releases', MOBILE_RELEASES_ENDPOINT, getMobileReleases, undefined],
  ['crash rate', MOBILE_CRASH_RATE_ENDPOINT, getMobileCrashRate, undefined],
  ['app starts', MOBILE_APP_STARTS_ENDPOINT, getMobileAppStarts, undefined],
  ['freeze rates', MOBILE_FREEZE_RATES_ENDPOINT, getMobileFreezeRates, undefined],
  ['views', MOBILE_VIEWS_ENDPOINT, getMobileViews, [OTEL_LOGS_INDEX, OTEL_TRACES_INDEX]],
  ['rendering', MOBILE_RENDERING_ENDPOINT, getMobileRendering, [OTEL_LOGS_INDEX]],
] as const)('mobile %s route', (_name, endpoint, fetchSeries, rawIndices) => {
  const { params, handler } = mobileRouteRepository[endpoint];
  const schema = params as unknown as {
    shape: { query: { safeParse: (query: unknown) => { success: boolean } } };
  };
  const isValid = (query: Record<string, string>) =>
    schema.shape.query.safeParse({ start: START, end: END, ...query }).success;

  it('validates filters and timeZone, and shares tab route options and security', () => {
    expect(isValid({})).toBe(true);
    expect(isValid({ filters: filtersParamOf('iPadOS', '1.2.3') })).toBe(true);
    expect(isValid({ start: END, end: START })).toBe(false);
    expect(isValid({ filters: 'not rison' })).toBe(false);
    expect(isValid({ filters: TOO_LONG_RELEASE_PARAM })).toBe(false);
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
        filters: filtersParamOf('iOS', '1.2.3'),
        timeZone: 'Europe/Madrid',
      })
    );

    if (rawIndices) {
      expect(response).toEqual({ ...seriesResponse, isPartial: false });
      await expect(
        jest.mocked(hasPartialReadAccess).mock.calls[0][0].getIndices()
      ).resolves.toStrictEqual(rawIndices);
    } else {
      expect(response).toBe(seriesResponse);
      expect(jest.mocked(hasPartialReadAccess)).not.toHaveBeenCalled();
    }
    expect(jest.mocked(fetchSeries)).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: { serviceName: 'shop-mobile', filters: filtersOf('iOS', '1.2.3') },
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
    expect(
      isValid({ filters: filtersParamOf('Android', '1.2.3'), timeZone: 'Europe/Madrid' })
    ).toBe(true);
    expect(isValid({ start: END, end: START })).toBe(false);
    expect(isValid({ filters: TOO_LONG_RELEASE_PARAM })).toBe(false);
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
          filters: filtersParamOf('Android', '1.2.3'),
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
      isCrossProjectSearch: () => false,
    });

    expect(response).toBe(freezes);
    expect(jest.mocked(getMobileFreezes)).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: { serviceName: 'shop-mobile', filters: filtersOf('Android', '1.2.3') },
        start: Date.parse(START),
        end: Date.parse(END),
        environment: 'production',
        timeZone: 'Europe/Madrid',
      })
    );
  });
});

describe('mobile Network route', () => {
  const NETWORK: Omit<MobileNetworkResponse, 'isPartial'> = {
    endpoints: [],
    connections: [],
  };

  const runNetworkHandler = (resources: unknown) => {
    const handler = mobileRouteRepository[MOBILE_NETWORK_ENDPOINT].handler as unknown as (
      resources: unknown
    ) => Promise<MobileNetworkResponse>;
    return handler(resources);
  };

  beforeEach(() => {
    jest.mocked(getMobileNetwork).mockReset().mockResolvedValue(NETWORK);
  });

  it("reads the traces of every remote cluster the space searches, and checks the access to this cluster's", async () => {
    const resources = createResources({ start: START, end: END });
    const core = await resources.context.core;
    const getSettings = jest.fn().mockResolvedValue({
      attributes: { useAllRemoteClusters: true, selectedRemoteClusters: [] },
    });

    const response = await runNetworkHandler({
      ...resources,
      context: {
        core: Promise.resolve({ ...core, savedObjects: { client: { get: getSettings } } }),
      },
    });

    expect(response).toEqual({ ...NETWORK, isPartial: false });
    expect(jest.mocked(getMobileNetwork)).toHaveBeenCalledWith(
      expect.objectContaining({
        indices: [OTEL_TRACES_INDEX, `*:${OTEL_TRACES_INDEX}`],
      })
    );
    await expect(
      jest.mocked(hasPartialReadAccess).mock.calls[0][0].getIndices()
    ).resolves.toStrictEqual([OTEL_TRACES_INDEX]);
  });

  it("reports partial requests when the user can't read every traces index", async () => {
    jest.mocked(hasPartialReadAccess).mockResolvedValue(true);

    const response = await runNetworkHandler(createResources({ start: START, end: END }));

    expect(response.isPartial).toBe(true);
  });

  it("reads the requests with the page's filters and the tab's KQL query", async () => {
    await runNetworkHandler(
      createResources({
        start: START,
        end: END,
        filters: filtersParamOf('iOS', '1.2.3'),
        kuery: 'attributes.server.address : "api.example.com"',
      })
    );

    expect(jest.mocked(getMobileNetwork)).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: { serviceName: 'shop-mobile', filters: filtersOf('iOS', '1.2.3') },
        kuery: 'attributes.server.address : "api.example.com"',
      })
    );
  });

  it("reads the KQL query in the user's time zone, as Lens runs the trends'", async () => {
    await runNetworkHandler(
      createResources({
        start: START,
        end: END,
        kuery: '@timestamp >= "2026-12-01T10:00:00"',
        timeZone: 'America/Los_Angeles',
      })
    );

    expect(jest.mocked(getMobileNetwork)).toHaveBeenCalledWith(
      expect.objectContaining({ timeZone: 'America/Los_Angeles' })
    );
  });
});

describe('mobile filter options route', () => {
  const { params, handler } = mobileRouteRepository[MOBILE_FILTER_OPTIONS_ENDPOINT];
  const schema = params as unknown as {
    shape: { query: { safeParse: (query: unknown) => { success: boolean } } };
  };
  const isValid = (query: Record<string, string>) =>
    schema.shape.query.safeParse({ start: START, end: END, ...query }).success;

  it('takes the params, options and security of the KPIs route', () => {
    expect(isValid({ filters: filtersParamOf('iOS', '1.2.3') })).toBe(true);
    expect(isValid({ start: END, end: START })).toBe(false);
    expect(isValid({ filters: TOO_LONG_RELEASE_PARAM })).toBe(false);
    expect(mobileRouteRepository[MOBILE_FILTER_OPTIONS_ENDPOINT]).toEqual(
      expect.objectContaining({
        options: APPLICATION_TAB_ROUTE_OPTIONS,
        security: APPLICATION_TAB_ROUTE_SECURITY,
      })
    );
  });

  it('reads the options with the filters, the environment and the time range', async () => {
    const options: MobileFilterOptions = {
      release: [{ key: '1.2.3', count: 7 }],
      os: [{ key: 'iOS', count: 7 }],
      osVersion: [{ key: 'iOS 18', count: 7 }],
      device: [{ key: 'iPhone15,2', count: 7 }],
      network: [{ key: 'wifi', count: 7 }],
      country: [],
      screen: [],
    };
    jest.mocked(getMobileSessionFilterOptions).mockResolvedValue(options);

    const response = await (handler as unknown as (resources: unknown) => Promise<unknown>)(
      createResources({
        start: START,
        end: END,
        environment: 'production',
        filters: filtersParamOf('iOS', '1.2.3'),
      })
    );

    expect(response).toEqual({ options });
    expect(jest.mocked(getMobileSessionFilterOptions)).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: { serviceName: 'shop-mobile', filters: filtersOf('iOS', '1.2.3') },
        start: Date.parse(START),
        end: Date.parse(END),
        environment: 'production',
      })
    );
  });
});

describe('mobile Network filter options route', () => {
  const RESPONSE = {
    options: {
      release: [],
      os: [],
      osVersion: [],
      device: [],
      network: [{ key: 'wifi', count: 7 }],
      country: [{ key: 'FR', count: 7 }],
      screen: [],
    },
  };

  it("reads the options from the space's traces, with the filters and the tab's KQL query", async () => {
    jest.mocked(getMobileRequestFilterOptions).mockResolvedValue(RESPONSE);
    const { handler } = mobileRouteRepository[MOBILE_NETWORK_FILTER_OPTIONS_ENDPOINT];

    const response = await (handler as unknown as (resources: unknown) => Promise<unknown>)(
      createResources({
        start: START,
        end: END,
        environment: 'production',
        filters: filtersParamOf('iOS', '1.2.3'),
        kuery: 'attributes.server.address : "api.example.com"',
      })
    );

    expect(response).toEqual(RESPONSE);
    expect(jest.mocked(getMobileRequestFilterOptions)).toHaveBeenCalledWith(
      expect.objectContaining({
        indices: [OTEL_TRACES_INDEX],
        filters: { serviceName: 'shop-mobile', filters: filtersOf('iOS', '1.2.3') },
        kuery: 'attributes.server.address : "api.example.com"',
        start: Date.parse(START),
        end: Date.parse(END),
        environment: 'production',
      })
    );
    expect(mobileRouteRepository[MOBILE_NETWORK_FILTER_OPTIONS_ENDPOINT]).toEqual(
      expect.objectContaining({
        options: APPLICATION_TAB_ROUTE_OPTIONS,
        security: APPLICATION_TAB_ROUTE_SECURITY,
      })
    );
  });
});

describe('mobile Network environments route', () => {
  it("reads the environments from the space's traces over the time range alone", async () => {
    const RESPONSE = { environments: ['production', 'staging'] };
    jest.mocked(getMobileRequestEnvironments).mockResolvedValue(RESPONSE);
    const { handler } = mobileRouteRepository[MOBILE_NETWORK_ENVIRONMENTS_ENDPOINT];

    const response = await (handler as unknown as (resources: unknown) => Promise<unknown>)(
      createResources({ start: START, end: END })
    );

    expect(response).toEqual(RESPONSE);
    expect(jest.mocked(getMobileRequestEnvironments)).toHaveBeenCalledWith(
      expect.objectContaining({
        indices: [OTEL_TRACES_INDEX],
        serviceName: 'shop-mobile',
        start: Date.parse(START),
        end: Date.parse(END),
      })
    );
    expect(mobileRouteRepository[MOBILE_NETWORK_ENVIRONMENTS_ENDPOINT]).toEqual(
      expect.objectContaining({
        options: APPLICATION_TAB_ROUTE_OPTIONS,
        security: APPLICATION_TAB_ROUTE_SECURITY,
      })
    );
  });

  it('takes the time range alone, not the filters or a KQL query', () => {
    const { params } = mobileRouteRepository[MOBILE_NETWORK_ENVIRONMENTS_ENDPOINT];
    const schema = params as unknown as {
      shape: { query: { safeParse: (query: unknown) => { success: boolean; data?: object } } };
    };

    expect(
      schema.shape.query.safeParse({ start: START, end: END, kuery: 'host : "a"', filters: 'x' })
    ).toEqual({ success: true, data: { start: START, end: END } });
    expect(schema.shape.query.safeParse({ start: END, end: START }).success).toBe(false);
  });
});
