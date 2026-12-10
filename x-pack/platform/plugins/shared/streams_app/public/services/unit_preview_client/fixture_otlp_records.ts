/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UnitPreviewRecord } from '@kbn/streams-plugin/common';

// Records in the shape the pipeline preview decision gives them: one OTLP JSON item per record,
// in its own resource and scope. They are written by hand. Replace them with the records of
// `testdata/preview` of streams-transpiler once its `pkg/preview` is merged.
//
// OTLP JSON writes 64-bit integers as strings (`intValue`, `timeUnixNano`), so they are strings
// here too.

type AnyValue =
  | { stringValue: string }
  | { boolValue: boolean }
  | { intValue: string }
  | { doubleValue: number }
  | { arrayValue: { values: AnyValue[] } }
  | { kvlistValue: { values: KeyValue[] } };

interface KeyValue {
  key: string;
  value: AnyValue;
}

const str = (key: string, value: string): KeyValue => ({ key, value: { stringValue: value } });
const int = (key: string, value: number): KeyValue => ({
  key,
  value: { intValue: String(value) },
});
const kvlist = (key: string, values: KeyValue[]): KeyValue => ({
  key,
  value: { kvlistValue: { values } },
});

// 2026-12-01T09:00:00Z in nanoseconds. A BigInt, since it does not fit in a double.
const START_UNIX_NANO = 1796115600000000000n;
const SECOND = 1000000000n;

const unixNano = (index: number, offsetNanos = 0n): string =>
  String(START_UNIX_NANO + BigInt(index) * SECOND + offsetNanos);

const hex = (value: number, length: number): string => value.toString(16).padStart(length, '0');

const recordId = (partition: number, index: number): string =>
  `${partition}-${18342 + index}-${index % 5}`;

const SERVICES = ['checkout', 'storefront', 'payments'] as const;
const HOSTS = ['web-01', 'web-02', 'web-03', 'web-04'] as const;
const SEVERITIES = [
  { number: 9, text: 'INFO' },
  { number: 9, text: 'INFO' },
  { number: 13, text: 'WARN' },
  { number: 17, text: 'ERROR' },
] as const;
const METHODS = ['GET', 'POST', 'PUT'] as const;
const STATUSES = [200, 200, 201, 404, 500] as const;
const PATHS = ['/cart', '/checkout', '/products/42', '/login'] as const;

const resource = (index: number) => ({
  attributes: [
    str('service.name', SERVICES[index % SERVICES.length]),
    str('host.name', HOSTS[index % HOSTS.length]),
    str('deployment.environment', 'production'),
  ],
});

const logRecord = (index: number): UnitPreviewRecord => {
  const severity = SEVERITIES[index % SEVERITIES.length];
  const method = METHODS[index % METHODS.length];
  const status = STATUSES[index % STATUSES.length];
  const path = PATHS[index % PATHS.length];

  return {
    id: recordId(0, index),
    otlp: {
      resourceLogs: [
        {
          resource: resource(index),
          scopeLogs: [
            {
              scope: { name: 'com.acme.shop.http', version: '1.4.2' },
              logRecords: [
                {
                  timeUnixNano: unixNano(index),
                  observedTimeUnixNano: unixNano(index, 2500000n),
                  severityNumber: severity.number,
                  severityText: severity.text,
                  body: {
                    stringValue: `${method} ${path} ${status} in ${12 + ((index * 7) % 240)}ms`,
                  },
                  attributes: [
                    // A dotted key: one attribute, not a map inside a map.
                    int('http.status', status),
                    str('http.method', method),
                    str('url.path', path),
                    kvlist('user', [str('name', `user-${index % 17}`), int('id', 1000 + index)]),
                    {
                      key: 'tags',
                      value: {
                        arrayValue: { values: [{ stringValue: 'web' }, { stringValue: 'shop' }] },
                      },
                    },
                    { key: 'cache.hit', value: { boolValue: index % 3 === 0 } },
                    { key: 'duration_ms', value: { doubleValue: 12.5 + ((index * 7) % 240) } },
                  ],
                  traceId: hex(0xa1b2c3d4 + index, 32),
                  spanId: hex(0x1f00 + index, 16),
                },
              ],
            },
          ],
        },
      ],
    },
  };
};

