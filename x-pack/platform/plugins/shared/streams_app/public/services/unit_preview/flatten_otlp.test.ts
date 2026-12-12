/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { cloneDeep } from 'lodash';
import type { UnitPreviewRecord } from '@kbn/streams-plugin/common';
import {
  DOC_RECORDS,
  LOG_RECORDS,
  SPAN_RECORDS,
} from '../unit_preview_client/fixture_otlp_records';
import {
  defaultColumnOrder,
  flattenOtlpItem,
  flattenSampledRecord,
  inferFieldTypes,
} from './flatten_otlp';

const logWith = (logRecord: Record<string, unknown>): UnitPreviewRecord => ({
  id: '0-1-0',
  otlp: { resourceLogs: [{ scopeLogs: [{ logRecords: [logRecord] }] }] },
});

describe('flattenSampledRecord', () => {
  it('names the fields of a log record by their OTTL path', () => {
    expect(flattenSampledRecord(LOG_RECORDS[0], 'logs')).toEqual({
      'log.time_unix_nano': '1796115600000000000',
      'log.observed_time_unix_nano': '1796115600002500000',
      'log.severity_number': 9,
      'log.severity_text': 'INFO',
      'log.body': 'GET /cart 200 in 12ms',
      'log.attributes["http.status"]': 200,
      'log.attributes["http.method"]': 'GET',
      'log.attributes["url.path"]': '/cart',
      'log.attributes["user"]["name"]': 'user-0',
      'log.attributes["user"]["id"]': 1000,
      'log.attributes["tags"]': ['web', 'shop'],
      'log.attributes["cache.hit"]': true,
      'log.attributes["duration_ms"]': 12.5,
      'log.trace_id': '000000000000000000000000a1b2c3d4',
      'log.span_id': '0000000000001f00',
      'resource.attributes["service.name"]': 'checkout',
      'resource.attributes["host.name"]': 'web-01',
      'resource.attributes["deployment.environment"]': 'production',
      'instrumentation_scope.name': 'com.acme.shop.http',
      'instrumentation_scope.version': '1.4.2',
    });
  });

  it('keeps the fields of a document in the body map', () => {
    expect(flattenSampledRecord(DOC_RECORDS[1], 'docs')).toEqual({
      'log.time_unix_nano': '1796115601000000000',
      'log.observed_time_unix_nano': '1796115601001200000',
      'log.body["@timestamp"]': '2026-12-01T09:00:01.000Z',
      'log.body["order.status"]': 'paid',
      'log.body["order.items"]': 2,
      'log.body["order.total"]': 23.49,
      'log.body["customer"]["id"]': 'c-2001',
      'log.body["customer"]["country"]': 'DE',
      'log.attributes["data_stream.dataset"]': 'orders',
      'instrumentation_scope.attributes["elastic.mapping.mode"]': 'bodymap',
    });
  });

  it('gives the events and links of a span as counts, and not as columns', () => {
    const row = flattenSampledRecord(SPAN_RECORDS[3], 'traces');

    expect(row).toEqual({
      'span.trace_id': '000000000000000000000000a1b2c3d4',
      'span.span_id': '0000000000002f03',
      'span.parent_span_id': '0000000000002f00',
      'span.name': 'charge card',
      'span.kind': 3,
      'span.start_time_unix_nano': '1796115603000000000',
      'span.end_time_unix_nano': '1796115603070000000',
      'span.status.code': 2,
      'span.status.message': 'upstream timed out',
      'span.attributes["http.method"]': 'GET',
      'span.attributes["http.status"]': 500,
      'span.attributes["db.system"]': 'postgresql',
      'span.events': 2,
      'span.links': 1,
      'resource.attributes["service.name"]': 'checkout',
      'resource.attributes["host.name"]': 'web-04',
      'resource.attributes["deployment.environment"]': 'production',
      'instrumentation_scope.name': 'com.acme.shop.tracing',
      'instrumentation_scope.version': '0.9.0',
    });
    expect(Object.keys(row).filter((column) => column.includes('exception'))).toEqual([]);
  });

  it('counts no events and no links for a span without them', () => {
    const row = flattenSampledRecord(
      { id: '2-1-0', otlp: { resourceSpans: [{ scopeSpans: [{ spans: [{ name: 'bare' }] }] }] } },
      'traces'
    );

    expect(row).toEqual({ 'span.name': 'bare', 'span.events': 0, 'span.links': 0 });
  });

  describe('values', () => {
    const bodyOf = (body: unknown) => flattenSampledRecord(logWith({ body }), 'logs');

    it('decodes each kind of scalar', () => {
      expect(bodyOf({ stringValue: 'text' })).toEqual({ 'log.body': 'text' });
      expect(bodyOf({ boolValue: false })).toEqual({ 'log.body': false });
      expect(bodyOf({ doubleValue: 0.5 })).toEqual({ 'log.body': 0.5 });
      expect(bodyOf({ bytesValue: 'aGVsbG8=' })).toEqual({ 'log.body': 'aGVsbG8=' });
      expect(bodyOf({})).toEqual({ 'log.body': null });
    });

    it('shows an integer as a number when a number can hold it, and as its text otherwise', () => {
      expect(bodyOf({ intValue: '42' })).toEqual({ 'log.body': 42 });
      expect(bodyOf({ intValue: '-7' })).toEqual({ 'log.body': -7 });
      expect(bodyOf({ intValue: 42 })).toEqual({ 'log.body': 42 });
      expect(bodyOf({ intValue: '9007199254740993' })).toEqual({ 'log.body': '9007199254740993' });
    });

    it('keeps an array in one cell, with its values decoded', () => {
      expect(
        bodyOf({
          arrayValue: {
            values: [
              { intValue: '1' },
              { stringValue: 'two' },
              { kvlistValue: { values: [{ key: 'three', value: { boolValue: true } }] } },
            ],
          },
        })
      ).toEqual({ 'log.body': [1, 'two', { three: true }] });
    });

    it('expands a map to its leaves, however deep', () => {
      expect(
        bodyOf({
          kvlistValue: {
            values: [
              {
                key: 'a',
                value: {
                  kvlistValue: {
                    values: [
                      { key: 'b', value: { kvlistValue: { values: [] } } },
                      { key: 'c', value: { stringValue: 'leaf' } },
                    ],
                  },
                },
              },
            ],
          },
        })
      ).toEqual({ 'log.body["a"]["b"]': {}, 'log.body["a"]["c"]': 'leaf' });
    });

    it('keeps a dot in a key as part of the key, and escapes a quote', () => {
      const row = flattenSampledRecord(
        logWith({
          attributes: [
            { key: 'http.status_code', value: { intValue: '200' } },
            { key: 'say "hi"', value: { stringValue: 'x' } },
          ],
        }),
        'logs'
      );

      expect(row).toEqual({
        'log.attributes["http.status_code"]': 200,
        'log.attributes["say \\"hi\\""]': 'x',
      });
    });
  });

  it('gives an empty row for a record it cannot read', () => {
    expect(flattenSampledRecord({ id: 'x', otlp: {} }, 'logs')).toEqual({});
    expect(flattenSampledRecord({ id: 'x', otlp: { resourceLogs: 'no' } }, 'logs')).toEqual({});
  });

  it.each([
    ['a record without an item', { id: 'x' }],
    ['a record whose item is not an object', { id: 'x', otlp: 'no' }],
    ['a record whose item is a list', { id: 'x', otlp: [] }],
    ['a record that is not an object', null],
  ])('gives an empty row for %s, on every signal', (_name, malformed) => {
    const record = malformed as unknown as UnitPreviewRecord;

    expect(flattenSampledRecord(record, 'logs')).toEqual({});
    expect(flattenSampledRecord(record, 'docs')).toEqual({});
    expect(flattenSampledRecord(record, 'traces')).toEqual({});
  });

  it.each([
    ['logs', LOG_RECORDS[0]],
    ['docs', DOC_RECORDS[0]],
    ['traces', SPAN_RECORDS[0]],
  ] as const)('does not change a %s record', (signal, record) => {
    const before = cloneDeep(record);

    const row = flattenSampledRecord(record, signal);
    // A row that shared an array with the record would change the record here.
    Object.values(row).forEach((value) => Array.isArray(value) && value.push('changed'));

    expect(record).toEqual(before);
  });
});

