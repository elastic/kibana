/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { LOCAL_INDICES } from '../../../common/indices';
import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import { createTracedEsClientMock } from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { toApplicationSearch } from '../application_tab_route';
import {
  APPLICATION_ERROR_DETAILS_ENDPOINT,
  errorDetailsRouteRepository,
} from '../error_details/route';
import { getErrorOccurrence } from './get_error_occurrence';
import { APPLICATION_ERROR_OCCURRENCE_ENDPOINT, errorOccurrenceRouteRepository } from './route';

jest.mock('../application_tab_route', () => ({
  ...jest.requireActual('../application_tab_route'),
  toApplicationSearch: jest.fn(),
}));
jest.mock('./get_error_occurrence', () => ({
  ...jest.requireActual('./get_error_occurrence'),
  getErrorOccurrence: jest.fn(),
}));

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

describe('the backend trace of an occurrence', () => {
  const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
  const occurrence = {
    cursor: 'cursor',
    timestamp: '2026-12-13T20:00:00.000Z',
    type: 'TypeError',
    message: 'x is undefined',
    stacktrace: null,
    browser: 'Chrome',
    version: '1.0',
    sessionId: 's',
    traceId: TRACE_ID,
    hasPrevious: false,
    hasNext: false,
  };
  const backendSpans = {
    aggregations: {
      traces: { buckets: [{ key: TRACE_ID, doc_count: 3, transactions: { doc_count: 1 } }] },
    },
  };

  const run = async (
    found: object,
    answer: (client: ReturnType<typeof createTracedEsClientMock>['client']) => void = (client) => {
      client.search.mockResolvedValue(backendSpans as never);
    }
  ) => {
    const { client, esClient } = createTracedEsClientMock();
    answer(client);
    const logger = loggingSystemMock.createLogger();
    jest.mocked(toApplicationSearch).mockResolvedValue({
      esClient,
      indices: LOCAL_INDICES,
      serviceName: 'shop',
      start: 0,
      end: 1,
    });
    jest
      .mocked(getErrorOccurrence)
      .mockResolvedValue({ occurrence: found, breadcrumbs: [] } as never);
    const handler = route.handler as (resources: unknown) => Promise<{ occurrence: object }>;
    const response = await handler({
      params: { path, query },
      request: { events: { aborted$: NEVER } },
      logger,
      plugins: {},
      isCrossProjectSearch: () => false,
      context: {
        core: Promise.resolve({
          savedObjects: { client: {} },
          // The route guard reads the `digitalExperience.enabled` flag before the handler runs.
          featureFlags: { getBooleanValue: async () => true },
        }),
      },
    });
    return { client, logger, occurrence: response.occurrence };
  };

  it('does not search for an occurrence without a trace', async () => {
    const found = { ...occurrence, traceId: null };
    const { client, occurrence: result } = await run(found);
    expect(client.search).not.toHaveBeenCalled();
    expect(result).toEqual(found);
  });

  it("counts the backend spans of this cluster's occurrence in its backend indices", async () => {
    const { client, occurrence: result } = await run(occurrence);
    expect(client.search.mock.calls[0][0]?.index).toBe('traces-apm*,traces-*.otel-*');
    expect(result).toMatchObject({ backendSpanCount: 3, openableInApm: true, traceIndices: null });
  });

  it("looks for a remote cluster's occurrence in that cluster, where APM can't open it", async () => {
    const { client, occurrence: result } = await run({ ...occurrence, cluster: 'eu-west' });
    const indices = 'eu-west:traces-apm*,eu-west:traces-*.otel-*';
    expect(client.search.mock.calls[0][0]?.index).toBe(indices);
    expect(result).toMatchObject({
      backendSpanCount: 3,
      openableInApm: false,
      traceIndices: indices,
    });
  });

  it('returns the occurrence as it is when the lookup fails', async () => {
    const { logger, occurrence: result } = await run(occurrence, (client) => {
      client.search.mockRejectedValue(new Error('search failed'));
    });
    expect(result).toEqual(occurrence);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('search failed'));
  });
});
