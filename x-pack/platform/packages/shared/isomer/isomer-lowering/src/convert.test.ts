/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  dataTableSchema,
  gridSchema,
  metricSchema,
  partitionChartSchema,
  xyChartSchema,
} from '@elastic/isomer-primitives-charts';
import { vegaSchema } from '@kbn/isomer-primitives-vega';

import { convertDashboard, gridComposition } from './convert';
import { readPinnedControls } from './dashboard_context';
import { parseSavedObjectNdjson } from './kibana/from-saved-object/ndjson';
import { selectedAttributes } from './kibana/from-saved-object/dashboard/panels/saved_search';
import { corpusObjects } from './corpus.test_helpers';
import type { EsqlResponse } from './esql_response';

const ndjson = readFileSync(join(__dirname, '../fixtures/web_logs_sample.ndjson'), 'utf8');
const LOGS = 'edf84fe0-e1a0-11e7-b6d5-4dc382ef7f5b';

// Every column the query names, one row of 1s: enough for each binder to build its node.
const executeEsql = async (esql: string): Promise<EsqlResponse> => {
  const names = [...esql.matchAll(/(?:^|[,|]\s*|BY\s+|STATS\s+)`?([A-Za-z_@][\w.@]*)`?\s*=/gm)].map(
    ([, name]) => name
  );
  return {
    columns: names.map((name) => ({ name, type: 'long' })),
    values: [names.map(() => 1)],
  };
};

const panelCount = (): number => {
  const dashboard = ndjson
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .find(({ type, id }) => type === 'dashboard' && id === LOGS);
  return JSON.parse(dashboard.attributes.panelsJSON).length;
};

describe('convertDashboard', () => {
  it('returns every panel in order with its grid box, binding Markdown and tables', async () => {
    const converted = await convertDashboard({
      ndjson,
      dashboardId: LOGS,
      now: Date.parse('2026-10-20T00:00:00Z'),
      executeEsql,
      search: async () => ({ hits: { hits: [] }, aggregations: {} }),
    });
    expect(converted.title).toBe('[Logs] Web Traffic');
    expect(converted.panels).toHaveLength(panelCount());
    for (const panel of converted.panels) {
      expect(panel.grid).toEqual({
        x: expect.any(Number),
        y: expect.any(Number),
        w: expect.any(Number),
        h: expect.any(Number),
      });
      if (panel.node) {
        expect(panel.outcome.status).toBe('converted');
        expect(panel.node.id).toBe(panel.panelId);
      }
    }
    const kinds = converted.panels.map(({ kind, outcome }) => `${kind}:${outcome.status}`);
    expect(kinds).toContain('markdown:converted');
    expect(converted.panels.find(({ kind }) => kind === 'markdown')?.node).toMatchObject({
      type: 'markdown',
      text: expect.stringContaining(''),
    });
  });
});

describe('convertDashboard with the official charts pack', () => {
  const schemas = {
    xyChart: xyChartSchema,
    partitionChart: partitionChartSchema,
    metric: metricSchema,
    dataTable: dataTableSchema,
  };
  it('binds charts to nodes their schemas accept, and every panel onto one grid', async () => {
    const converted = await convertDashboard({
      ndjson,
      dashboardId: LOGS,
      now: Date.parse('2026-10-20T00:00:00Z'),
      executeEsql,
      search: async () => ({ hits: { hits: [] }, aggregations: {} }),
    });
    const charts = converted.panels.flatMap(({ node }) =>
      node && String(node.type) in schemas ? [node] : []
    );
    expect(charts.length).toBeGreaterThan(0);
    for (const node of charts) {
      const parsed = schemas[node.type as keyof typeof schemas].safeParse(node);
      expect(parsed.success ? [] : parsed.error.issues).toEqual([]);
    }
    const [grid] = gridComposition(converted).body;
    expect(grid.panels).toHaveLength(converted.panels.length);
    expect(grid.panels.filter(({ node }) => node.type === 'unsupported').length).toBe(
      converted.panels.filter(({ node }) => !node).length
    );
    expect(gridSchema.safeParse({ ...grid, panels: [] }).success).toBe(true);
  });
});

