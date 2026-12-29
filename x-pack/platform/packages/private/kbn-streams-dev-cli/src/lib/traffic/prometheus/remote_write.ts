/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IngestRequest } from '../http_sender';
import { encodeSnappyBlock } from './snappy';

/** One series of a remote write request, with the single sample this interval adds to it. */
export interface PrometheusSeries {
  /** Label names to values, `__name__` included. */
  labels: Record<string, string>;
  value: number;
  timestampMs: number;
}

/** Protobuf wire types (https://protobuf.dev/programming-guides/encoding). */
const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LENGTH_DELIMITED = 2;

/** A varint carries seven bits per byte; the eighth says another byte follows. */
const VARINT_BASE = BigInt(0x80);

const encodeVarint = (value: bigint): number[] => {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= VARINT_BASE) {
    bytes.push(Number(rest % VARINT_BASE) + 0x80);
    rest /= VARINT_BASE;
  }
  bytes.push(Number(rest));
  return bytes;
};

const tag = (fieldNumber: number, wireType: number): number[] =>
  encodeVarint(BigInt(fieldNumber * 8 + wireType));

const lengthDelimited = (fieldNumber: number, payload: ArrayLike<number>): number[] => [
  ...tag(fieldNumber, WIRE_LENGTH_DELIMITED),
  ...encodeVarint(BigInt(payload.length)),
  ...Array.from(payload),
];

const encodeString = (fieldNumber: number, value: string): number[] =>
  lengthDelimited(fieldNumber, Buffer.from(value, 'utf8'));

const encodeDouble = (fieldNumber: number, value: number): number[] => {
  const bytes = Buffer.alloc(8);
  bytes.writeDoubleLE(value);
  return [...tag(fieldNumber, WIRE_FIXED64), ...bytes];
};

/** `message Label { string name = 1; string value = 2; }` */
const encodeLabel = (name: string, value: string): number[] => [
  ...encodeString(1, name),
  ...encodeString(2, value),
];

/** `message Sample { double value = 1; int64 timestamp = 2; }` */
const encodeSample = (value: number, timestampMs: number): number[] => [
  ...encodeDouble(1, value),
  ...tag(2, WIRE_VARINT),
  ...encodeVarint(BigInt(Math.round(timestampMs))),
];

/** `message TimeSeries { repeated Label labels = 1; repeated Sample samples = 2; }` */
const encodeTimeSeries = ({ labels, value, timestampMs }: PrometheusSeries): number[] => [
  // The remote write specification requires labels sorted by name.
  ...Object.entries(labels)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap(([name, labelValue]) => lengthDelimited(1, encodeLabel(name, labelValue))),
  ...lengthDelimited(2, encodeSample(value, timestampMs)),
];

/** Encodes `message WriteRequest { repeated TimeSeries timeseries = 1; }` of remote write 1.0. */
export const encodeWriteRequest = (series: readonly PrometheusSeries[]): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(series.flatMap((one) => lengthDelimited(1, encodeTimeSeries(one))));

/** The request a Prometheus server's `remote_write` sends: snappy-compressed protobuf. */
export const buildRemoteWriteRequest = (
  url: string,
  series: readonly PrometheusSeries[]
): IngestRequest => ({
  url,
  body: encodeSnappyBlock(encodeWriteRequest(series)),
  headers: {
    'content-type': 'application/x-protobuf',
    'content-encoding': 'snappy',
    'x-prometheus-remote-write-version': '0.1.0',
  },
});
