/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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
  },
  {
    host: 'host-c',
    client_ip: '::ffff:10.1.2.3',
    unsigned: '9223372036854775808',
  },
];

const COLUMNS = [...Object.keys(MAPPINGS.properties), '_source'];

const QUERY = `FROM ${INDEX} METADATA _source | SORT host | KEEP ${COLUMNS.join(', ')}`;

describe('ES|QL response format parity (integration)', () => {
  let esServer: EsTestCluster;

  const queryRows = async (format: EsqlResponseFormat): Promise<EsqlRow[]> => {
    const source = await format.open(
      esServer.getClient(),
      { query: QUERY, drop_null_columns: true },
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

  beforeAll(async () => {
    esServer = createTestEsCluster({
      log: new ToolingLog({ writeTo: process.stdout, level: 'info' }),
    });
    await esServer.start();

    const client = esServer.getClient();
    await client.indices.create({ index: INDEX, mappings: MAPPINGS });
    await client.bulk({
      index: INDEX,
      refresh: true,
      operations: DOCUMENTS.flatMap((document) => [{ create: {} }, document]),
    });

    [jsonRows, arrowRows] = await Promise.all([queryRows(jsonFormat), queryRows(arrowFormat)]);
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
        _source: DOCUMENTS[0],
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
        _source: DOCUMENTS[1],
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
        _source: DOCUMENTS[2],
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
});
