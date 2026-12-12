/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { DeeplyMockedApi } from '@kbn/core-elasticsearch-client-server-mocks';
import { Type } from 'apache-arrow/Arrow.node';
import { parse } from 'ipaddr.js';
import type { EsqlRow } from '../row_coercion';
import {
  createMockEsClient,
  mockHelpersEsqlArrowBatches,
  mockHelpersEsqlToArrowReader,
  type MockArrowReader,
} from '../../../test_utils';
import { arrowFormat, decodeArrowBatch } from './arrow_format';
import { ESQL_TYPE_METADATA_KEY } from './arrow/column_decoders';
import { collectBatches } from './test_utils';

describe('decodeArrowBatch', () => {
  const field = (name: string, esqlType?: string, typeId: Type = Type.Utf8) => ({
    name,
    typeId,
    metadata: new Map(esqlType === undefined ? [] : [[ESQL_TYPE_METADATA_KEY, esqlType]]),
  });
  const listField = (name: string, esqlType: string) => field(name, esqlType, Type.List);

  const batchOf = (fields: Array<ReturnType<typeof field>>, rows: EsqlRow[]) => ({
    schema: { fields },
    toArray: () => rows.map((row) => ({ toJSON: () => row })),
  });

  /** Stands in for the Arrow `Vector` that `toJSON()` returns for a multi-value cell. */
  const vectorOf = (...values: unknown[]): Iterable<unknown> => ({
    *[Symbol.iterator]() {
      yield* values;
    },
  });

  const bytesOf = (address: string) => Uint8Array.from(parse(address).toByteArray());

  it('coerces BigInt columns to Number', () => {
    const batch = batchOf(
      [field('host', 'keyword'), field('cpu', 'long')],
      [{ host: 'host-a', cpu: BigInt(80) }]
    );

    expect(decodeArrowBatch(batch)).toEqual([{ host: 'host-a', cpu: 80 }]);
  });

  it('truncates date and date_nanos columns to integer epoch millis', () => {
    const batch = batchOf(
      [field('bucket', 'date'), field('precise', 'date_nanos')],
      [{ bucket: 1787580092123, precise: 1787580092123.4568 }]
    );

    expect(decodeArrowBatch(batch)).toEqual([{ bucket: 1787580092123, precise: 1787580092123 }]);
  });

  it('leaves fractional non-date columns untouched', () => {
    const batch = batchOf([field('ratio', 'double')], [{ ratio: 12.75 }]);

    expect(decodeArrowBatch(batch)).toEqual([{ ratio: 12.75 }]);
  });

  it('formats ip columns as the JSON format does', () => {
    const batch = batchOf(
      [field('client.ip', 'ip')],
      [{ 'client.ip': bytesOf('192.168.1.1') }, { 'client.ip': bytesOf('2001:db8::1') }]
    );

    expect(decodeArrowBatch(batch)).toEqual([
      { 'client.ip': '192.168.1.1' },
      { 'client.ip': '2001:db8::1' },
    ]);
  });

  it('parses _source and flattened columns into objects', () => {
    const batch = batchOf(
      [field('_source', '_source'), field('labels', 'flattened')],
      [{ _source: '{"host":"host-a","bytes":1}', labels: '{"team":"edge"}' }]
    );

    expect(decodeArrowBatch(batch)).toEqual([
      { _source: { host: 'host-a', bytes: 1 }, labels: { team: 'edge' } },
    ]);
  });

  it('decodes multi-value columns element-wise into arrays', () => {
    const batch = batchOf(
      [listField('ips', 'ip'), listField('counts', 'long'), listField('buckets', 'date_nanos')],
      [
        {
          ips: vectorOf(bytesOf('10.0.0.1'), bytesOf('10.0.0.2')),
          counts: vectorOf(BigInt(1), BigInt(2)),
          buckets: vectorOf(1787580092123.4568, 1787580095123.99),
        },
      ]
    );

    expect(decodeArrowBatch(batch)).toEqual([
      {
        ips: ['10.0.0.1', '10.0.0.2'],
        counts: [1, 2],
        buckets: [1787580092123, 1787580095123],
      },
    ]);
  });

  it('unwraps a multi-value column holding a single value, as the JSON format does', () => {
    const batch = batchOf(
      [listField('ips', 'ip'), listField('counts', 'long')],
      [{ ips: vectorOf(bytesOf('10.0.0.1')), counts: vectorOf(BigInt(7)) }]
    );

    expect(decodeArrowBatch(batch)).toEqual([{ ips: '10.0.0.1', counts: 7 }]);
  });

  it('keeps null values, including null multi-values', () => {
    const batch = batchOf(
      [field('client.ip', 'ip'), listField('ips', 'ip')],
      [{ 'client.ip': null, ips: null }]
    );

    expect(decodeArrowBatch(batch)).toEqual([{ 'client.ip': null, ips: null }]);
  });

  it('leaves columns of a type without a decoder untouched', () => {
    const batch = batchOf(
      [field('version', 'version'), field('untagged')],
      [{ version: '1.2.3', untagged: 'value' }]
    );

    expect(decodeArrowBatch(batch)).toEqual([{ version: '1.2.3', untagged: 'value' }]);
  });

  it('throws an error naming the column when a value cannot be decoded', () => {
    const batch = batchOf(
      [field('client.ip', 'ip')],
      [{ 'client.ip': Uint8Array.from([1, 2, 3]) }]
    );

    expect(() => decodeArrowBatch(batch)).toThrow();
  });

  it('throws when a multi-value column holds something other than a list', () => {
    const batch = batchOf([listField('ips', 'ip')], [{ ips: 42 }]);

    expect(() => decodeArrowBatch(batch)).toThrow();
  });

  it('returns an empty array for an empty batch', () => {
    expect(decodeArrowBatch(batchOf([field('host', 'keyword')], []))).toEqual([]);
  });
});

