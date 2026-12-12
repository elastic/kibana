/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit } from 'lodash';
import { ToolingLog } from '@kbn/tooling-log';
import type { EsTestCluster } from '@kbn/test';
import { createTestEsCluster } from '@kbn/test';
import { buildGroupHash } from '../../../../rule_executor/build_alert_events';
import type { EsqlRow } from '../../row_coercion';
import { arrowFormat } from '../arrow_format';
import { jsonFormat } from '../json_format';
import { collectBatches } from '../test_utils';
import type { EsqlResponseFormat } from '../types';

const INDEX = 'alerting-v2-format-parity';

const MAPPINGS = {
  properties: {
    host: { type: 'keyword' },
    client_ip: { type: 'ip' },
    ips: { type: 'ip' },
    seen: { type: 'date' },
    seen_nanos: { type: 'date_nanos' },
    bytes: { type: 'long' },
    counts: { type: 'long' },
    ratio: { type: 'double' },
    unsigned: { type: 'unsigned_long' },
    port: { type: 'integer' },
    level: { type: 'short' },
    priority: { type: 'byte' },
    active: { type: 'boolean' },
    flags: { type: 'boolean' },
    tags: { type: 'keyword' },
    release: { type: 'version' },
    message: { type: 'text' },
    labels: { type: 'flattened' },
    location: { type: 'geo_point' },
    area: { type: 'geo_shape' },
    spot: { type: 'point' },
    floor: { type: 'shape' },
    window: { type: 'date_range' },
    band: { type: 'double_range' },
    embedding: { type: 'dense_vector', dims: 3 },
    score: { type: 'dense_vector', dims: 1 },
    rollup: {
      type: 'aggregate_metric_double',
      metrics: ['min', 'max', 'sum', 'value_count'],
      default_metric: 'max',
    },
    latency: { type: 'histogram' },
    digest: { type: 'tdigest' },
    spread: { type: 'exponential_histogram' },
  },
} as const;

const DOCUMENTS = [
  {
    host: 'host-a',
    client_ip: '192.168.1.1',
    ips: ['10.0.0.2', '10.0.0.1'],
    seen: '2026-08-24T14:01:32.123Z',
    seen_nanos: '2026-08-24T14:01:32.123456789Z',
    bytes: 1,
    counts: [2, 1],
    ratio: 0.5,
    unsigned: 42,
    port: 443,
    level: -3,
    priority: 7,
    active: true,
    flags: [true, false],
    tags: ['web', 'edge'],
    release: '1.2.3',
    message: 'connection refused',
    labels: { team: 'edge', region: { name: 'eu', zones: ['b', 'a'] } },
    location: 'POINT (23.7275 37.9838)',
    area: 'POLYGON ((0 0, 4 0, 0 4, 0 0), (1 1, 2 1, 1 2, 1 1))',
    spot: 'POINT (0.00001 15000000)',
    floor: 'MULTILINESTRING ((0 0, 1 1), (2 2, 3 3))',
    window: { gte: '2026-01-01T00:00:00Z', lt: '2026-02-01T12:30:00.123Z' },
    band: { gte: 0.1, lt: 15000000 },
    embedding: [0.3, 0.00001, 16777217],
    score: [0.2],
    rollup: { min: 1, max: 15000000, sum: 0.00001, value_count: 3 },
    latency: { values: [0.1, 0.25, 1], counts: [3, 7, 9] },
    digest: { centroids: [0.5, 2.5], counts: [2, 9007199254740991] },
    spread: {
      scale: 3,
      sum: 10.5,
      min: 0.5,
      max: 4,
      zero: { count: 2, threshold: 0.001 },
      positive: { indices: [1, 2], counts: [3, 4] },
      negative: { indices: [-1], counts: [5] },
    },
  },
  {
    host: 'host-b',
    client_ip: '2001:db8::1',
    ips: ['::1', '192.168.0.1', 'fe80::ab:0:0:cd'],
    seen: '1999-12-31T23:59:59.999Z',
    seen_nanos: '2026-01-01T00:00:00.000000001Z',
    bytes: 9007199254740991,
    counts: [7],
    unsigned: '18446744073709551615',
    port: 2147483647,
    level: 32767,
    priority: -128,
    active: false,
    flags: [true],
    tags: ['db'],
    release: '2.0.0-beta.1',
    message: 'disk full',
    labels: { team: 'db', replicas: 3 },
    location: 'POINT (179.99999 89.99999)',
    area: 'BBOX (-10, 10, 20, -20)',
    spot: 'POINT (-1234.5 0.001)',
    floor: 'MULTIPOLYGON (((0 0, 1 0, 0 1, 0 0)), ((5 5, 6 5, 5 6, 5 5)))',
    window: { gte: '-0001-06-01T00:00:00Z', lte: '2026-01-01' },
    band: { gt: -1 },
    embedding: [-1.5, 0.1, 3.3333333],
    rollup: { min: -2, max: 2, sum: 0, value_count: 1 },
    latency: { values: [], counts: [] },
    digest: { centroids: [], counts: [] },
    spread: { scale: -2, positive: { indices: [0], counts: [1] } },
  },
  {
    host: 'host-c',
    client_ip: '::ffff:10.1.2.3',
    unsigned: '9223372036854775808',
    area: 'GEOMETRYCOLLECTION (POINT (1 2), LINESTRING (3 4, 5 6))',
    band: [
      { gte: 3, lt: 4 },
      { gte: 1, lt: 2 },
    ],
  },
];

