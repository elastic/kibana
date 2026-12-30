/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { apiTest, type ApiClientFixture } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { OTEL_TRACES_INDEX } from '../../../../common/otel_data';
import { MOBILE_SESSIONS_READ_PATTERN } from '../../../../common/sessions';
import type {
  MobileEndpoint,
  MobileHostCoverageResponse,
  MobileNetworkResponse,
  MobileRequestEnvironmentsResponse,
  MobileRequestFilterOptionsResponse,
} from '../../../../common/types/network';
import {
  deleteMobileNetworkData,
  ingestMobileNetworkData,
  MOBILE_APPS,
  MOBILE_NETWORK_APPS,
  MOBILE_NETWORK_EXPECTED,
  MOBILE_NETWORK_HOST,
  MOBILE_NETWORK_URL_CASES,
  MOBILE_NETWORK_URLS_APPS,
  mobileNetworkSlowestStart,
  mobileNetworkSlowestTraceId,
} from '../../common/fixtures/mobile_data';
import { mobileFilters } from '../../common/fixtures/mobile_filters';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

// This config's apps: the UI config writes its own, which a shared cluster would read too.
const MOBILE_NETWORK_APP = MOBILE_NETWORK_APPS.api;
const MOBILE_NETWORK_URLS_APP = MOBILE_NETWORK_URLS_APPS.api;

const {
  COMMON_HEADERS,
  TIME_RANGE,
  createRole,
  mobileNetworkCoveragePath,
  mobileNetworkEnvironmentsPath,
  mobileNetworkFilterOptionsPath,
  mobileNetworkPath,
} = testData;
const { search, reports, orders } = MOBILE_NETWORK_EXPECTED;

const readOnly = (names: string[]) => ({
  ...createRole({ digital_experience: ['read'], apm: ['read'] }),
  elasticsearch: { cluster: [], indices: [{ names, privileges: ['read'] }] },
});

/** Both Kibana privileges and the OTel traces, which the requests are read from. */
const OTEL_TRACES_ONLY_ROLE = readOnly([OTEL_TRACES_INDEX]);

/** Both Kibana privileges and the mobile summaries, but not the OTel traces. */
const SUMMARIES_ONLY_ROLE = readOnly([MOBILE_SESSIONS_READ_PATTERN]);

const HOUR_MS = 60 * 60 * 1000;

const findEndpoint = (endpoints: MobileEndpoint[], endpoint: string): MobileEndpoint => {
  const found = endpoints.find((row) => row.endpoint === endpoint);
  expect(found).toBeDefined();
  return found as MobileEndpoint;
};

/** The host and endpoint of each item, sorted by endpoint, to compare regardless of order. */
const hostsAndEndpointsOf = (
  items: ReadonlyArray<{ host: string | null; endpoint: string | null }>
) =>
  items
    .map(({ host, endpoint }) => ({ host, endpoint }))
    .sort((a, b) => (a.endpoint ?? '').localeCompare(b.endpoint ?? ''));