describe('flattenOtlpItem', () => {
  it('gives the row of a bare item, which is what a simulated record returns', () => {
    expect(flattenOtlpItem(LOG_RECORDS[0].otlp, 'logs')).toEqual(
      flattenSampledRecord(LOG_RECORDS[0], 'logs')
    );
    expect(flattenOtlpItem(SPAN_RECORDS[0].otlp, 'traces')).toEqual(
      flattenSampledRecord(SPAN_RECORDS[0], 'traces')
    );
  });

  it('gives an empty row for an item that is not an object', () => {
    expect(flattenOtlpItem(undefined, 'logs')).toEqual({});
    expect(flattenOtlpItem('no', 'traces')).toEqual({});
  });
});

describe('defaultColumnOrder', () => {
  it('starts a log with its time, severity and body', () => {
    const rows = LOG_RECORDS.slice(0, 3).map((record) => flattenSampledRecord(record, 'logs'));

    expect(defaultColumnOrder('logs', rows)).toEqual([
      'log.time_unix_nano',
      'log.severity_text',
      'log.body',
    ]);
  });

  it('starts a document with its time and the fields of its body', () => {
    const rows = DOC_RECORDS.slice(0, 3).map((record) => flattenSampledRecord(record, 'docs'));

    expect(defaultColumnOrder('docs', rows)).toEqual([
      'log.time_unix_nano',
      'log.body["@timestamp"]',
      'log.body["customer"]["country"]',
      'log.body["customer"]["id"]',
      'log.body["order.items"]',
      'log.body["order.status"]',
      'log.body["order.total"]',
    ]);
  });

  it('starts a span with its start, name, kind and status', () => {
    const rows = SPAN_RECORDS.slice(0, 3).map((record) => flattenSampledRecord(record, 'traces'));

    expect(defaultColumnOrder('traces', rows).slice(0, 4)).toEqual([
      'span.start_time_unix_nano',
      'span.name',
      'span.kind',
      'span.status.code',
    ]);
  });

  it('leaves out a column that no row has', () => {
    expect(defaultColumnOrder('logs', [{ 'log.body': 'only' }])).toEqual(['log.body']);
  });
});

describe('inferFieldTypes', () => {
  it('gives the type of the values of a column, and a date for a time in nanoseconds', () => {
    expect(
      inferFieldTypes([
        {
          'log.time_unix_nano': '1796115600000000000',
          'log.body': 'text',
          'log.severity_number': 9,
          'log.attributes["cache.hit"]': true,
        },
      ])
    ).toEqual([
      { name: 'log.time_unix_nano', type: 'date' },
      { name: 'log.body', type: 'string' },
      { name: 'log.severity_number', type: 'number' },
      { name: 'log.attributes["cache.hit"]', type: 'boolean' },
    ]);
  });

  it('gives no type for a column whose values disagree, are arrays or are missing', () => {
    expect(
      inferFieldTypes([
        { mixed: 1, list: ['a'], empty: null },
        { mixed: 'one', list: ['b'] },
        { mixed: 2 },
      ])
    ).toEqual([]);
  });
});