/** Elasticsearch excludes `dense_vector` values from `_source` by default. */
const sourceOf = (document: (typeof DOCUMENTS)[number]) => omit(document, ['embedding', 'score']);

const EVAL_COLUMNS = {
  geohash_coarse: 'ST_GEOHASH(location, 1)',
  geohash_fine: 'ST_GEOHASH(location, 12)',
  geotile_coarse: 'ST_GEOTILE(location, 0)',
  geotile_fine: 'ST_GEOTILE(location, 29)',
  geohex_coarse: 'ST_GEOHEX(location, 0)',
  geohex_fine: 'ST_GEOHEX(location, 15)',
  // Indexed geometries lose double precision, so only a literal can carry a subnormal coordinate.
  subnormal_point: 'TO_CARTESIANPOINT("POINT (4.9E-324 1.0)")',
};

const COLUMNS = [...Object.keys(MAPPINGS.properties), ...Object.keys(EVAL_COLUMNS), '_source'];

const QUERY = [
  `FROM ${INDEX} METADATA _source`,
  `EVAL ${Object.entries(EVAL_COLUMNS)
    .map(([column, expression]) => `${column} = ${expression}`)
    .join(', ')}`,
  'SORT host',
  `KEEP ${COLUMNS.join(', ')}`,
].join(' | ');

const TIME_SERIES_INDEX = 'alerting-v2-format-parity-tsdb';

const TIME_SERIES_QUERY = `FROM ${TIME_SERIES_INDEX} METADATA _tsid | SORT host | KEEP _tsid, host`;

