/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildRemoteWriteRequest, encodeWriteRequest } from './remote_write';

describe('encodeWriteRequest', () => {
  it('encodes a series as the protobuf of remote write 1.0', () => {
    const bytes = encodeWriteRequest([{ labels: { a: 'b' }, value: 1, timestampMs: 1 }]);

    expect([...bytes]).toEqual([
      // WriteRequest.timeseries (field 1), 21 bytes
      0x0a, 0x15,
      // TimeSeries.labels (field 1): Label { name = "a", value = "b" }
      0x0a, 0x06, 0x0a, 0x01, 0x61, 0x12, 0x01, 0x62,
      // TimeSeries.samples (field 2): Sample { value = 1.0 (fixed64), timestamp = 1 }
      0x12, 0x0b, 0x09, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xf0, 0x3f, 0x10, 0x01,
    ]);
  });

  it('sorts labels by name, as the specification requires', () => {
    const bytes = encodeWriteRequest([
      { labels: { job: 'cart', __name__: 'up' }, value: 1, timestampMs: 1 },
    ]);
    const text = Buffer.from(bytes).toString('latin1');

    expect(text.indexOf('__name__')).toBeLessThan(text.indexOf('job'));
  });

  it('encodes a millisecond timestamp as a multi-byte varint', () => {
    const bytes = encodeWriteRequest([{ labels: {}, value: 0, timestampMs: 300 }]);

    // 300 = 0b10_0101100: low seven bits with the continuation bit, then the rest.
    expect([...bytes.subarray(-3)]).toEqual([0x10, 0xac, 0x02]);
  });
});

describe('buildRemoteWriteRequest', () => {
  it('sends snappy-framed protobuf with the headers Prometheus sends', () => {
    const { url, headers, body } = buildRemoteWriteRequest('http://ingest/api/v1/write', []);

    expect(url).toBe('http://ingest/api/v1/write');
    expect(headers).toEqual({
      'content-type': 'application/x-protobuf',
      'content-encoding': 'snappy',
      'x-prometheus-remote-write-version': '0.1.0',
    });
    expect(body).toBeInstanceOf(Uint8Array);
  });
});