describe('arrowFormat', () => {
  let mockEsClient: DeeplyMockedApi<ElasticsearchClient>;
  const request = { query: 'FROM logs-*', drop_null_columns: true } as const;
  const options = { signal: new AbortController().signal };

  beforeEach(() => {
    mockEsClient = createMockEsClient();
  });

  it('is named arrow and declares no row cap of its own', () => {
    expect(arrowFormat.name).toBe('arrow');
    expect(arrowFormat).not.toHaveProperty('maxRows');
  });

  it('forwards the request and transport options verbatim to the esql helper', async () => {
    mockHelpersEsqlArrowBatches(mockEsClient, [{ numRows: 1, rows: [{ host: 'host-a' }] }]);

    const source = await arrowFormat.open(mockEsClient, request, options);
    await collectBatches(source.batches);

    expect(mockEsClient.helpers.esql).toHaveBeenCalledWith(request, options);
    expect(mockEsClient.esql.query).not.toHaveBeenCalled();
  });

  it('yields one decoded batch per record batch, in order', async () => {
    mockHelpersEsqlArrowBatches(mockEsClient, [
      { numRows: 1, rows: [{ host: 'host-a' }] },
      { numRows: 1, rows: [{ host: 'host-b' }] },
    ]);

    const source = await arrowFormat.open(mockEsClient, request, options);

    expect(await collectBatches(source.batches)).toEqual([
      [{ host: 'host-a' }],
      [{ host: 'host-b' }],
    ]);
  });

  it('yields one empty batch when the result set is empty, matching jsonFormat', async () => {
    mockHelpersEsqlArrowBatches(mockEsClient, [{ numRows: 0, rows: [] }]);

    const source = await arrowFormat.open(mockEsClient, request, options);

    expect(await collectBatches(source.batches)).toEqual([[]]);
  });

  it('throws when the helper resolves without a reader', async () => {
    mockHelpersEsqlToArrowReader(mockEsClient, jest.fn().mockResolvedValue(undefined));

    await expect(arrowFormat.open(mockEsClient, request, options)).rejects.toThrow(
      'toArrowReader returned undefined'
    );
  });

  it('cancels the reader on close when it is still open', async () => {
    const reader = mockHelpersEsqlArrowBatches(mockEsClient, []);

    const source = await arrowFormat.open(mockEsClient, request, options);
    await source.close?.();

    expect(reader.cancel).toHaveBeenCalledTimes(1);
  });

  it('does not cancel a reader that already closed itself', async () => {
    const reader: MockArrowReader = {
      closed: true,
      cancel: jest.fn().mockResolvedValue(undefined),
      async *[Symbol.asyncIterator]() {
        // never iterated in this test
      },
    };
    mockHelpersEsqlToArrowReader(mockEsClient, jest.fn().mockResolvedValue(reader));

    const source = await arrowFormat.open(mockEsClient, request, options);
    await source.close?.();

    expect(reader.cancel).not.toHaveBeenCalled();
  });
});