describe('convertDashboard with controls', () => {
  it('sends the on-screen control selection with every query, and Vega searches, as Kibana does', async () => {
    const dashboard = parseSavedObjectNdjson(ndjson).find(
      ({ type, id }) => type === 'dashboard' && id === LOGS
    )!;
    const [optionsList] = readPinnedControls(
      dashboard.attributes as Record<string, unknown>,
      (dashboard as { references?: never[] }).references ?? []
    ).filter(({ type }) => type === 'options_list_control');
    expect(optionsList).toBeDefined();
    const filters: unknown[] = [];
    const searches: unknown[] = [];
    const converted = await convertDashboard({
      ndjson,
      dashboardId: LOGS,
      now: Date.parse('2026-10-20T00:00:00Z'),
      executeEsql: async (esql, options) => {
        filters.push(options?.filter);
        return executeEsql(esql);
      },
      search: async (_index, body) => {
        searches.push(body);
        return { hits: { hits: [] }, aggregations: {} };
      },
      controls: [{ ...optionsList, config: { ...optionsList.config, selected_options: ['IN'] } }],
      resolveField: async (dataViewId, name) => ({
        dataView: { id: dataViewId, title: 'kibana_sample_data_logs', fields: [] },
        field: { name, type: 'string' },
      }),
    });
    const phrase = { match_phrase: { [String(optionsList.config.field_name)]: 'IN' } };
    expect(converted.diagnostics).toEqual([]);
    expect(filters.length).toBeGreaterThan(0);
    for (const filter of filters.filter(Boolean)) {
      expect(JSON.stringify(filter)).toContain(JSON.stringify(phrase));
    }
    expect(searches.some((body) => JSON.stringify(body).includes(JSON.stringify(phrase)))).toBe(
      true
    );
  });
});