const ORDER_STATUSES = ['created', 'paid', 'shipped', 'cancelled'] as const;

// A document sent through a `_bulk` source: a log record whose scope says the body is the
// document, and whose body is a map with the document's fields.
const docRecord = (index: number): UnitPreviewRecord => ({
  id: recordId(1, index),
  otlp: {
    resourceLogs: [
      {
        resource: { attributes: [] },
        scopeLogs: [
          {
            scope: { attributes: [str('elastic.mapping.mode', 'bodymap')] },
            logRecords: [
              {
                timeUnixNano: unixNano(index),
                observedTimeUnixNano: unixNano(index, 1200000n),
                body: {
                  kvlistValue: {
                    values: [
                      str('@timestamp', new Date(1796115600000 + index * 1000).toISOString()),
                      // A dotted key in the document: one field of the body map.
                      str('order.status', ORDER_STATUSES[index % ORDER_STATUSES.length]),
                      int('order.items', 1 + (index % 6)),
                      { key: 'order.total', value: { doubleValue: 19.99 + index * 3.5 } },
                      kvlist('customer', [
                        str('id', `c-${2000 + (index % 23)}`),
                        str('country', index % 2 === 0 ? 'NL' : 'DE'),
                      ]),
                    ],
                  },
                },
                attributes: [str('data_stream.dataset', 'orders')],
              },
            ],
          },
        ],
      },
    ],
  },
});

const SPAN_NAMES = ['GET /cart', 'POST /checkout', 'SELECT orders', 'charge card'] as const;
// OTLP span kinds: 2 is server, 3 is client.
const SPAN_KINDS = [2, 2, 3, 3] as const;

const spanRecord = (index: number): UnitPreviewRecord => {
  const failed = index % 7 === 3;

  return {
    id: recordId(2, index),
    otlp: {
      resourceSpans: [
        {
          resource: resource(index),
          scopeSpans: [
            {
              scope: { name: 'com.acme.shop.tracing', version: '0.9.0' },
              spans: [
                {
                  traceId: hex(0xa1b2c3d4 + Math.floor(index / 4), 32),
                  spanId: hex(0x2f00 + index, 16),
                  ...(index % 4 === 0
                    ? {}
                    : { parentSpanId: hex(0x2f00 + index - (index % 4), 16) }),
                  name: SPAN_NAMES[index % SPAN_NAMES.length],
                  kind: SPAN_KINDS[index % SPAN_KINDS.length],
                  startTimeUnixNano: unixNano(index),
                  endTimeUnixNano: unixNano(index, BigInt(4 + (index % 9)) * 10000000n),
                  attributes: [
                    str('http.method', METHODS[index % METHODS.length]),
                    int('http.status', failed ? 500 : 200),
                    str('db.system', 'postgresql'),
                  ],
                  events: [
                    {
                      timeUnixNano: unixNano(index, 1000000n),
                      name: 'cache.miss',
                      attributes: [str('cache.key', `cart:${index}`)],
                    },
                    {
                      timeUnixNano: unixNano(index, 3000000n),
                      name: failed ? 'exception' : 'response.sent',
                      attributes: failed ? [str('exception.type', 'TimeoutError')] : [],
                    },
                  ],
                  links: [
                    {
                      traceId: hex(0xbeef0000 + index, 32),
                      spanId: hex(0x9900 + index, 16),
                      attributes: [str('link.kind', 'follows_from')],
                    },
                  ],
                  status: failed ? { code: 2, message: 'upstream timed out' } : { code: 1 },
                },
              ],
            },
          ],
        },
      ],
    },
  };
};

const times = (count: number, build: (index: number) => UnitPreviewRecord): UnitPreviewRecord[] =>
  Array.from({ length: count }, (_, index) => build(index));

/** The default page of `sample`: 100 log records. */
export const LOG_RECORDS = times(100, logRecord);
export const DOC_RECORDS = times(40, docRecord);
export const SPAN_RECORDS = times(60, spanRecord);