describe('ES|QL response format parity (integration)', () => {
  let esServer: EsTestCluster;

  const queryRows = async (format: EsqlResponseFormat, query = QUERY): Promise<EsqlRow[]> => {
    const source = await format.open(
      esServer.getClient(),
      { query, drop_null_columns: true },
      { signal: new AbortController().signal }
    );

    try {
      return (await collectBatches(source.batches)).flat();
    } finally {
      await source.close?.();
    }
  };

  let jsonRows: EsqlRow[];
  let arrowRows: EsqlRow[];
  let jsonTimeSeriesRows: EsqlRow[];
  let arrowTimeSeriesRows: EsqlRow[];

  beforeAll(async () => {
    esServer = createTestEsCluster({
      license: 'trial',
      log: new ToolingLog({ writeTo: process.stdout, level: 'info' }),
    });
    await esServer.start();

    const client = esServer.getClient();
    // The client's mapping types do not model `tdigest` yet.
    await client.transport.request({
      method: 'PUT',
      path: `/${INDEX}`,
      body: { mappings: MAPPINGS },
    });
    await client.bulk({
      index: INDEX,
      refresh: true,
      operations: DOCUMENTS.flatMap((document) => [{ create: {} }, document]),
    });

    await client.indices.create({
      index: TIME_SERIES_INDEX,
      settings: { index: { mode: 'time_series', routing_path: ['host'] } },
      mappings: {
        properties: {
          '@timestamp': { type: 'date' },
          host: { type: 'keyword', time_series_dimension: true },
          cpu: { type: 'double', time_series_metric: 'gauge' },
        },
      },
    });
    await client.bulk({
      index: TIME_SERIES_INDEX,
      refresh: true,
      operations: ['host-a', 'host-b'].flatMap((host) => [
        { create: {} },
        { '@timestamp': new Date().toISOString(), host, cpu: 1 },
      ]),
    });

    [jsonRows, arrowRows, jsonTimeSeriesRows, arrowTimeSeriesRows] = await Promise.all([
      queryRows(jsonFormat),
      queryRows(arrowFormat),
      queryRows(jsonFormat, TIME_SERIES_QUERY),
      queryRows(arrowFormat, TIME_SERIES_QUERY),
    ]);
  });

  afterAll(async () => {
    await esServer.stop();
  });

  it('decodes the reference rows from the JSON format', () => {
    expect(jsonRows).toEqual([
      {
        host: 'host-a',
        client_ip: '192.168.1.1',
        ips: ['10.0.0.1', '10.0.0.2'],
        seen: Date.parse('2026-08-24T14:01:32.123Z'),
        seen_nanos: Date.parse('2026-08-24T14:01:32.123Z'),
        bytes: 1,
        counts: [1, 2],
        ratio: 0.5,
        unsigned: 42,
        port: 443,
        level: -3,
        priority: 7,
        active: true,
        flags: [false, true],
        tags: ['edge', 'web'],
        release: '1.2.3',
        message: 'connection refused',
        labels: { team: 'edge', 'region.name': 'eu', 'region.zones': ['a', 'b'] },
        location: 'POINT (23.7275 37.9838)',
        area: 'POLYGON ((0.0 0.0, 4.0 0.0, 0.0 4.0, 0.0 0.0), (1.0 1.0, 2.0 1.0, 1.0 2.0, 1.0 1.0))',
        spot: 'POINT (1.0E-5 1.5E7)',
        floor: 'MULTILINESTRING ((0.0 0.0, 1.0 1.0),(2.0 2.0, 3.0 3.0))',
        window: '2026-01-01T00:00:00.000Z..2026-02-01T12:30:00.123Z',
        band: '0.1..1.5E7',
        embedding: [0.3, 0.00001, 16777216],
        score: 0.2,
        rollup: '{"min":1.0,"max":1.5E7,"sum":1.0E-5,"value_count":3}',
        latency: '{"values":[0.1,0.25,1.0],"counts":[3,7,9]}',
        digest:
          '{"min":0.5,"max":2.5,"sum":2.2517998136852476E16,"centroids":[0.5,2.5],"counts":[2,9007199254740991]}',
        spread: DOCUMENTS[0].spread,
        geohash_coarse: 's',
        geohash_fine: 'swbb5ftzdvd2',
        geotile_coarse: '0/0/0',
        geotile_fine: '29/303820468/207117153',
        geohex_coarse: '803ffffffffffff',
        geohex_fine: '8f1eda743a8cb11',
        subnormal_point: 'POINT (4.9E-324 1.0)',
        _source: sourceOf(DOCUMENTS[0]),
      },
      {
        host: 'host-b',
        client_ip: '2001:db8::1',
        ips: ['::1', '192.168.0.1', 'fe80::ab:0:0:cd'],
        seen: Date.parse('1999-12-31T23:59:59.999Z'),
        seen_nanos: Date.parse('2026-01-01T00:00:00.000Z'),
        bytes: 9007199254740991,
        counts: 7,
        ratio: null,
        unsigned: 2 ** 64,
        port: 2147483647,
        level: 32767,
        priority: -128,
        active: false,
        flags: true,
        tags: 'db',
        release: '2.0.0-beta.1',
        message: 'disk full',
        labels: { team: 'db', replicas: '3' },
        location: 'POINT (179.99999 89.99999)',
        area: 'BBOX (-10.0, 10.0, 20.0, -20.0)',
        spot: 'POINT (-1234.5 0.001)',
        floor:
          'MULTIPOLYGON (((0.0 0.0, 1.0 0.0, 0.0 1.0, 0.0 0.0)),((5.0 5.0, 6.0 5.0, 5.0 6.0, 5.0 5.0)))',
        window: '-0001-06-01T00:00:00.000Z..2026-01-02T00:00:00.000Z',
        band: '-0.9999999999999999..Infinity',
        embedding: [-1.5, 0.1, 3.3333333],
        score: null,
        rollup: '{"min":-2.0,"max":2.0,"sum":0.0,"value_count":1}',
        latency: '{"values":[],"counts":[]}',
        digest: '{"centroids":[],"counts":[]}',
        spread: {
          scale: -2,
          sum: 1.8823529411764703,
          min: 1,
          max: 15.999999999999998,
          positive: { indices: [0], counts: [1] },
        },
        geohash_coarse: 'z',
        geohash_fine: 'zzzzzzzzzy0s',
        geotile_coarse: '0/0/0',
        geotile_fine: '29/536870897/0',
        geohex_coarse: '8001fffffffffff',
        geohex_fine: '8f0326233ab039a',
        subnormal_point: 'POINT (4.9E-324 1.0)',
        _source: sourceOf(DOCUMENTS[1]),
      },
      {
        host: 'host-c',
        client_ip: '10.1.2.3',
        ips: null,
        seen: null,
        seen_nanos: null,
        bytes: null,
        counts: null,
        ratio: null,
        unsigned: 2 ** 63,
        port: null,
        level: null,
        priority: null,
        active: null,
        flags: null,
        tags: null,
        release: null,
        message: null,
        labels: null,
        location: null,
        area: 'GEOMETRYCOLLECTION (POINT (1.0 2.0),LINESTRING (3.0 4.0, 5.0 6.0))',
        spot: null,
        floor: null,
        window: null,
        band: ['1.0..2.0', '3.0..4.0'],
        embedding: null,
        score: null,
        rollup: null,
        latency: null,
        digest: null,
        spread: null,
        geohash_coarse: null,
        geohash_fine: null,
        geotile_coarse: null,
        geotile_fine: null,
        geohex_coarse: null,
        geohex_fine: null,
        subnormal_point: 'POINT (4.9E-324 1.0)',
        _source: sourceOf(DOCUMENTS[2]),
      },
    ]);
  });

  it('decodes the same rows from the Arrow format', () => {
    expect(arrowRows).toStrictEqual(jsonRows);
  });

  it.each(COLUMNS)(
    'computes the same group hash from both formats when grouping by %s',
    (column) => {
      const hashes = (rows: EsqlRow[]) =>
        rows.map((rowDoc) => buildGroupHash({ rowDoc, groupKeyFields: [column] }));

      expect(hashes(arrowRows)).toEqual(hashes(jsonRows));
    }
  );

  it.each(['labels', '_source'])('computes one group hash per distinct %s value', (column) => {
    const hashes = arrowRows.map((rowDoc) => buildGroupHash({ rowDoc, groupKeyFields: [column] }));

    expect(new Set(hashes).size).toBe(DOCUMENTS.length);
  });

  describe('time series', () => {
    it('decodes one base64url _tsid per series from the JSON format', () => {
      const tsids = jsonTimeSeriesRows.map(({ _tsid: tsid }) => tsid);

      expect(tsids).toEqual([expect.stringMatching(/^[\w-]+$/), expect.stringMatching(/^[\w-]+$/)]);
      expect(new Set(tsids).size).toBe(2);
    });

    it('decodes the same rows from the Arrow format', () => {
      expect(arrowTimeSeriesRows).toStrictEqual(jsonTimeSeriesRows);
    });

    it('computes the same group hash from both formats when grouping by _tsid', () => {
      const hashes = (rows: EsqlRow[]) =>
        rows.map((rowDoc) => buildGroupHash({ rowDoc, groupKeyFields: ['_tsid'] }));

      expect(hashes(arrowTimeSeriesRows)).toEqual(hashes(jsonTimeSeriesRows));
    });
  });
});