// The route reads the request spans themselves, so the requests are read as soon as they are indexed.
apiTest.describe('Digital Experience mobile network API', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  let startMs = 0;

  apiTest.beforeAll(async ({ apiServices, esClient }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
    startMs = await ingestMobileNetworkData(esClient, 'api');
  });

  apiTest.afterAll(async ({ apiServices, esClient }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
    await deleteMobileNetworkData(esClient, 'api');
  });

  /** An hour either side of the fixture's requests. */
  const fixtureRange = () => ({
    start: new Date(startMs - HOUR_MS).toISOString(),
    end: new Date(startMs + HOUR_MS).toISOString(),
  });

  const getNetwork = async (
    apiClient: ApiClientFixture,
    cookieHeader: Record<string, string>,
    serviceName: string,
    query: Record<string, string> = {}
  ): Promise<MobileNetworkResponse> => {
    const response = await apiClient.get(
      mobileNetworkPath(serviceName, { ...fixtureRange(), ...query }),
      {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      }
    );
    expect(response).toHaveStatusCode(200);
    return response.body as MobileNetworkResponse;
  };

  apiTest('answers 400 for a range that starts after it ends', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

    const response = await apiClient.get(
      mobileNetworkPath(MOBILE_NETWORK_APP, {
        start: TIME_RANGE.rangeTo,
        end: TIME_RANGE.rangeFrom,
      }),
      { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
    );

    expect(response).toHaveStatusCode(400);
  });

  apiTest(
    'groups requests by method, host and normalized path, ranked by count',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const { endpoints } = await getNetwork(apiClient, cookieHeader, MOBILE_NETWORK_APP);

      // Android's `url.full` with a query and iOS's `url.path` are one row, on one host; the four
      // kinds of ID in the orders' paths are one row too.
      const rows = endpoints.map(({ method, host, endpoint, count }) => ({
        method,
        host,
        endpoint,
        count,
      }));
      const row = (endpoint: string, count: number) => ({
        method: 'GET',
        host: MOBILE_NETWORK_HOST,
        endpoint,
        count,
      });
      expect(rows).toStrictEqual([
        row(search.endpoint, search.count),
        row(orders.endpoint, orders.count),
        row(reports.endpoint, reports.count),
      ]);
    }
  );

  apiTest(
    'splits the failures by class and rates them over the known outcomes',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const { endpoints } = await getNetwork(apiClient, cookieHeader, MOBILE_NETWORK_APP);

      const row = findEndpoint(endpoints, orders.endpoint);
      expect(row).toMatchObject({
        count: orders.count,
        withOutcome: orders.withOutcome,
        clientErrors: orders.clientErrors,
        serverErrors: orders.serverErrors,
        networkFailures: orders.networkFailures,
      });
      // Over the 10 requests with an outcome, not the 11 requests.
      expect(row.count).toBeGreaterThan(row.withOutcome);
      expect(row.failureRate).toBeCloseTo(orders.failureRate);
      expect(findEndpoint(endpoints, search.endpoint)).toMatchObject({
        clientErrors: 0,
        serverErrors: 0,
        networkFailures: 0,
        failureRate: 0,
      });
    }
  );

  apiTest('leaves out the requests outside the range', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

    // The hour before the requests.
    const { endpoints, connections } = await getNetwork(
      apiClient,
      cookieHeader,
      MOBILE_NETWORK_APP,
      { start: new Date(startMs - HOUR_MS).toISOString(), end: new Date(startMs).toISOString() }
    );

    expect(endpoints).toStrictEqual([]);
    expect(connections).toStrictEqual([]);
  });

  apiTest(
    'reads the endpoints with the OTel traces privilege alone',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(OTEL_TRACES_ONLY_ROLE);

      const { endpoints, isPartial } = await getNetwork(
        apiClient,
        cookieHeader,
        MOBILE_NETWORK_APP
      );

      expect(endpoints.map(({ endpoint, count }) => ({ endpoint, count }))).toStrictEqual([
        { endpoint: search.endpoint, count: search.count },
        { endpoint: orders.endpoint, count: orders.count },
        { endpoint: reports.endpoint, count: reports.count },
      ]);
      expect(isPartial).toBe(false);
    }
  );

  apiTest(
    'says the read is partial without the OTel traces privilege, even with the summaries',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(SUMMARIES_ONLY_ROLE);

      const { endpoints, connections, isPartial } = await getNetwork(
        apiClient,
        cookieHeader,
        MOBILE_NETWORK_APP
      );

      expect(endpoints).toStrictEqual([]);
      expect(connections).toStrictEqual([]);
      expect(isPartial).toBe(true);
    }
  );

  apiTest('says the read is complete with full access', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

    const { isPartial } = await getNetwork(apiClient, cookieHeader, MOBILE_NETWORK_APP);

    expect(isPartial).toBe(false);
  });

  apiTest(
    'sums the time spent so a frequent fast endpoint outranks a rare slow one',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const { endpoints } = await getNetwork(apiClient, cookieHeader, MOBILE_NETWORK_APP);

      const searchRow = findEndpoint(endpoints, search.endpoint);
      const reportsRow = findEndpoint(endpoints, reports.endpoint);
      expect(searchRow.timeSpentMs).toBeCloseTo(search.timeSpentMs);
      expect(reportsRow.timeSpentMs).toBeCloseTo(reports.timeSpentMs);
      expect(searchRow.timeSpentMs ?? 0).toBeGreaterThan(reportsRow.timeSpentMs ?? 0);
      expect(reportsRow.p95Ms).toBeGreaterThan(searchRow.p95Ms ?? Infinity);
    }
  );

  // The traces by request host
  const getCoverage = async (
    apiClient: ApiClientFixture,
    cookieHeader: Record<string, string>,
    query: Record<string, string> = {}
  ): Promise<MobileHostCoverageResponse> => {
    const response = await apiClient.get(
      mobileNetworkCoveragePath(MOBILE_NETWORK_APP, { ...fixtureRange(), ...query }),
      { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
    );
    expect(response).toHaveStatusCode(200);
    return response.body as MobileHostCoverageResponse;
  };

  // Each request is a trace of its own, and none has a backend span: the spans of the other apps
  // are on traces of their own.
  const REQUESTS = search.count + reports.count + orders.count;

  apiTest(
    'counts the traces of the requests by host, as the endpoints count them',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      expect(await getCoverage(apiClient, cookieHeader)).toStrictEqual({
        isTruncated: false,
        hosts: [{ host: MOBILE_NETWORK_HOST, checked: REQUESTS, reached: 0, unchecked: 0 }],
      });
    }
  );

  apiTest('narrows the traces with the page filters', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

    const { hosts } = await getCoverage(apiClient, cookieHeader, {
      filters: mobileFilters({ os: ['iOS'] }),
    });

    expect(hosts).toStrictEqual([
      {
        host: MOBILE_NETWORK_HOST,
        checked: search.iosCount + orders.iosCount,
        reached: 0,
        unchecked: 0,
      },
    ]);
  });

  apiTest(
    'counts a trace with a span of a backend service as reached',
    async ({ apiClient, samlAuth, esClient }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      const index = 'traces-apm-dxmobilecoverage';
      const id = 'dx-mobile-coverage-transaction';
      await esClient.create({
        index,
        id,
        refresh: 'wait_for',
        document: {
          '@timestamp': mobileNetworkSlowestStart(startMs),
          trace: { id: mobileNetworkSlowestTraceId('api') },
          processor: { event: 'transaction', name: 'transaction' },
          transaction: {
            id: '0000000000000d01',
            name: 'GET /api/orders/{id}/items',
            type: 'request',
            sampled: true,
            duration: { us: 30000 },
          },
          event: { duration: 30000000, outcome: 'success' },
          service: { name: 'orders-api' },
          agent: { name: 'nodejs', version: '4.0.0' },
        },
      });
      try {
        const { hosts } = await getCoverage(apiClient, cookieHeader);

        expect(hosts).toStrictEqual([
          { host: MOBILE_NETWORK_HOST, checked: REQUESTS, reached: 1, unchecked: 0 },
        ]);
      } finally {
        await esClient.deleteByQuery({
          index,
          query: { ids: { values: [id] } },
          ignore_unavailable: true,
          refresh: true,
        });
      }
    }
  );

  apiTest('narrows the endpoints to an OS', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

    const { endpoints } = await getNetwork(apiClient, cookieHeader, MOBILE_NETWORK_APP, {
      filters: mobileFilters({ os: ['iOS'] }),
    });

    // The reports are Android only.
    expect(endpoints.map(({ endpoint, count }) => ({ endpoint, count }))).toStrictEqual([
      { endpoint: search.endpoint, count: search.iosCount },
      { endpoint: orders.endpoint, count: orders.iosCount },
    ]);
    const row = findEndpoint(endpoints, orders.endpoint);
    expect(row.clientErrors).toBe(orders.iosClientErrors);
    expect(row.failureRate).toBeCloseTo(orders.iosFailureRate);
  });

  apiTest('gives a sample request with its trace id', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

    const { endpoints } = await getNetwork(apiClient, cookieHeader, MOBILE_NETWORK_APP);

    const { slowestRequest } = findEndpoint(endpoints, orders.endpoint);
    expect(slowestRequest).toMatchObject({
      traceId: mobileNetworkSlowestTraceId('api'),
      startTime: mobileNetworkSlowestStart(startMs),
      // The UI config's requests are written beside these, on traces of their own, so none of its
      // client spans counts as a backend span of this request.
      backendSpanCount: 0,
    });
    expect(slowestRequest?.durationMs).toBeCloseTo(orders.slowestDurationMs);
  });

  apiTest(
    'gives a row per connection type and carrier, with no carrier on wifi',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const { connections } = await getNetwork(apiClient, cookieHeader, MOBILE_NETWORK_APP);

      expect(
        connections.map(({ connectionType, carrier, count }) => ({
          connectionType,
          carrier,
          count,
        }))
      ).toStrictEqual(
        MOBILE_NETWORK_EXPECTED.connections.map(({ connectionType, carrier, count }) => ({
          connectionType,
          carrier,
          count,
        }))
      );
      // Every request of a connection takes as long, so its percentile is exact.
      connections.forEach((connection, index) => {
        const expected = MOBILE_NETWORK_EXPECTED.connections[index];
        expect(connection.p95Ms).toBe(expected.p95Ms);
        expect(connection.failureRate).toBeCloseTo(expected.failureRate);
      });
    }
  );

  apiTest(
    "lists the environments of the range's requests apart from the filters",
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(
        mobileNetworkEnvironmentsPath(MOBILE_NETWORK_APP, fixtureRange()),
        { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
      );

      expect(response).toHaveStatusCode(200);
      // The fixture's spans report no environment, so the picker lists them as not defined.
      expect(response.body as MobileRequestEnvironmentsResponse).toStrictEqual({
        environments: [ENVIRONMENT_NOT_DEFINED_VALUE],
      });
    }
  );

  apiTest(
    "lists the network filter's values with their requests, a selected one keeping the others",
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      const { connections } = MOBILE_NETWORK_EXPECTED;
      const requestsOn = (connectionType: string) =>
        connections
          .filter((connection) => connection.connectionType === connectionType)
          .reduce((total, { count }) => total + count, 0);

      const response = await apiClient.get(
        mobileNetworkFilterOptionsPath(MOBILE_NETWORK_APP, {
          ...fixtureRange(),
          filters: mobileFilters({ network: ['cell'] }),
        }),
        { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
      );

      expect(response).toHaveStatusCode(200);
      const { options } = response.body as MobileRequestFilterOptionsResponse;
      // Each request's own connection, counted once per span, as the Connections table counts it.
      expect(options.network).toStrictEqual([
        { key: 'wifi', count: requestsOn('wifi') },
        { key: 'cell', count: requestsOn('cell') },
      ]);
    }
  );

  apiTest('narrows the connections to an OS', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

    const { connections } = await getNetwork(apiClient, cookieHeader, MOBILE_NETWORK_APP, {
      filters: mobileFilters({ os: ['iOS'] }),
    });

    // The reports, which report no connection, are Android only.
    expect(connections.map(({ connectionType }) => connectionType)).not.toContain(null);
    expect(connections.reduce((total, { count }) => total + count, 0)).toBe(
      MOBILE_NETWORK_EXPECTED.search.iosCount + MOBILE_NETWORK_EXPECTED.orders.iosCount
    );
  });

  apiTest(
    'excludes a connection type, keeping the requests that report none',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const { connections } = await getNetwork(apiClient, cookieHeader, MOBILE_NETWORK_APP, {
        filters: mobileFilters({}, { network: ['cell'] }),
      });

      expect(
        connections.map(({ connectionType, count }) => ({ connectionType, count }))
      ).toStrictEqual(
        MOBILE_NETWORK_EXPECTED.connections
          .filter(({ connectionType }) => connectionType !== 'cell')
          .map(({ connectionType, count }) => ({ connectionType, count }))
      );
    }
  );

  apiTest(
    'applies every page filter, such as a device none of the requests come from',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const { endpoints, connections } = await getNetwork(
        apiClient,
        cookieHeader,
        MOBILE_NETWORK_APP,
        { filters: mobileFilters({ device: ['Pixel 8'] }) }
      );

      expect(endpoints).toStrictEqual([]);
      expect(connections).toStrictEqual([]);
    }
  );

  apiTest(
    "narrows the endpoints and connections by the tab's KQL query, on the span fields",
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      // Only search requests go over the second carrier.
      const { endpoints, connections } = await getNetwork(
        apiClient,
        cookieHeader,
        MOBILE_NETWORK_APP,
        { kuery: 'attributes.network.carrier.name : "Vodafone"' }
      );

      const vodafone = MOBILE_NETWORK_EXPECTED.connections.find(
        ({ carrier }) => carrier === 'Vodafone'
      );
      expect(endpoints.map(({ endpoint, count }) => ({ endpoint, count }))).toStrictEqual([
        { endpoint: search.endpoint, count: vodafone?.count },
      ]);
      expect(connections.map(({ carrier, count }) => ({ carrier, count }))).toStrictEqual([
        { carrier: 'Vodafone', count: vodafone?.count },
      ]);
    }
  );

  apiTest(
    'reads the host and endpoint of requests that send only url.full',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const { endpoints } = await getNetwork(apiClient, cookieHeader, MOBILE_NETWORK_URLS_APP);

      expect(hostsAndEndpointsOf(endpoints)).toStrictEqual(
        hostsAndEndpointsOf(MOBILE_NETWORK_URL_CASES)
      );
    }
  );

  apiTest(
    'answers no endpoints for an application without HTTP spans',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      // The app has spans in `TIME_RANGE`, none of them requests.
      const { endpoints, connections } = await getNetwork(
        apiClient,
        cookieHeader,
        MOBILE_APPS.reactNative,
        { start: TIME_RANGE.rangeFrom, end: TIME_RANGE.rangeTo }
      );

      expect(endpoints).toStrictEqual([]);
      expect(connections).toStrictEqual([]);
    }
  );
});
