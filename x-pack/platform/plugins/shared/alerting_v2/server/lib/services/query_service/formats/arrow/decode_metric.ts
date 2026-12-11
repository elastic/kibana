/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatJavaDouble } from './java_format';

/** A JSON field as Elasticsearch writes it; an `undefined` text omits the field. */
type JsonField = readonly [name: string, text: string | undefined];

const readStruct = <TField extends string>(
  value: unknown,
  fields: readonly TField[]
): Record<TField, unknown> => {
  if (typeof value !== 'object' || value === null || !fields.every((field) => field in value)) {
    throw new Error(`expected a struct of ${fields.join(', ')}`);
  }

  return Object.fromEntries(fields.map((field) => [field, Reflect.get(value, field)])) as Record<
    TField,
    unknown
  >;
};

const writeObject = (fields: readonly JsonField[]): string =>
  `{${fields
    .filter((field): field is readonly [string, string] => field[1] !== undefined)
    .map(([name, text]) => `"${name}":${text}`)
    .join(',')}}`;

const writeDouble = (value: unknown): string => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`expected a finite double, got ${String(value)}`);
  }

  return formatJavaDouble(value);
};

/** Writes a double that Elasticsearch omits when it is absent or NaN. */
const writeOptionalDouble = (value: unknown): string | undefined =>
  value === null || Number.isNaN(value) ? undefined : writeDouble(value);

const writeLong = (value: unknown): string => {
  if (typeof value !== 'bigint' && !Number.isInteger(value)) {
    throw new Error(`expected an integer, got ${String(value)}`);
  }

  return String(value);
};

const writeArray = (value: unknown, writeItem: (item: unknown) => string): string => {
  if (typeof value !== 'object' || value === null || !(Symbol.iterator in value)) {
    throw new Error(`expected a list, got ${typeof value}`);
  }

  return `[${Array.from(value as Iterable<unknown>, writeItem).join(',')}]`;
};

/**
 * Formats an Arrow `aggregate_metric_double` struct as the ES|QL JSON format does (JSON text).
 * Ported from `EsqlDataTypeConverter.aggregateMetricDoubleBlockToString` in Elasticsearch's
 * `x-pack/plugin/esql/src/main/java/org/elasticsearch/xpack/esql/type/EsqlDataTypeConverter.java`.
 */
export const decodeAggregateMetricDouble = (value: unknown): string => {
  const {
    min,
    max,
    sum,
    value_count: valueCount,
  } = readStruct(value, ['min', 'max', 'sum', 'value_count']);

  return writeObject([
    ['min', min === null ? undefined : writeDouble(min)],
    ['max', max === null ? undefined : writeDouble(max)],
    ['sum', sum === null ? undefined : writeDouble(sum)],
    ['value_count', valueCount === null ? undefined : writeLong(valueCount)],
  ]);
};

/**
 * Formats an Arrow `histogram` struct as the ES|QL JSON format does (JSON text).
 * Ported from `EsqlDataTypeConverter.histogramToString` in Elasticsearch's
 * `x-pack/plugin/esql/src/main/java/org/elasticsearch/xpack/esql/type/EsqlDataTypeConverter.java`.
 */
export const decodeHistogram = (value: unknown): string => {
  const { values, counts } = readStruct(value, ['values', 'counts']);

  return writeObject([
    ['values', writeArray(values, writeDouble)],
    ['counts', writeArray(counts, writeLong)],
  ]);
};

/**
 * Formats an Arrow `tdigest` struct as the ES|QL JSON format does (JSON text).
 * Ported from `TDigestHolder.toString` in Elasticsearch's
 * `x-pack/plugin/esql/compute/src/main/java/org/elasticsearch/compute/data/TDigestHolder.java`.
 */
export const decodeTDigest = (value: unknown): string => {
  const { min, max, sum, centroids, counts } = readStruct(value, [
    'min',
    'max',
    'sum',
    'centroids',
    'counts',
  ]);

  return writeObject([
    ['min', writeOptionalDouble(min)],
    ['max', writeOptionalDouble(max)],
    ['sum', writeOptionalDouble(sum)],
    ['centroids', writeArray(centroids, writeDouble)],
    ['counts', writeArray(counts, writeLong)],
  ]);
};
