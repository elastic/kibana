/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { LOCAL_INDICES } from '../../../common/indices';
import { MOBILE_VIEWS_LIMIT, MOBILE_VIEWS_MIN_LOADS } from '../../../common/mobile/views';
import {
  getMobileViews,
  mobileCrashesByViewQuery,
  mobileSlowestViewsQuery,
  mobileViewsByErrorsQuery,
  mobileViewsByUsageQuery,
  type MobileViewsQueryOptions,
} from './get_mobile_views';
import { getMobileRendering, mobileRenderingQuery } from './get_mobile_rendering';

const HOUR = 60 * 60 * 1000;
const START = 40 * 24 * HOUR;
const END = START + 3 * HOUR;

const options: MobileViewsQueryOptions = {
  filters: {
    serviceName: 'shop-mobile',
    filters: {
      os: [{ value: 'iOS', exclude: false }],
      release: [{ value: '2.0.0', exclude: false }],
    },
    screen: 'Checkout',
  },
  environment: 'production',
  logs: ['logs-generic.otel-default'],
  traces: ['traces-generic.otel-default'],
};

// Without the backticks that quote the dotted field names
const textOf = (query: { toRequest: () => { query: string } }): string =>
  query.toRequest().query.replace(/`/g, '');

describe('mobile views queries', () => {
  it.each([
    ['usage', mobileViewsByUsageQuery],
    ['errors', mobileViewsByErrorsQuery],
    ['slowest', mobileSlowestViewsQuery],
    ['crashes', mobileCrashesByViewQuery],
  ] as const)('filters the %s by service, OS, release, environment and screen', (_, build) => {
    const query = textOf(build(options));

    expect(query).toContain('resource.attributes.os.name');
    expect(query).toContain('service.version IN ("2.0.0")');
    expect(query).toContain('attributes.app.screen.name ==');
    expect(query).toContain('deployment.environment');
    expect(query).toMatch(new RegExp(`LIMIT ${MOBILE_VIEWS_LIMIT}$`));
  });

  it('leaves the screen out of the filters when none is set', () => {
    const { screen, ...rest } = options.filters;

    expect(textOf(mobileViewsByUsageQuery({ ...options, filters: rest }))).not.toContain(
      'attributes.app.screen.name =='
    );
    expect(screen).toBe('Checkout');
  });

  it('counts the loads of a screen once per span, and its users by installation', () => {
    const query = textOf(mobileViewsByUsageQuery(options));

    expect(query).toContain('loads = COUNT_DISTINCT(span_id)');
    expect(query).toContain('users = COUNT_DISTINCT(resource.attributes.app.installation.id)');
    expect(query).toContain('SORT loads DESC, screen');
  });

  it('divides the errors by the loads, and leaves the rate out without loads', () => {
    const query = textOf(mobileViewsByErrorsQuery(options));

    expect(query).toContain('event_name == "exception"');
    expect(query).toContain('error_rate = CASE(loads > 0, TO_DOUBLE(errors) / loads, NULL)');
    expect(query).toContain('SORT errors DESC, screen');
  });

  it('ranks the slowest screens by the average load time, from the minimum of loads', () => {
    const query = textOf(mobileSlowestViewsQuery(options));

    expect(MOBILE_VIEWS_MIN_LOADS).toBe(20);
    expect(query).toContain(`WHERE loads >= ${MOBILE_VIEWS_MIN_LOADS}`);
    expect(query).toContain('SORT average_load_ms DESC, screen');
  });

  it('counts the crashes of both SDKs on the crash-time screen', () => {
    const query = textOf(mobileCrashesByViewQuery(options));

    expect(query).toContain('"app.crash"');
    expect(query).toContain('"crash"');
    expect(query).toContain('crashes = COUNT(*) BY screen = attributes.app.screen.name');
  });
});

describe('getMobileViews', () => {
  const run = async (rowsOf: (operation: string) => Array<Record<string, unknown>>) => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockImplementation((async (
      operation: string
    ): Promise<ReturnType<typeof esqlResponse>> => esqlResponse(rowsOf(operation))) as never);
    const response = await getMobileViews({
      esClient,
      indices: LOCAL_INDICES,
      filters: options.filters,
      start: START,
      end: END,
      environment: 'production',
    });
    return { client, response };
  };

  it('reads the four tables in parallel, and shows no rate for a screen without loads', async () => {
    const { client, response } = await run(() => [
      { screen: 'Checkout', loads: 30, users: 4, errors: 3, error_rate: 0.1, average_load_ms: 812, crashes: 2 },
      { screen: 'Orphan', errors: 2, loads: 0, crashes: 1 },
    ]);

    expect(client.esql.query).toHaveBeenCalledTimes(4);
    expect(response.byUsage[0]).toEqual({ screen: 'Checkout', loads: 30, users: 4 });
    expect(response.byErrors).toEqual([
      { screen: 'Checkout', errors: 3, errorRate: 0.1 },
      { screen: 'Orphan', errors: 2 },
    ]);
    expect(response.slowest[0]).toEqual({ screen: 'Checkout', loads: 30, averageLoadTimeMs: 812 });
    expect(response.crashes).toEqual([
      { screen: 'Checkout', crashes: 2 },
      { screen: 'Orphan', crashes: 1 },
    ]);
  });

  it('answers empty lists for an app that sends no screens', async () => {
    const { response } = await run(() => []);

    expect(response).toEqual({ byUsage: [], byErrors: [], slowest: [], crashes: [] });
  });
});

describe('mobile rendering', () => {
  it('reads the rendering events with frame data, filtered by OS, release, environment and screen', () => {
    const query = textOf(
      mobileRenderingQuery(
        { filters: options.filters, environment: 'production', logs: options.logs },
        { value: 3600, unit: 's' }
      )
    );

    expect(query).toContain('event_name == "elastic.app.screen.rendering"');
    expect(query).toContain('attributes.app.screen.name ==');
    expect(query).toContain('resource.attributes.os.name');
    expect(query).toContain('WHERE frame_total > 0');
    expect(query).toContain('frozen_visits = COUNT(*) WHERE frame_frozen > 0');
    expect(query).toContain('total_frames = SUM(frame_total)');
  });

  it('returns the counts per bucket, and none without rendering events', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const run = () =>
      getMobileRendering({
        esClient,
        indices: LOCAL_INDICES,
        filters: options.filters,
        start: START,
        end: END,
        timeZone: 'UTC',
      });
    client.esql.query.mockResolvedValue(
      esqlResponse([
        {
          bucket: new Date(START).toISOString(),
          visits: 10,
          frozen_visits: 2,
          slow_frames: 30,
          total_frames: 1000,
        },
      ]) as never
    );

    expect(await run()).toEqual({
      histogram: expect.objectContaining({ start: START, end: END }),
      buckets: [
        { timestamp: START, visits: 10, frozenVisits: 2, slowFrames: 30, totalFrames: 1000 },
      ],
    });

    client.esql.query.mockResolvedValue(esqlResponse([]) as never);
    expect(await run()).toMatchObject({ buckets: [] });
  });
});
