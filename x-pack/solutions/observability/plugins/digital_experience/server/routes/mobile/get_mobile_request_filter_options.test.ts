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
import type { MobilePanelFilters } from '../../../common/mobile/filters';
import { OTEL_TRACES_INDEX } from '../../../common/otel_data';
import { timeFilter } from '../../lib/esql';
import { getMobileRequestFilterOptions } from './get_mobile_request_filter_options';

const START = Date.parse('2026-01-01T00:00:00.000Z');
const END = Date.parse('2026-01-02T00:00:00.000Z');
const KUERY = 'attributes.url.path : "/api/search"';
const FILTERS: MobilePanelFilters = {
  serviceName: 'shop-mobile',
  filters: {
    network: [{ value: 'cell', exclude: false }],
    country: [{ value: 'ES', exclude: false }],
  },
};

const setup = (rowsOf: (query: string) => Array<Record<string, unknown>>) => {
  const { client, esClient } = createTracedEsClientMock();
  client.esql.query.mockImplementation((async ({ query }: { query: string }) =>
    esqlResponse(rowsOf(query))) as never);
  const run = () =>
    getMobileRequestFilterOptions({
      esClient,
      indices: [OTEL_TRACES_INDEX, `eu-west:${OTEL_TRACES_INDEX}`],
      filters: FILTERS,
      start: START,
      end: END,
      environment: 'production',
      kuery: KUERY,
      timeZone: 'Europe/Madrid',
    });
  return { client, run };
};

const requestOf = (client: ReturnType<typeof createTracedEsClientMock>['client'], column: string) =>
  client.esql.query.mock.calls
    .map(([request]) => request)
    .find(({ query }) => query.includes(`EVAL value = ${column}`));

describe('getMobileRequestFilterOptions', () => {
  it("lists a request's own network and country, counted once per span, not its session's last ones", async () => {
    const { run } = setup((query) =>
      query.includes('EVAL value = request_network')
        ? [
            { value: 'wifi', count: 30 },
            { value: 'cell', count: 20 },
          ]
        : query.includes('EVAL value = request_country')
          ? [{ value: 'FR', count: 30 }]
          : []
    );

    const { options } = await run();

    expect(options.network).toEqual([
      { key: 'wifi', count: 30 },
      { key: 'cell', count: 20 },
    ]);
    expect(options.country).toEqual([{ key: 'FR', count: 30 }]);
  });

  it("reads the spans with the other filters but the option's own, the environment, and the tab's KQL query", async () => {
    const { client, run } = setup(() => []);

    await run();

    const network = requestOf(client, 'request_network');
    expect(network?.query).toContain(`FROM ${OTEL_TRACES_INDEX}, eu-west:${OTEL_TRACES_INDEX}`);
    expect(network?.query).toContain('value = request_network');
    // Counted by span id, not grouped per request, which reads every span id.
    expect(network?.query).toContain('count = COUNT_DISTINCT(span_id)');
    expect(network?.query).not.toContain('BY trace_id');
    // The options read the span's own fields, so its URL isn't parsed.
    expect(network?.query).not.toContain('URI_PARTS');
    expect(network?.query).not.toContain('IN ("cell")');
    expect(network?.query).toContain('IN ("ES")');
    expect(network?.query).toContain('`service.environment` == "production"');
    expect(network?.filter).toEqual(timeFilter(START, END, undefined));
    expect(network?.query).toContain('| WHERE KQL("attributes.url.path : \\"/api/search\\"")');
    expect(network?.time_zone).toBe('Europe/Madrid');
    expect(requestOf(client, 'request_country')?.query).toContain('IN ("cell")');
  });

  it('lists every environment of the range, whatever the filters and KQL query', async () => {
    const { client, run } = setup((query) =>
      query.includes('BY `service.environment`')
        ? [
            { docs: 5, 'service.environment': 'production' },
            { docs: 2, 'service.environment': 'staging' },
          ]
        : []
    );

    const { environments } = await run();

    expect(environments).toEqual(['production', 'staging']);
    const request = client.esql.query.mock.calls
      .map(([call]) => call)
      .find(({ query }) => query.includes('BY `service.environment`'));
    expect(request?.filter).toEqual(timeFilter(START, END, undefined));
    expect(request?.query).not.toContain('IN ("cell")');
    expect(request?.query).not.toContain('KQL(');
    // The spans the tab counts, without grouping them per request first.
    expect(request?.query).toContain('WHERE span_id IS NOT NULL');
    expect(request?.query).not.toContain('BY trace_id');
    expect(request?.query).not.toContain('URI_PARTS');
  });
});