describe('convertDashboard in a time zone', () => {
  it('rounds, buckets and prints dates in the zone, with its instants in UTC', async () => {
    const zones: Array<string | undefined> = [];
    const queries: string[] = [];
    const converted = await convertDashboard({
      ndjson,
      dashboardId: LOGS,
      now: Date.parse('2026-10-20T03:00:00Z'),
      timeRange: { from: 'now-7d/d', to: 'now' },
      timeZone: 'America/New_York',
      executeEsql: async (esql, options) => {
        zones.push(options?.timeZone);
        queries.push(esql);
        // An annotation query keeps its time field first, then the fields its tooltip lists.
        const kept = /\| KEEP ([^|]+)/
          .exec(esql)?.[1]
          ?.split(',')
          .map((name) => name.trim().replace(/`/g, ''));
        if (kept) {
          return {
            columns: kept.map((name, index) => ({ name, type: index === 0 ? 'date' : 'keyword' })),
            values: [
              kept.map((_, index) => (index === 0 ? '2026-10-19T08:30:00.000-04:00' : 'a')),
            ],
          };
        }
        const assigned = /(?:^|[,|]\s*|BY\s+|STATS\s+|EVAL\s+)`?([^`\s=,|()]+)`?\s*=[^=]/gm;
        const names = [...new Set([...esql.matchAll(assigned)].map(([, name]) => name))];
        const buckets = new Set(
          [...esql.matchAll(/`?([^`\s=,|()]+)`?\s*=\s*BUCKET\(/g)].map(([, name]) => name)
        );
        // ES|QL prints a bucket key at the zone's offset.
        return {
          columns: names.map((name) => ({ name, type: buckets.has(name) ? 'date' : 'long' })),
          values: [
            names.map((name) => (buckets.has(name) ? '2026-10-19T00:00:00.000-04:00' : 1)),
          ],
        };
      },
      search: async () => ({ hits: { hits: [] }, aggregations: {} }),
    });
    expect(zones.length).toBeGreaterThan(0);
    expect(new Set(zones)).toEqual(new Set(['America/New_York']));
    // 23:00 on Oct 19 in New York, rounded to its start of day.
    expect(converted.timeRange).toEqual({
      from: '2026-10-12T04:00:00.000Z',
      to: '2026-10-20T03:00:00.000Z',
    });
    // Lens's `auto` over the 7 days and 23 hours.
    expect(queries.some((esql) => /BUCKET\([^)]*, 3h\)/.test(esql))).toBe(true);
    const timeCharts = converted.panels.flatMap(({ node }) =>
      node?.type === 'xyChart' &&
      (node.data as { columns: Array<{ type: string }> }).columns[0]?.type === 'date'
        ? [
            node as {
              data: { columns: Array<{ format?: unknown }>; rows: unknown[][] };
              layers?: Array<{ events?: Array<{ kind: string; at?: string }> }>;
            },
          ]
        : []
    );
    expect(timeCharts.length).toBeGreaterThan(0);
    for (const { data } of timeCharts) {
      expect(data.columns[0]!.format).toEqual({ kind: 'date', timeZone: 'America/New_York' });
      const xs = data.rows.map(([x]) => String(x));
      expect(xs).toContain('2026-10-19T04:00:00.000Z');
      // Empty buckets fill in on New York's 3-hour wall clock, which is UTC-4 until November.
      expect(xs.filter((x) => (Date.parse(x) - 4 * 3_600_000) % (3 * 3_600_000) !== 0)).toEqual([]);
      expect(xs.length).toBeGreaterThan(1);
    }
    const events = timeCharts.flatMap(
      ({ layers }) => layers?.flatMap(({ events: list }) => list ?? []) ?? []
    );
    expect(events.map(({ at }) => at)).toEqual(['2026-10-19T12:30:00.000Z']);
  });
});

describe('Discover sessions', () => {
  const flights = readFileSync(join(__dirname, '../fixtures/flights_sample.ndjson'), 'utf8');
  const FLIGHTS = '7adfa750-4c81-11e8-b3d7-01146121b73d';

  it('runs the selected tab as Discover does: in the time range, by its sort and sample size, time first', async () => {
    const queries: string[] = [];
    const converted = await convertDashboard({
      ndjson: flights,
      dashboardId: FLIGHTS,
      now: Date.parse('2026-10-20T00:00:00Z'),
      executeEsql: async (esql) => {
        queries.push(esql);
        return {
          columns: [
            { name: 'timestamp', type: 'date' },
            { name: 'Carrier', type: 'keyword' },
            { name: 'DestCountry', type: 'keyword' },
            { name: 'FlightTimeMin', type: 'double' },
            { name: 'AvgTicketPrice', type: 'double' },
          ],
          values: [
            ['2026-10-19T10:00:00.000Z', 'JetBeats', ['US', 'CA'], 770.3175659, 224],
            ['2026-10-19T09:00:00.120Z', 'Kibana Airlines', 'GB', 5, 952.4522705],
          ],
        };
      },
      search: async () => ({ hits: { hits: [] }, aggregations: {} }),
    });
    expect(queries).toContain(
      'FROM kibana_sample_data_flights | WHERE `timestamp` >= "2026-10-13T00:00:00.000Z"::DATETIME AND `timestamp` <= "2026-10-20T00:00:00.000Z"::DATETIME | SORT `timestamp` DESC | LIMIT 500'
    );
    const log = converted.panels.find(({ title }) => title === '[Flights] Flight Log');
    expect(log).toMatchObject({ outcome: { status: 'converted', nodeType: 'dataTable' } });
    const { data, pageSize } = log!.node as {
      data: {
        columns: Array<{ label: string; multivalue?: boolean }>;
        rows: unknown[][];
        display: Record<string, string[]>;
      };
      pageSize: number;
    };
    expect(pageSize).toBe(100);
    expect(data.columns.map(({ label }) => label)).toEqual([
      'timestamp',
      'Carrier',
      'DestCountry',
      'FlightTimeMin',
      'AvgTicketPrice',
    ]);
    expect(data.columns[2]!.multivalue).toBe(true);
    expect(data.rows.map((row) => row[2])).toEqual([['US', 'CA'], 'GB']);
    // Discover's `dateFormat`, `format:number:defaultPattern` and the data view's `$0,0.[00]`.
    expect(data.display).toEqual({
      c0: ['Oct 19, 2026 @ 10:00:00.000', 'Oct 19, 2026 @ 09:00:00.120'],
      c2: ['[US, CA]', 'GB'],
      c3: ['770.318', '5'],
      c4: ['$224', '$952.45'],
    });
  });

  it('finds a search source for every saved search and Discover session in the corpus', () => {
    const searches = corpusObjects(['search'], 'searchSourceJSON');
    expect(searches.length).toBeGreaterThan(50);
    const missing = searches.filter(
      ({ attributes }) =>
        !selectedAttributes(attributes as never, {}).kibanaSavedObjectMeta?.searchSourceJSON
    );
    expect(missing.map(({ file, id }) => `${file} ${id}`)).toEqual([]);
  });
});

describe('Lens data tables', () => {
  const lensTable = [
    {
      id: 'orders-view',
      type: 'index-pattern',
      attributes: { title: 'orders', timeFieldName: 'order_date' },
    },
    {
      id: 'daily',
      type: 'dashboard',
      attributes: {
        title: 'Daily',
        timeRestore: true,
        timeFrom: 'now-7d',
        timeTo: 'now',
        kibanaSavedObjectMeta: { searchSourceJSON: '{}' },
        panelsJSON: JSON.stringify([
          {
            type: 'lens',
            panelIndex: 'p1',
            gridData: { x: 0, y: 0, w: 24, h: 15, i: 'p1' },
            embeddableConfig: {
              attributes: {
                title: 'Daily comparison',
                visualizationType: 'lnsDatatable',
                references: [
                  {
                    type: 'index-pattern',
                    id: 'orders-view',
                    name: 'indexpattern-datasource-layer-l1',
                  },
                ],
                state: {
                  query: { query: '', language: 'kuery' },
                  filters: [],
                  datasourceStates: {
                    formBased: {
                      layers: {
                        l1: {
                          columnOrder: ['day', 'total'],
                          columns: {
                            day: {
                              label: 'order_date',
                              dataType: 'date',
                              operationType: 'date_histogram',
                              sourceField: 'order_date',
                              isBucketed: true,
                              params: { interval: 'd' },
                            },
                            total: {
                              label: 'Sum of price',
                              dataType: 'number',
                              operationType: 'sum',
                              sourceField: 'price',
                              isBucketed: false,
                            },
                          },
                        },
                      },
                    },
                  },
                  visualization: {
                    layerId: 'l1',
                    layerType: 'data',
                    columns: [{ columnId: 'day' }, { columnId: 'total' }],
                  },
                },
              },
            },
          },
        ]),
      },
      references: [],
    },
  ]
    .map((object) => JSON.stringify(object))
    .join('\n');

  it('keeps the query’s order and prints a date histogram as Lens does, by its interval', async () => {
    const converted = await convertDashboard({
      ndjson: lensTable,
      dashboardId: 'daily',
      now: Date.parse('2026-10-20T00:00:00Z'),
      executeEsql: async () => ({
        columns: [
          { name: 'day', type: 'date' },
          { name: 'total', type: 'double' },
        ],
        values: [
          ['2026-10-18T00:00:00.000Z', 1],
          ['2026-10-19T00:00:00.000Z', 2],
        ],
      }),
      search: async () => ({ hits: { hits: [] }, aggregations: {} }),
    });
    const { data } = converted.panels[0]!.node as {
      data: { columns: Array<{ label: string }>; rows: unknown[][]; display: Record<string, string[]> };
    };
    expect(data.columns[0]!.label).toBe('order_date per day');
    expect(data.rows.map(([day]) => day)).toEqual([
      '2026-10-18T00:00:00.000Z',
      '2026-10-19T00:00:00.000Z',
    ]);
    // `dateFormat:scaled` for a day.
    expect(data.display.c0).toEqual(['2026-10-18', '2026-10-19']);
  });
});

describe('convertDashboard with Vega results', () => {
  it('keeps a Vega panel’s query in its spec, its results beside it pruned to what the drawing reads', async () => {
    const flights = readFileSync(join(__dirname, '../fixtures/flights_sample.ndjson'), 'utf8');
    const location = (lat: number, lon: number) => ({
      hits: {
        hits: [
          { _source: { OriginLocation: { lat, lon }, DestLocation: { lat, lon }, Origin: 'X' } },
        ],
      },
    });
    // Airport Connections' shape: every origin with every destination, which only a hover draws.
    const airports = Array.from({ length: 60 }, (_, origin) => ({
      key: `A${origin}`,
      doc_count: origin + 1,
      originLocation: location(origin / 2, origin - 30),
      distinations: {
        buckets: Array.from({ length: 60 }, (_unused, dest) => ({
          key: `A${dest}`,
          doc_count: 1,
          destLocation: location(dest / 2, dest - 30),
        })),
      },
    }));
    const converted = await convertDashboard({
      ndjson: flights,
      dashboardId: '7adfa750-4c81-11e8-b3d7-01146121b73d',
      now: Date.parse('2026-10-20T00:00:00Z'),
      executeEsql,
      search: async (_index, body) =>
        (body.aggs as Record<string, unknown> | undefined)?.origins
          ? { aggregations: { origins: { buckets: airports } } }
          : { hits: { hits: [] }, aggregations: {} },
    });
    const panel = converted.panels.find(({ title }) => title?.includes('Airport Connections'));
    expect(panel?.outcome.status).toBe('converted');
    const node = panel!.node as {
      spec: { data: Array<Record<string, unknown>> };
      results: Array<{ path: unknown[]; values: unknown; scope: string }>;
    };
    expect(node.spec.data[0].url).toMatchObject({ index: 'kibana_sample_data_flights' });
    expect(node.results).toEqual([
      { path: ['data', 0], values: expect.anything(), scope: 'static' },
    ]);
    const size = (value: unknown): number =>
      value !== null && typeof value === 'object'
        ? 1 + Object.values(value).reduce<number>((sum, child) => sum + size(child), 0)
        : 1;
    expect(size({ aggregations: { origins: { buckets: airports } } })).toBeGreaterThan(20000);
    expect(size(node.results)).toBeLessThan(2000);
    expect(vegaSchema.safeParse({ ...node, caption: 'Airports.' }).success).toBe(true);
  });
});

describe('convertDashboard with a Vega-Lite map', () => {
  it('compiles as Kibana does, then puts each source’s query back where its result goes', async () => {
    const vlMap = JSON.stringify({
      $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
      config: { kibana: { type: 'map', latitude: 30, longitude: -100, zoom: 3, mapStyle: false } },
      data: {
        url: { index: 'kibana_sample_data_flights', body: { size: 0 } },
        format: { property: 'aggregations.origins.buckets' },
      },
      mark: 'circle',
      encoding: {
        longitude: { field: 'lon', type: 'quantitative' },
        latitude: { field: 'lat', type: 'quantitative' },
      },
    });
    const flights = readFileSync(join(__dirname, '../fixtures/flights_sample.ndjson'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => {
        const object = JSON.parse(line);
        if (object.id !== 'ed78a660-53a0-11e8-acbd-0be0ad9d822b') return line;
        const visState = JSON.parse(object.attributes.visState);
        visState.params.spec = vlMap;
        return JSON.stringify({
          ...object,
          attributes: { ...object.attributes, visState: JSON.stringify(visState) },
        });
      })
      .join('\n');
    const buckets = [
      { lat: 30, lon: -100, unused: 'x' },
      { lat: 35, lon: -90, unused: 'y' },
    ];
    const converted = await convertDashboard({
      ndjson: flights,
      dashboardId: '7adfa750-4c81-11e8-b3d7-01146121b73d',
      now: Date.parse('2026-10-20T00:00:00Z'),
      executeEsql,
      search: async (_index, body) =>
        body.size === 0 && !body.aggs
          ? { aggregations: { origins: { buckets } } }
          : { hits: { hits: [] }, aggregations: {} },
    });
    const panel = converted.panels.find(
      ({ panelId, node }) =>
        node?.mode && panelId && node.type === 'vega' && JSON.stringify(node).includes('"circle"')
    );
    expect(panel?.outcome.status).toBe('converted');
    const node = panel!.node as {
      mode: string;
      spec: Record<string, unknown>;
      results: Array<{ path: Array<string | number>; values: unknown }>;
    };
    expect(node.mode).toBe('vega');
    const [{ path, values }] = node.results;
    const entry = path.reduce<unknown>(
      (cursor, key) => (cursor as Record<string | number, unknown>)[key],
      node.spec
    ) as Record<string, unknown>;
    expect(entry.url).toMatchObject({ index: 'kibana_sample_data_flights' });
    expect(entry.values).toBeUndefined();
    // Vega-Lite's compiled data lists each row's keys, so the rows stay whole: kept, not guessed at.
    expect(values).toMatchObject({ aggregations: { origins: { buckets } } });
    expect(vegaSchema.safeParse({ ...node, caption: 'Points.' }).success).toBe(true);
  });
});

describe('convertDashboard with panel sizes', () => {
  it('lowers every sized node at its panel’s box, as the host’s grid draws it', async () => {
    const flights = readFileSync(join(__dirname, '../fixtures/flights_sample.ndjson'), 'utf8');
    const box = (grid: { w: number; h: number }, { titled }: { titled: boolean }) => ({
      width: grid.w * 20,
      height: grid.h * 25 - (titled ? 30 : 0),
    });
    const converted = await convertDashboard({
      ndjson: flights,
      dashboardId: '7adfa750-4c81-11e8-b3d7-01146121b73d',
      now: Date.parse('2026-10-20T00:00:00Z'),
      executeEsql,
      search: async () => ({ hits: { hits: [] }, aggregations: {} }),
      panelSize: box,
    });
    const sized = converted.panels.filter(
      ({ kind, node }) => node && (kind === 'map' || kind === 'vega')
    );
    expect(sized.map(({ kind }) => kind).sort()).toEqual(['map', 'vega']);
    for (const { grid, node } of sized) {
      expect({ width: node!.width, height: node!.height }).toEqual(box(grid, { titled: true }));
    }
  });
});

describe('convertDashboard markdown', () => {
  it('draws a legacy Markdown visualization as Kibana does, at its font size', async () => {
    const flights = readFileSync(join(__dirname, '../fixtures/flights_sample.ndjson'), 'utf8');
    const converted = await convertDashboard({
      ndjson: flights,
      dashboardId: '7adfa750-4c81-11e8-b3d7-01146121b73d',
      now: Date.parse('2026-10-20T00:00:00Z'),
      executeEsql,
      search: async () => ({ hits: { hits: [] }, aggregations: {} }),
    });
    // `fontSize: 10` points.
    expect(converted.panels.find(({ kind }) => kind === 'markdown')?.node).toMatchObject({
      type: 'markdown',
      appearance: 'kibanaLegacy',
      fontSize: 13.33,
    });
  });
});
