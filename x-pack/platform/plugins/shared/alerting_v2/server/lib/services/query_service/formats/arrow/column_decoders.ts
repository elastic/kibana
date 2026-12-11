/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Type } from 'apache-arrow/Arrow.node';
import { toEpochMillis } from '../../row_coercion';
import { decodeDenseVectorElement } from './decode_dense_vector';
import { decodeGeohash, decodeGeohex, decodeGeotile } from './decode_geo_grid';
import { decodeIp } from './decode_ip';
import { decodeJson } from './decode_json';
import {
  decodeAggregateMetricDouble,
  decodeExponentialHistogram,
  decodeHistogram,
  decodeTDigest,
} from './decode_metric';
import { decodeDateRange, decodeDoubleRange } from './decode_range';
import { decodeTsid } from './decode_tsid';
import { decodeWkb } from './decode_wkb';

/** Field metadata key under which Elasticsearch names the ES|QL type of an Arrow column. */
export const ESQL_TYPE_METADATA_KEY = 'elastic:type';

export interface ArrowField {
  readonly name: string;
  readonly typeId: number;
  readonly metadata: ReadonlyMap<string, string>;
}

type ValueDecoder = (value: unknown) => unknown;

/** Decoders that turn an Arrow value into the value the ES|QL JSON format returns. */
const VALUE_DECODERS: ReadonlyMap<string, ValueDecoder> = new Map<string, ValueDecoder>([
  ['date', toEpochMillis],
  ['date_nanos', toEpochMillis],
  ['date_range', decodeDateRange],
  ['dense_vector', decodeDenseVectorElement],
  ['double_range', decodeDoubleRange],
  ['ip', decodeIp],
  ['_source', decodeJson],
  ['_tsid', decodeTsid],
  ['aggregate_metric_double', decodeAggregateMetricDouble],
  ['histogram', decodeHistogram],
  ['exponential_histogram', decodeExponentialHistogram],
  ['tdigest', decodeTDigest],
  ['flattened', decodeJson],
  ['geohash', decodeGeohash],
  ['geotile', decodeGeotile],
  ['geohex', decodeGeohex],
  ['geo_point', decodeWkb],
  ['geo_shape', decodeWkb],
  ['cartesian_point', decodeWkb],
  ['cartesian_shape', decodeWkb],
]);

const isIterable = (value: unknown): value is Iterable<unknown> =>
  typeof value === 'object' && value !== null && Symbol.iterator in value;

/**
 * Builds the decoder for one Arrow column, selected by its ES|QL type. Multi-value
 * columns arrive as Arrow vectors and are decoded element-wise into arrays, except a
 * single value, which the JSON format returns unwrapped. Integer
 * values left as `BigInt` become numbers, since they are within the safe range.
 */
export const createColumnDecoder = ({ name, typeId, metadata }: ArrowField): ValueDecoder => {
  const esqlType = metadata.get(ESQL_TYPE_METADATA_KEY);
  const decode = esqlType === undefined ? undefined : VALUE_DECODERS.get(esqlType);

  const decodeValue = (value: unknown): unknown => {
    if (value === null || value === undefined) {
      return value;
    }

    let decoded: unknown;
    try {
      decoded = decode === undefined ? value : decode(value);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Cannot decode column [${name}] of ES|QL type [${esqlType}]: ${reason}`);
    }

    return typeof decoded === 'bigint' ? Number(decoded) : decoded;
  };

  if (typeId !== Type.List) {
    return decodeValue;
  }

  return (value: unknown): unknown => {
    if (value === null || value === undefined) {
      return value;
    }

    if (!isIterable(value)) {
      throw new Error(`Cannot decode column [${name}]: expected a list, got ${typeof value}`);
    }

    const values = Array.from(value, decodeValue);
    return values.length === 1 ? values[0] : values;
  };
};
