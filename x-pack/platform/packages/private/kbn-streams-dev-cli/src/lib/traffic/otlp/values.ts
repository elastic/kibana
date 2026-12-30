/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** One attribute in the OTLP/HTTP JSON encoding. */
export interface OtlpKeyValue {
  key: string;
  value: OtlpAnyValue;
}

export type OtlpAnyValue =
  | { stringValue: string }
  | { boolValue: boolean }
  | { intValue: string }
  | { doubleValue: number }
  | { arrayValue: { values: OtlpAnyValue[] } }
  | { kvlistValue: { values: OtlpKeyValue[] } }
  /** A value that is set to nothing: the protocol's encoding of null. */
  | OtlpEmptyValue;

export type OtlpEmptyValue = Record<string, never>;

/** What an attribute can hold once decoded. */
export type AttributeValue =
  | string
  | number
  | boolean
  | null
  | AttributeValue[]
  | { [key: string]: AttributeValue };

/** The resource part every OTLP export request repeats per emitter. */
export interface OtlpResource {
  attributes: OtlpKeyValue[];
}

const MICROS_PER_MILLI = 1000;
const NANOS_PER_MICRO = BigInt(1000);

export const toAnyValue = (value: unknown): OtlpAnyValue => {
  if (typeof value === 'boolean') {
    return { boolValue: value };
  }
  if (typeof value === 'number') {
    // OTLP JSON carries 64-bit integers as strings.
    return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  }
  if (value === null) {
    return {};
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(toAnyValue) } };
  }
  if (typeof value === 'object') {
    return { kvlistValue: { values: toKeyValues(value as Record<string, unknown>) } };
  }
  return { stringValue: String(value) };
};

/** Decodes an attribute value; the reverse of `toAnyValue`. */
export const fromAnyValue = (value: OtlpAnyValue): AttributeValue => {
  if ('stringValue' in value) {
    return value.stringValue;
  }
  if ('boolValue' in value) {
    return value.boolValue;
  }
  if ('intValue' in value) {
    return Number(value.intValue);
  }
  if ('doubleValue' in value) {
    return value.doubleValue;
  }
  if ('arrayValue' in value) {
    return value.arrayValue.values.map(fromAnyValue);
  }
  if ('kvlistValue' in value) {
    return fromKeyValues(value.kvlistValue.values);
  }
  return null;
};

export const fromKeyValues = (
  attributes: readonly OtlpKeyValue[]
): Record<string, AttributeValue> =>
  Object.fromEntries(attributes.map(({ key, value }) => [key, fromAnyValue(value)]));

/** Sets attributes, replacing those already present under the same key. */
export const withAttributes = (
  attributes: readonly OtlpKeyValue[],
  added: Readonly<Record<string, unknown>>
): OtlpKeyValue[] => [...attributes.filter(({ key }) => !(key in added)), ...toKeyValues(added)];

export const toKeyValue = (key: string, value: unknown): OtlpKeyValue => ({
  key,
  value: toAnyValue(value),
});

export const toKeyValues = (attributes: Readonly<Record<string, unknown>>): OtlpKeyValue[] =>
  Object.entries(attributes).map(([key, value]) => toKeyValue(key, value));

/** OTLP JSON carries timestamps as nanoseconds since the epoch, in a string. */
export const toUnixNano = (epochMs: number): string =>
  // Whole microseconds still fit a JavaScript number; span durations need the sub-millisecond part.
  String(BigInt(Math.round(epochMs * MICROS_PER_MILLI)) * NANOS_PER_MICRO);

/** The milliseconds since the epoch of an OTLP timestamp. */
export const fromUnixNano = (unixNano: string): number =>
  Number(BigInt(unixNano) / NANOS_PER_MICRO) / MICROS_PER_MILLI;

/** Header of every OTLP/HTTP JSON request. */
export const OTLP_JSON_HEADERS = { 'content-type': 'application/json' } as const;

interface PartialSuccessBody {
  partialSuccess?: Record<string, string | number | undefined>;
}

/**
 * Items an OTLP endpoint accepted the request for but dropped, from the `partialSuccess` of
 * its answer (`rejectedLogRecords`, `rejectedSpans` or `rejectedDataPoints`).
 */
export const readOtlpRejectedCount = (responseBody: string): number => {
  try {
    const { partialSuccess = {} } = JSON.parse(responseBody) as PartialSuccessBody;
    const rejected = Object.entries(partialSuccess).find(([key]) => key.startsWith('rejected'));
    return Number(rejected?.[1] ?? 0);
  } catch {
    return 0;
  }
};
